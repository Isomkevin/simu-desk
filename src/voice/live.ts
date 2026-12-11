// Transport-agnostic realtime conversation, independent of which AI brain answers.
// Used by the built-in SIP phone (Africa's Talking SIP), WebSocket media streams (SautiKit, FreeSWITCH, …),
// the dashboard's "Talk to it" test, and the brain comparison harness.
//
// The session owns the call (transcript, booking tools, owner SMS, hang-up, metrics). A VoiceEngine
// (./engines) moves audio to and from one provider. Brains are tried in order: if one can't start within
// VOICE_CONNECT_TIMEOUT_MS (bad key, outage, model retired), the next one takes the call.
import { hasGeminiKey } from "../ai/keys";
import type { Property } from "../db";
import { calls } from "../repo";
import { summarizeCall } from "../ai/agent";
import { greeting, greetingInstruction, systemPrompt, type GreetingKind } from "../ai/prompt";
import { executeTool, toolDeclarations, type AgentContext } from "../ai/tools";
import { sendOwnerCallSummary } from "../flows";
import { notifyOwner } from "../notify/owner";
import { handleCallEnded } from "../callbacks";
import { log } from "../lib/util";
import { brainKey, createEngine, routedBrains, type Brain } from "./brains";
import { reportKeyFailure, reportKeyOk } from "../ai/keys";
import { CallGuard, limitsFor, meterVoiceMinutes, withUsage } from "../governance";
import type { EngineHandlers, EngineSetup, ToolCall, VoiceEngine } from "./engines/types";
import { CascadeEngine } from "./engines/cascade";
import { CallLanguage } from "../lang/state";
import { langSettings } from "../lang/settings";
import { languageName } from "../lang/languages";
import { routeFor } from "../lang/routing";
import { vocabulary } from "../ai/agent";
import { config } from "../config";

/** Pseudo-brain for Simu Desk's own cascade (src/voice/engines/cascade.ts), chosen by language routing. */
const CASCADE_ID = "cascade";

export { GEMINI_IN_RATE, GEMINI_OUT_RATE } from "./engines/gemini";

export interface AudioSink {
  /** Agent speech, PCM16 mono at `rate`. */
  play(pcm: Int16Array, rate: number): void;
  /** Caller barged in: drop any queued agent audio. */
  clear(): void;
  /** Conversation is over: hang up the line. */
  hangup(): void;
}

export interface LiveSessionOptions {
  property: Property;
  sessionId: string;
  callerPhone: string;
  provider: string;
  mode: string;
  sink: AudioSink;
  greeting?: GreetingKind;
  callContext?: string;
  /** Use exactly these brains (dashboard test, comparison harness) instead of the lodge's configured order. */
  brains?: Brain[];
  /** A test call: no owner SMS, no ring-back logic. */
  test?: boolean;
  /** Force the cascade on (true) or off (false); default: follow the language's route. */
  cascade?: boolean;
  /** Progress events for the dashboard test page. */
  onEvent?: (e: { type: "brain" | "ready" | "failed" | "transcript" | "tool" | "ended"; text: string; role?: string; data?: any }) => void;
}

const connectTimeoutMs = () => Number(process.env.VOICE_CONNECT_TIMEOUT_MS ?? 8000);
const MAX_BUFFER_MS = 3000;

export class LiveSession {
  readonly ctx: AgentContext;
  private brains: Brain[] = [];
  private brainIndex = -1;
  private engine: VoiceEngine | null = null;
  private ready = false;
  private closed = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private buffered: { pcm: Int16Array; rate: number }[] = [];
  private bufferedMs = 0;
  private notes: string[] = [];
  private guestText = "";
  private agentText = "";
  private hangupAfterTurn = false;
  private startedAt = 0;
  private firstAudioMs: number | null = null;
  private toolCalls = 0;
  private toolErrors = 0;
  private engineLabel = "";
  private failures: string[] = [];
  /** The brain behind this.engine (null for the cascade). */
  private brain: Brain | null = null;
  /** Brains already tried on this call. */
  private tried = new Set<string>();
  private readyAt = 0;
  private guard: CallGuard;
  /** The guest's language, and the one the receptionist answers in. */
  readonly lang: CallLanguage;

