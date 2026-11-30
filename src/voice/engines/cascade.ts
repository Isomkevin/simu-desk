// Simu Desk's own cascade brain for realtime calls: hear → think → speak, one language-routed service per step.
//
//   caller PCM ─► voice detection ─► speech-to-text (src/ai/stt.ts, per language: Gemini, Scribe, or your own
//                                     Omnilingual ASR server)
//                                  ─► language manager (switches, mixing, explicit requests)
//                                  ─► Gemini + booking tools (natively, or in English via Cloud Translation)
//              ◄── PCM ◄── text-to-speech (src/ai/tts.ts, per language), sentence by sentence
//
// Used when a language's route says "cascade" (src/lang/routing.ts): languages a speech-to-speech model
// doesn't cover, or where a dedicated speech server measured better. The VoiceSession runs tools, transcript,
// owner SMS and hang-up exactly as for any other brain.
import { hasGeminiKey } from "../../ai/keys";
import { config } from "../../config";
import { bytesToB64, int16ToBytes, pcm16ToWav, resample } from "../../lib/audio";
import { log } from "../../lib/util";
import { firstContent, generateWithFallback, textOf, type GeminiContent, type GenerateRequest, type GenerateResponse } from "../../ai/gemini";
import { transcribeAudio } from "../../ai/stt";
import { synthesizePcm } from "../../ai/tts";
import { translateOrKeep } from "../../ai/translate";
import { languageName } from "../../lang/languages";
import { phrase, type PhraseKey } from "../../lang/phrases";
import { routeFor } from "../../lang/routing";
import type { CallLanguage } from "../../lang/state";
import type { EngineHandlers, EngineSetup, ToolResult, VoiceEngine } from "./types";

const RATE = 16000;
const FRAME = 320; // 20 ms at 16 kHz

export interface CascadeOptions {
  lang: CallLanguage;
  vocabulary: string[];
  /** Pause that ends the caller's turn. */
  silenceMs?: number;
  /** Test hook: replaces the Gemini call. */
  model?: (body: GenerateRequest) => Promise<GenerateResponse>;
}

export class CascadeEngine implements VoiceEngine {
  readonly kind = "cascade";
  /** The language manager is driven here (it needs the language before answering), not by the session. */
  readonly ownsLanguage = true;
  private h!: EngineHandlers;
  private setup!: EngineSetup;
  private history: GeminiContent[] = [];
  private closed = false;
  private turn = 0; // bumps on barge-in to cancel an answer in progress
  private speaking = false;
  private busy = false;
  private queue: Array<{ pcm?: Int16Array; note?: string }> = [];
  private pendingTools: { resolve: (r: ToolResult[]) => void } | null = null;
  // Voice activity
  private frame: number[] = [];
  private speech: Int16Array[] = [];
  private speechMs = 0;
  private silenceMs = 0;
  private inSpeech = false;
  private noise = 300;
  private unclear = 0;

  constructor(private opts: CascadeOptions) {}

  get label() {
    const r = routeFor(this.opts.lang.current);
    return `Simu Desk cascade (${languageName(this.opts.lang.current)}: ${r.stt} → ${r.llm === "pivot" ? "Gemini in English" : "Gemini"} → ${r.tts})`;
  }

  start(setup: EngineSetup, handlers: EngineHandlers) {
    this.setup = setup;
    this.h = handlers;
    if (!hasGeminiKey() && !this.opts.model) {
      handlers.onClosed("no Gemini API key", true);
      return;
    }
    queueMicrotask(() => {
      if (this.closed) return;
      handlers.onReady();
      if (!setup.firstMessage.trim()) return; // taking over mid-call: no greeting
      this.history.push({ role: "model", parts: [{ text: setup.firstMessage }] });
      this.say(setup.firstMessage, this.opts.lang.current, this.turn).catch((e) => log.warn("cascade greeting", String(e)));
    });
  }

  // ── Hearing ──
  sendAudio(pcm: Int16Array, rate: number) {
    if (this.closed) return;
    const s = rate === RATE ? pcm : resample(pcm, rate, RATE);
    for (const v of s) {
      this.frame.push(v);
      if (this.frame.length === FRAME) {
        this.onFrame(Int16Array.from(this.frame));
        this.frame = [];
      }
    }
  }

