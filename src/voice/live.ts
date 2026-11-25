// Transport-agnostic realtime conversation: caller audio in → Gemini Live (native audio, tools) → agent audio out.
// Used by the built-in SIP phone (Africa's Talking SIP) and by WebSocket media streams (SautiKit, FreeSWITCH, …).
import { config } from "../config";
import type { Property } from "../db";
import { calls } from "../repo";
import { summarizeCall } from "../ai/agent";
import { greetingInstruction, systemPrompt, type GreetingKind } from "../ai/prompt";
import { executeTool, toolDeclarations, type AgentContext } from "../ai/tools";
import { sendOwnerCallSummary } from "../flows";
import { sendSms } from "../channels/sms";
import { handleCallEnded } from "../callbacks";
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, resample } from "../lib/audio";
import { log } from "../lib/util";

const liveUrl = () =>
  process.env.GEMINI_LIVE_URL ||
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export const GEMINI_IN_RATE = 16000;
export const GEMINI_OUT_RATE = 24000;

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
}

export class LiveSession {
  private ws: WebSocket | null = null;
  private ready = false;
  private queue: string[] = [];
  private pending: Int16Array[] = [];
  private pendingSamples = 0;
  private guestText = "";
  private agentText = "";
  private hangupAfterTurn = false;
  private closed = false;
  readonly ctx: AgentContext;

  constructor(private opts: LiveSessionOptions) {
    this.ctx = { property: opts.property, sessionId: opts.sessionId, callerPhone: opts.callerPhone, channel: "realtime", callContext: opts.callContext };
    calls.start(opts.sessionId, opts.property.id, opts.callerPhone, opts.provider, opts.mode, opts.greeting === "callback" ? "callback" : "inbound");
    calls.setMode(opts.sessionId, opts.mode);
  }

  private models: string[] = [...new Set([config.ai.liveModel, ...config.ai.fallbacks.live])];
  private modelIndex = 0;

  start() {
    if (!config.ai.geminiApiKey) {
      log.error("realtime: GEMINI_API_KEY missing");
      this.opts.sink.hangup();
      return;
    }
    log.info(`🎙️ realtime ${this.opts.mode} call ${this.opts.sessionId} from ${this.opts.callerPhone} → ${this.opts.property.name}`);
    this.connect();
  }