  constructor(private opts: LiveSessionOptions) {
    this.lang = new CallLanguage(langSettings(opts.property));
    this.ctx = { property: opts.property, sessionId: opts.sessionId, callerPhone: opts.callerPhone, channel: "realtime", callContext: opts.callContext, lang: this.lang.current };
    calls.start(opts.sessionId, opts.property.id, opts.callerPhone, opts.provider, opts.mode, opts.greeting === "callback" || opts.greeting === "outreach" ? "callback" : "inbound");
    calls.setMode(opts.sessionId, opts.mode);
    // Cost guardrails inside the call: length cap with a polite wrap-up, silent line, booking-step cap.
    // Simulated callers (comparison harness) send no audio, so they skip the silent-line check.
    this.guard = new CallGuard(
      limitsFor(opts.property),
      {
        note: (t) => this.pushNote(t),
        hangup: (why) => {
          log.info(`realtime: ending ${opts.sessionId}: ${why}`);
          calls.appendLine(opts.sessionId, "system", `Call ended by Simu Desk: ${why}.`);
          this.opts.sink.hangup();
          this.close();
        },
      },
      { idle: opts.provider !== "brain-test" },
    );
  }

  /** Which brain is (or was) answering, e.g. "OpenAI Realtime (gpt-realtime)". */
  get brainLabel() {
    return this.engineLabel;
  }

  start() {
    this.startedAt = Date.now();
    this.guard.start();
    log.info(`🎙️ realtime ${this.opts.mode} call ${this.opts.sessionId} from ${this.opts.callerPhone} → ${this.opts.property.name}`);
    (this.opts.brains ? Promise.resolve(this.opts.brains) : routedBrains(this.opts.property.id))
      .then((brains) => {
        this.brains = brains.filter((b) => b.kind !== "vapi");
        const cascade: Brain = { id: CASCADE_ID, kind: "gemini", label: "Simu Desk cascade", settings: {}, apiKey: config.ai.geminiApiKey, source: "server" };
        // Languages routed to the cascade (no speech-to-speech model, or a dedicated speech server) start there,
        // and so does every call on the economy voice; the lodge's own brains stay behind it as backups.
        if (this.wantCascade(this.lang.current)) this.brains.unshift(cascade);
        // Otherwise the cascade waits at the back: if every brain fails to start, the guest still gets an answer
        // instead of a hang-up. Only behind real brains (no brains at all still means "not set up").
        else if (this.brains.length && this.cascadeBackup()) this.brains.push(cascade);
        if (!this.brains.length) {
          log.error(`realtime: no voice brain available for ${this.opts.property.name} (none connected, or every key is used up or waiting for approval)`);
          this.emit("failed", "No voice brain is available.");
          this.opts.sink.hangup();
          return;
        }
        this.nextBrain();
      })
      .catch((e) => {
        log.error("realtime: could not load voice brains", e);
        this.opts.sink.hangup();
      });
  }

  private setup(): EngineSetup {
    const kind = this.opts.greeting ?? (this.ctx.property.forwarding_enabled ? "forwarded" : "standard");
    return {
      prompt: systemPrompt(this.ctx.property, "realtime", this.ctx.callerPhone, this.ctx.callContext),
      firstMessage: greeting(this.ctx.property, kind),
      greetingInstruction: greetingInstruction(this.ctx.property, kind),
      tools: toolDeclarations("realtime"),
    };
  }

  private nextBrain(): void {
    if (this.closed) return;
    this.brainIndex++;
    const brain = this.brains[this.brainIndex];
    if (!brain) {
      const why = this.failures.join("; ") || "no brain could start";
      log.error(`realtime: every voice brain failed for ${this.opts.sessionId}: ${why}`);
      calls.appendLine(this.ctx.sessionId, "system", `No voice brain could answer: ${why}`);
      this.emit("failed", why);
      this.opts.sink.hangup();
      this.close();
      return;
    }
    this.tried.add(brain.id);
    const engine = brain.id === CASCADE_ID ? this.cascadeEngine() : createEngine(brain);
    if (!engine) return this.nextBrain();
    this.engine = engine;
    this.brain = brain.id === CASCADE_ID ? null : brain;
    this.emit("brain", engine.label);
    log.info(`realtime: ${this.opts.sessionId} → ${engine.label}${this.brainIndex ? " (backup)" : ""}`);
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.connectTimer = setTimeout(() => {
      if (this.engine !== engine || this.ready) return;
      this.failBrain(engine, `${engine.label} did not answer within ${Math.round(connectTimeoutMs() / 1000)} s`);
    }, connectTimeoutMs());
    engine.start(this.setup(), this.handlers(engine));
  }