  private onFrame(f: Int16Array) {
    let sum = 0;
    for (const v of f) sum += v * v;
    const rms = Math.sqrt(sum / f.length);
    const threshold = Math.max(450, this.noise * 3);
    const voiced = rms > threshold;
    if (!voiced && !this.inSpeech) this.noise = this.noise * 0.95 + rms * 0.05; // track the line's noise floor
    if (voiced) {
      this.speech.push(f);
      this.speechMs += 20;
      this.silenceMs = 0;
      if (!this.inSpeech && this.speechMs >= 160) {
        this.inSpeech = true;
        if (this.speaking || this.busy) this.bargeIn();
      }
    } else if (this.inSpeech) {
      this.speech.push(f);
      this.silenceMs += 20;
      if (this.silenceMs >= (this.opts.silenceMs ?? 700)) this.endOfTurn();
    } else {
      // Short blip below the speech minimum: forget it, keep a little lead-in.
      this.speechMs = 0;
      this.speech = this.speech.slice(-10);
    }
  }

  private endOfTurn() {
    const total = this.speech.reduce((n, a) => n + a.length, 0);
    const pcm = new Int16Array(total);
    let o = 0;
    for (const a of this.speech) {
      pcm.set(a, o);
      o += a.length;
    }
    this.speech = [];
    this.speechMs = 0;
    this.silenceMs = 0;
    this.inSpeech = false;
    this.enqueue({ pcm });
  }

  private bargeIn() {
    this.turn++;
    this.speaking = false;
    this.h.onInterrupted();
  }

  sendNote(text: string) {
    this.enqueue({ note: text });
  }

  sendToolResults(results: ToolResult[]) {
    this.pendingTools?.resolve(results);
    this.pendingTools = null;
  }

  private enqueue(item: { pcm?: Int16Array; note?: string }) {
    this.queue.push(item);
    if (!this.busy) this.drain().catch((e) => log.error("cascade turn", e));
  }

  private async drain() {
    this.busy = true;
    try {
      while (this.queue.length && !this.closed) {
        const item = this.queue.shift()!;
        // Several utterances queued while thinking: answer them together.
        const merged: Int16Array[] = item.pcm ? [item.pcm] : [];
        while (this.queue[0]?.pcm) merged.push(this.queue.shift()!.pcm!);
        await this.answer(merged.length ? concat(merged) : undefined, item.note);
      }
    } finally {
      this.busy = false;
    }
  }