  private connect() {
    const model = this.models[this.modelIndex]!;
    const ws = new WebSocket(`${liveUrl()}?key=${encodeURIComponent(config.ai.geminiApiKey)}`);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.ai.liveVoice } } },
            },
            systemInstruction: { parts: [{ text: systemPrompt(this.ctx.property, "realtime", this.ctx.callerPhone, this.ctx.callContext) }] },
            // BLOCKING: the agent waits for booking results before speaking (3.8 Live defaults to NON_BLOCKING).
            tools: [{ functionDeclarations: toolDeclarations("realtime").map((d) => ({ ...d, behavior: "BLOCKING" })) }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }),
      );
    };
    ws.onmessage = (ev) => this.onGemini(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer));
    ws.onerror = (e) => log.error("gemini live error", String((e as ErrorEvent).message ?? e));
    ws.onclose = (e) => {
      log.info(`gemini live closed (${e.code}) ${e.reason ?? ""}`);
      if (this.ws !== ws) return;
      // Rejected before setup completed (e.g. model retired / not found): try the next live model.
      if (!this.ready && !this.closed && this.modelIndex < this.models.length - 1) {
        this.modelIndex++;
        log.warn(`gemini live: ${model} unavailable (${e.code} ${e.reason ?? ""}) — trying ${this.models[this.modelIndex]}`);
        this.connect();
        return;
      }
      if (!this.closed) this.opts.sink.hangup();
      this.close();
    };
  }

  /** Caller audio at any sample rate; batched into ~60 ms chunks for Gemini. */
  pushAudio(pcm: Int16Array, rate: number) {
    if (this.closed) return;
    const at16k = resample(pcm, rate, GEMINI_IN_RATE);
    this.pending.push(at16k);
    this.pendingSamples += at16k.length;
    if (this.pendingSamples < GEMINI_IN_RATE * 0.06) return;
    const merged = new Int16Array(this.pendingSamples);
    let o = 0;
    for (const p of this.pending) {
      merged.set(p, o);
      o += p.length;
    }
    this.pending = [];
    this.pendingSamples = 0;
    this.send({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${GEMINI_IN_RATE}`, data: bytesToB64(int16ToBytes(merged)) } } });
  }

  /** A system event the agent should react to, e.g. a keypad press. */
  pushNote(note: string) {
    this.send({ clientContent: { turns: [{ role: "user", parts: [{ text: `[${note}]` }] }], turnComplete: true } });
  }

  private send(msg: unknown) {
    const s = JSON.stringify(msg);
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else if (this.queue.length < 300) this.queue.push(s);
  }

  private onGemini(raw: string) {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.setupComplete) {
      this.ready = true;
      this.ws!.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: "user",
                parts: [{ text: greetingInstruction(this.ctx.property, this.opts.greeting ?? (this.ctx.property.forwarding_enabled ? "forwarded" : "standard")) }],
              },
            ],
            turnComplete: true,
          },
        }),
      );
      for (const q of this.queue.splice(0)) this.ws!.send(q);
      return;
    }
    if (msg.toolCall?.functionCalls) {
      this.handleToolCalls(msg.toolCall.functionCalls).catch((e) => log.error("live tool", e));
      return;
    }
    if (msg.goAway) log.warn("gemini live goAway", msg.goAway);
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.opts.sink.clear();
    if (sc.inputTranscription?.text) this.guestText += sc.inputTranscription.text;
    if (sc.outputTranscription?.text) this.agentText += sc.outputTranscription.text;
    for (const part of sc.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? "")?.[1] ?? GEMINI_OUT_RATE);
        this.opts.sink.play(bytesToInt16(b64ToBytes(part.inlineData.data)), rate);
      }
    }
    if (sc.turnComplete) {
      this.flushTranscript();
      if (this.hangupAfterTurn) setTimeout(() => this.opts.sink.hangup(), 1500);
    }
  }

  private async handleToolCalls(fcs: { id: string; name: string; args?: Record<string, unknown> }[]) {
    const ctx = this.ctx;
    const functionResponses = [];
    for (const fc of fcs) {
      ctx.action = undefined;
      let result = await executeTool(fc.name, (fc.args ?? {}) as Record<string, any>, ctx);
      const action = ctx.action as AgentContext["action"];
      if (action?.type === "transfer") {
        if (ctx.property.owner_phone)
          await sendSms(ctx.property.owner_phone, `Simu Desk: please call back ${ctx.callerPhone} - ${action.reason}`, ctx.property.id, "owner-alert");
        result = { ...result, transferring: false, note: "Tell the guest the owner will call them back within a few minutes." };
      }
      if (action?.type === "hangup") this.hangupAfterTurn = true;
      calls.appendLine(ctx.sessionId, "system", `${fc.name}: ${JSON.stringify(result).slice(0, 300)}`);
      functionResponses.push({ id: fc.id, name: fc.name, response: result });
    }
    this.ws?.send(JSON.stringify({ toolResponse: { functionResponses } }));
  }

  private flushTranscript() {
    if (this.guestText.trim()) calls.appendLine(this.ctx.sessionId, "guest", this.guestText);
    if (this.agentText.trim()) calls.appendLine(this.ctx.sessionId, "agent", this.agentText);
    this.guestText = "";
    this.agentText = "";
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.flushTranscript();
    try {
      this.ws?.close();
    } catch {}
    const id = this.ctx.sessionId;
    calls.end(id, {});
    handleCallEnded(id);
    sendOwnerCallSummary(id, summarizeCall).catch((e) => log.error("owner summary", e));
  }
}