  /** atStart: the lodge's economy tier counts too. Mid-call only the language route decides (a brain answering
   *  mid-call on the economy tier is there because the cascade couldn't, so don't send the call back to it). */
  private wantCascade(lang: string, atStart = true): boolean {
    if (this.opts.cascade !== undefined) return this.opts.cascade;
    if (this.opts.brains) return false; // explicit brains (dashboard test, comparison harness)
    if (!hasGeminiKey()) return false;
    return routeFor(lang).pipeline === "cascade" || (atStart && voiceTier(this.ctx.property) === "economy");
  }

  /** The cascade as the last backup: never for explicit brains or when the caller pinned the pipeline. */
  private cascadeBackup(): boolean {
    if (this.opts.cascade !== undefined || this.opts.brains) return false;
    return hasGeminiKey() && !/^(0|off|false|no)$/i.test((process.env.CASCADE_BACKUP ?? "").trim());
  }

  private cascadeEngine(): VoiceEngine {
    return new CascadeEngine({ lang: this.lang, vocabulary: vocabulary(this.ctx) });
  }

  /** The guest moved to a language the current brain shouldn't serve: hand the call to the cascade, with context. */
  private switchToCascade(reason: string) {
    if (this.closed || !this.engine || (this.engine as any).ownsLanguage) return;
    const old = this.engine;
    const engine = this.cascadeEngine();
    const said = calls
      .transcript(calls.bySession(this.ctx.sessionId)!)
      .filter((l) => l.role !== "system")
      .slice(-12)
      .map((l) => `${l.role === "guest" ? "Guest" : "You"}: ${l.text}`)
      .join("\n");
    log.info(`realtime: ${this.ctx.sessionId} → cascade (${reason})`);
    calls.appendLine(this.ctx.sessionId, "system", `Switched to ${engine.label}: ${reason}.`);
    this.engine = engine;
    this.ready = false;
    old.close();
    const setup = this.setup();
    engine.start(
      {
        ...setup,
        prompt: `${setup.prompt}\n\nCONVERSATION SO FAR (continue it; don't greet again):\n${said}`,
        firstMessage: "",
      },
      this.handlers(engine),
    );
  }

  private failBrain(engine: VoiceEngine, reason: string) {
    if (this.engine !== engine || this.ready) return;
    this.failures.push(reason);
    log.warn(`realtime: ${reason} — trying the next brain`);
    engine.close();
    this.engine = null;
    if (this.noteKeyProblem(reason)) return void this.reroute().then(() => this.nextBrain());
    this.nextBrain();
  }

  /** If the brain failed because its key is used up or refused, record it. True when it was a key problem. */
  private noteKeyProblem(reason: string): boolean {
    const b = this.brain;
    if (!b || this.opts.test) return false;
    return reportKeyFailure(brainKey(b), reason) !== "other";
  }

  /** After a key ran out, ask the switching policy again which brains are left (it may record a switch notice). */
  private async reroute() {
    if (this.opts.brains) return;
    const fresh = (await routedBrains(this.opts.property.id)).filter((b) => !this.tried.has(b.id) && b.kind !== "vapi");
    // Keep the cascade backup (if it was queued and hasn't been tried) at the back.
    const backup = this.brains.slice(this.brainIndex + 1).filter((b) => b.id === CASCADE_ID);
    this.brains = [...this.brains.slice(0, this.brainIndex + 1), ...fresh, ...backup];
  }

  /** The brain's key ran out mid-call: carry on with the next allowed brain, telling it what was said so far. */
  private async continueOnNextBrain(reason: string): Promise<boolean> {
    // What the guest just said belongs in the context the next brain gets.
    this.flushTranscript();
    await this.reroute();
    const next = this.brains[this.brainIndex + 1];
    if (!next || this.closed) return false;
    this.brainIndex++;
    this.tried.add(next.id);
    const engine = next.id === CASCADE_ID ? this.cascadeEngine() : createEngine(next);
    if (!engine) return false;
    const said = calls
      .transcript(calls.bySession(this.ctx.sessionId)!)
      .filter((l) => l.role !== "system")
      .slice(-12)
      .map((l) => `${l.role === "guest" ? "Guest" : "You"}: ${l.text}`)
      .join("\n");
    log.warn(`realtime: ${this.ctx.sessionId} → ${engine.label} mid-call (${reason})`);
    calls.appendLine(this.ctx.sessionId, "system", `Switched to ${engine.label}: ${reason}.`);
    this.engine = engine;
    this.brain = next.id === CASCADE_ID ? null : next;
    this.ready = false;
    const setup = this.setup();
    engine.start(
      { ...setup, prompt: `${setup.prompt}\n\nCONVERSATION SO FAR (continue it; don't greet again; say sorry for the short pause):\n${said}`, firstMessage: "" },
      this.handlers(engine),
    );
    return true;
  }