  // ── One turn ──
  private async answer(pcm: Int16Array | undefined, note?: string) {
    const lang = this.opts.lang;
    const myTurn = ++this.turn;
    const notes: string[] = note ? [note] : [];
    let guestText = "";
    let filler: ReturnType<typeof setTimeout> | null = null;
    if (pcm) {
      if (pcm.length < RATE * 0.25) return; // under 250 ms: a cough, not a turn
      filler = setTimeout(() => this.fill(myTurn), 1200);
      const wav = pcm16ToWav(int16ToBytes(pcm), RATE);
      const stt = await transcribeAudio({ mimeType: "audio/wav", data: bytesToB64(wav) }, { lang: lang.current, candidates: lang.enabled, vocabulary: this.opts.vocabulary });
      guestText = stt?.text ?? "";
      if (myTurn !== this.turn || this.closed) return clear(filler);
      if (!guestText) {
        clear(filler);
        if (++this.unclear >= 2) {
          this.unclear = 0;
          await this.say(phrase(lang.current, "say_again"), lang.current, myTurn);
        }
        return;
      }
      this.unclear = 0;
      const o = lang.observeGuest(guestText, stt?.lang ? { lang: stt.lang, confidence: stt.confidence ?? 0.6 } : undefined);
      this.h.onTranscript("guest", guestText);
      if (lang.enabled.length > 1 || lang.current !== "en") notes.push(lang.note(o));
    }
    const route = routeFor(lang.current);
    const pivot = route.llm === "pivot" && lang.current !== "en";
    if (pivot) notes.push(`Translated mode: the guest speaks ${languageName(lang.current)}; their words were machine-translated to English. Reply in plain, simple English; it will be translated for them.`);
    const parts: GeminiContent["parts"] = [];
    if (notes.length) parts.push({ text: `[System note: ${notes.join(" ")}]` });
    if (guestText) parts.push({ text: pivot ? (await translateOrKeep(guestText, lang.current, "en")).text : guestText });
    if (!parts.length) return clear(filler);
    this.history.push({ role: "user", parts });

    let reply = "";
    try {
      for (let round = 0; round < 6; round++) {
        const content = firstContent(await this.callModel());
        if (myTurn !== this.turn || this.closed) return clear(filler);
        if (!content.parts?.length) break;
        this.history.push({ role: "model", parts: content.parts });
        const text = textOf(content);
        if (text) reply = reply ? `${reply} ${text}` : text;
        const fns = content.parts.filter((p) => p.functionCall).map((p) => p.functionCall!);
        if (!fns.length) break;
        const results = await new Promise<ToolResult[]>((resolve) => {
          this.pendingTools = { resolve };
          this.h.onToolCalls(fns.map((f, i) => ({ id: f.id ?? `c${myTurn}-${round}-${i}`, name: f.name, args: (f.args ?? {}) as Record<string, unknown> })));
        });
        this.history.push({ role: "user", parts: results.map((r) => ({ functionResponse: { name: r.name, response: r.result, ...(r.id ? { id: r.id } : {}) } })) });
      }
    } catch (err) {
      log.error("cascade: model failed", err);
      reply = reply || phrase(lang.current, "trouble");
    }
    clear(filler);
    if (!reply || myTurn !== this.turn || this.closed) {
      if (myTurn === this.turn) this.h.onTurnEnd();
      return;
    }
    if (pivot) reply = (await translateOrKeep(reply, "en", lang.current)).text;
    await this.say(reply, lang.current, myTurn);
  }

  private callModel() {
    const body: GenerateRequest = {
      systemInstruction: { parts: [{ text: this.setup.prompt }] },
      contents: this.history,
      tools: [{ functionDeclarations: this.setup.tools }],
      generationConfig: { temperature: 0.4, maxOutputTokens: 600, thinkingConfig: { thinkingBudget: 0 } },
    };
    return this.opts.model ? this.opts.model(body) : generateWithFallback("agent", body, { timeoutMs: 20_000 });
  }

  /** Speak sentence by sentence: the first sentence plays while the rest is still being synthesised. */
  private async say(text: string, lang: string, myTurn: number) {
    const sentences = text.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [text];
    const chunks = sentences.length > 1 ? [sentences[0]!, sentences.slice(1).join(" ")] : sentences;
    const jobs = chunks.map((c) => synthesizePcm(c, lang).catch((e) => (log.warn("cascade tts", String(e)), null)));
    this.speaking = true;
    for (const job of jobs) {
      const audio = await job;
      if (myTurn !== this.turn || this.closed) return;
      if (audio) this.h.onAudio(audio.pcm, audio.rate);
    }
    this.h.onTranscript("agent", text);
    this.speaking = false;
    this.h.onTurnEnd();
  }

  private fillers = new Map<string, Promise<{ pcm: Int16Array; rate: number } | null>>();
  /** Thinking for a while: a short "one moment" in the guest's language instead of dead air. */
  private async fill(myTurn: number) {
    const lang = this.opts.lang.current;
    const key = (["filler.1", "filler.3"] as PhraseKey[])[myTurn % 2]!;
    const id = `${lang}:${key}`;
    if (!this.fillers.has(id)) this.fillers.set(id, synthesizePcm(phrase(lang, key), lang).catch(() => null));
    const audio = await this.fillers.get(id)!;
    if (audio && myTurn === this.turn && !this.closed && !this.speaking) this.h.onAudio(audio.pcm, audio.rate);
  }

  close() {
    this.closed = true;
    this.turn++;
    this.pendingTools?.resolve([]);
  }
}

function concat(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const clear = (t: ReturnType<typeof setTimeout> | null) => {
  if (t) clearTimeout(t);
};