  private handlers(engine: VoiceEngine): EngineHandlers {
    const mine = () => this.engine === engine && !this.closed;
    return {
      onReady: () => {
        if (!mine()) return;
        if (this.connectTimer) clearTimeout(this.connectTimer);
        this.ready = true;
        this.readyAt = Date.now();
        if (this.brain && !this.opts.test) reportKeyOk(brainKey(this.brain));
        this.engineLabel = engine.label;
        if (this.brainIndex > 0) calls.appendLine(this.ctx.sessionId, "system", `Answered by backup brain ${engine.label} (${this.failures.join("; ")})`);
        this.emit("ready", engine.label);
        for (const b of this.buffered.splice(0)) engine.sendAudio(b.pcm, b.rate);
        this.bufferedMs = 0;
        for (const n of this.notes.splice(0)) engine.sendNote(n);
      },
      onAudio: (pcm, rate) => {
        if (!mine()) return;
        if (this.firstAudioMs === null) this.firstAudioMs = Date.now() - this.startedAt;
        this.guard.agentSpoke();
        this.opts.sink.play(pcm, rate);
      },
      onInterrupted: () => mine() && this.opts.sink.clear(),
      onTranscript: (role, text) => {
        if (!mine()) return;
        if (role === "guest") this.guard.activity();
        if (role === "guest") this.guestText += text;
        else this.agentText += text;
      },
      onTurnEnd: () => {
        if (!mine()) return;
        this.flushTranscript();
        if (this.hangupAfterTurn) setTimeout(() => this.opts.sink.hangup(), 1500);
      },
      onToolCalls: (list) => {
        if (!mine()) return;
        this.runTools(engine, list).catch((e) => log.error("live tool", e));
      },
      onClosed: (reason, beforeReady) => {
        if (this.engine !== engine || this.closed) return;
        if (!this.ready && beforeReady) return this.failBrain(engine, reason);
        // The key ran out in the middle of the call: move to the next brain the policy allows, or end politely.
        if (this.noteKeyProblem(reason)) {
          this.engine = null;
          this.ready = false;
          void this.continueOnNextBrain(reason).then((moved) => {
            if (moved) return;
            log.warn(`realtime: ${this.ctx.sessionId}: ${reason}; no other brain may take over`);
            calls.appendLine(this.ctx.sessionId, "system", `The AI key ran out mid-call (${reason}). The owner was asked to call back.`);
            const p = this.ctx.property;
            if (p.owner_phone && !this.opts.test)
              void notifyOwner(p, `Simu Desk: a call from ${this.ctx.callerPhone} was cut off because the AI key ran out. Please call them back.`, "owner-alert");
            this.opts.sink.hangup();
            this.close();
          });
          return;
        }
        log.info(`realtime: ${reason}`);
        this.opts.sink.hangup();
        this.close();
      },
    };
  }

  private async runTools(engine: VoiceEngine, list: ToolCall[]) {
    const ctx = this.ctx;
    const results = [];
    // Words spoken before the tool call belong before its result in the transcript.
    this.flushTranscript();
    for (const fc of list) {
      ctx.action = undefined;
      this.toolCalls++;
      const limited = this.guard.toolAllowed();
      let result = limited ?? (await executeTool(fc.name, fc.args as Record<string, any>, ctx));
      if (typeof result.error === "string") this.toolErrors++;
      const action = ctx.action as AgentContext["action"];
      if (action?.type === "transfer") {
        if (ctx.property.owner_phone && !this.opts.test)
          await notifyOwner(ctx.property, `Simu Desk: please call back ${ctx.callerPhone} - ${action.reason}`, "owner-alert");
        result = { ...result, transferring: false, note: "Tell the guest the owner will call them back within a few minutes." };
      }
      if (action?.type === "hangup") this.hangupAfterTurn = true;
      calls.appendLine(ctx.sessionId, "system", `${fc.name}: ${JSON.stringify(result).slice(0, 300)}`);
      this.emit("tool", `${fc.name}: ${JSON.stringify(result).slice(0, 160)}`, undefined, { name: fc.name, args: fc.args, result });
      results.push({ id: fc.id, name: fc.name, result });
    }
    if (this.engine === engine && !this.closed) engine.sendToolResults(results);
  }

  /** Caller audio at any sample rate. Held (up to 3 s) until a brain is ready. */
  pushAudio(pcm: Int16Array, rate: number) {
    if (this.closed) return;
    this.guard.heard(pcm);
    if (this.ready && this.engine) return this.engine.sendAudio(pcm, rate);
    this.buffered.push({ pcm, rate });
    this.bufferedMs += (pcm.length / rate) * 1000;
    while (this.bufferedMs > MAX_BUFFER_MS && this.buffered.length) {
      const old = this.buffered.shift()!;
      this.bufferedMs -= (old.pcm.length / old.rate) * 1000;
    }
  }

  /** A system event the agent should react to, e.g. a keypad press. */
  pushNote(note: string) {
    if (this.closed) return;
    if (this.ready && this.engine) this.engine.sendNote(note);
    else this.notes.push(note);
  }

  private flushTranscript() {
    if (this.guestText.trim()) {
      calls.appendLine(this.ctx.sessionId, "guest", this.guestText);
      this.emit("transcript", this.guestText.trim(), "guest");
      this.observeLanguage(this.guestText);
    }
    if (this.agentText.trim()) {
      calls.appendLine(this.ctx.sessionId, "agent", this.agentText);
      this.emit("transcript", this.agentText.trim(), "agent");
    }
    this.guestText = "";
    this.agentText = "";
  }

  /** Speech-to-speech brains pick the language themselves; we still track it for the record, SMS and routing. */
  private observeLanguage(text: string) {
    const ownsLanguage = !!(this.engine as any)?.ownsLanguage;
    const before = this.lang.current;
    if (!ownsLanguage) this.lang.observeGuest(text);
    this.ctx.lang = this.lang.current;
    if (this.lang.heardLanguages.length) calls.setLanguages(this.ctx.sessionId, this.lang.heardLanguages);
    if (this.lang.current !== before) {
      calls.appendLine(this.ctx.sessionId, "system", `Language: ${languageName(before)} → ${languageName(this.lang.current)}.`);
      if (!ownsLanguage && this.wantCascade(this.lang.current, false)) this.switchToCascade(`guest switched to ${languageName(this.lang.current)}`);
    }
  }

  private emit(type: Parameters<NonNullable<LiveSessionOptions["onEvent"]>>[0]["type"], text: string, role?: string, data?: any) {
    try {
      this.opts.onEvent?.({ type, text, role, data });
    } catch {}
  }

  /** Metrics for the comparison harness. */
  stats() {
    return { engine: this.engineLabel, firstAudioMs: this.firstAudioMs, toolCalls: this.toolCalls, toolErrors: this.toolErrors, failures: [...this.failures] };
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.guard.stop();
    if (this.connectTimer) clearTimeout(this.connectTimer);
    this.flushTranscript();
    try {
      this.engine?.close();
    } catch {}
    const id = this.ctx.sessionId;
    calls.setEngineStats(id, { engine: this.engineLabel, firstAudioMs: this.firstAudioMs, toolCalls: this.toolCalls, toolErrors: this.toolErrors });
    calls.end(id, {});
    const brain = this.brains[this.brainIndex];
    // The cascade meters its own speech-to-text, model tokens and voice.
    if (this.readyAt && brain && brain.id !== CASCADE_ID && !(this.engine as any)?.ownsLanguage) meterVoiceMinutes(this.ctx.property.id, id, brain.kind, (Date.now() - this.readyAt) / 1000, !!this.opts.test);
    this.emit("ended", "Call ended");
    if (this.opts.test) return;
    handleCallEnded(id);
    const usage = { propertyId: this.ctx.property.id, sessionId: id };
    sendOwnerCallSummary(id, (sid) => withUsage(usage, () => summarizeCall(sid))).catch((e) => log.error("owner summary", e));
  }
}

/** The new name; LiveSession stays for existing imports. */
export { LiveSession as VoiceSession };

/** A lodge's voice tier: "economy" puts the turn-by-turn cascade first; anything else is "standard". */
export function voiceTier(p: Pick<Property, "voice_tier">): "standard" | "economy" {
  return p.voice_tier === "economy" ? "economy" : "standard";
}
