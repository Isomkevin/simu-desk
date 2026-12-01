// Gemini Live (native audio) over its BidiGenerateContent WebSocket.
import { config } from "../../config";
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, resample } from "../../lib/audio";
import { log } from "../../lib/util";
import { AudioBatcher, wsText, type EngineHandlers, type EngineSetup, type ToolResult, type VoiceEngine } from "./types";

export const GEMINI_IN_RATE = 16000;
export const GEMINI_OUT_RATE = 24000;

const liveUrl = () =>
  process.env.GEMINI_LIVE_URL ||
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";

export interface GeminiOptions {
  apiKey: string;
  model?: string;
  voice?: string;
}

/**
 * Context window compression (Google's documented `contextWindowCompression: { slidingWindow: {} }`, default
 * parameters). Without it an audio session stops at 15 minutes; with it, the oldest turns are trimmed only once
 * the context is nearly full, so ordinary calls are untouched. GEMINI_LIVE_COMPRESSION=off turns it off.
 */
export const liveCompression = () => !/^(0|off|false|no)$/i.test((process.env.GEMINI_LIVE_COMPRESSION ?? "").trim());

export class GeminiLiveEngine implements VoiceEngine {
  readonly kind = "gemini";
  /** Cleared if the server refuses the setup with it, so the call still connects (once per engine). */
  private compress = liveCompression();
  private ws: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private queue: string[] = [];
  private batcher = new AudioBatcher(GEMINI_IN_RATE);
  private models: string[];
  private modelIndex = 0;
  private setup!: EngineSetup;
  private h!: EngineHandlers;

  constructor(private opts: GeminiOptions) {
    this.models = [...new Set([opts.model || config.ai.liveModel, ...config.ai.fallbacks.live])];
  }

  get label() {
    return `Gemini Live (${this.models[this.modelIndex]})`;
  }

  start(setup: EngineSetup, handlers: EngineHandlers) {
    this.setup = setup;
    this.h = handlers;
    if (!this.opts.apiKey) {
      handlers.onClosed("no Gemini API key", true);
      return;
    }
    this.connect();
  }

  private connect() {
    const model = this.models[this.modelIndex]!;
    const ws = new WebSocket(`${liveUrl()}?key=${encodeURIComponent(this.opts.apiKey)}`);
    this.ws = ws;
    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.opts.voice || config.ai.liveVoice } } },
            },
            systemInstruction: { parts: [{ text: this.setup.prompt }] },
            // BLOCKING: the agent waits for booking results before speaking (3.8 Live defaults to NON_BLOCKING).
            tools: [{ functionDeclarations: this.setup.tools.map((d) => ({ ...d, behavior: "BLOCKING" })) }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(this.compress ? { contextWindowCompression: { slidingWindow: {} } } : {}),
          },
        }),
      );
    };
    ws.onmessage = (ev) => this.onMessage(wsText(ev.data));
    ws.onerror = (e) => log.error("gemini live error", String((e as ErrorEvent).message ?? e));
    ws.onclose = (e) => {
      log.info(`gemini live closed (${e.code}) ${e.reason ?? ""}`);
      if (this.ws !== ws || this.closed) return;
      // Context compression must never cost a call. A setup rejected as an invalid request is retried at once on the
      // same model without it; any other early rejection (retired model, outage) moves on to the next model with it
      // still on, and only if every model refused is the whole list tried once more without it.
      const badSetup = e.code === 1007 || /compress|unknown name|invalid json|invalid argument/i.test(e.reason ?? "");
      if (!this.ready && this.compress && badSetup) {
        this.compress = false;
        log.warn(`gemini live: ${model} refused the setup (${e.code} ${e.reason ?? ""}) — retrying without context compression`);
        this.connect();
        return;
      }
      // Rejected before setup completed (e.g. model retired / not found): try the next live model.
      if (!this.ready && this.modelIndex < this.models.length - 1) {
        this.modelIndex++;
        log.warn(`gemini live: ${model} unavailable (${e.code} ${e.reason ?? ""}) — trying ${this.models[this.modelIndex]}`);
        this.connect();
        return;
      }
      if (!this.ready && this.compress) {
        this.compress = false;
        this.modelIndex = 0;
        log.warn(`gemini live: every model refused the setup — trying them again without context compression`);
        this.connect();
        return;
      }
      this.closed = true;
      this.h.onClosed(`Gemini closed (${e.code}${e.reason ? ` ${e.reason}` : ""})`, !this.ready);
    };
  }

  sendAudio(pcm: Int16Array, rate: number) {
    const chunk = this.batcher.push(resample(pcm, rate, GEMINI_IN_RATE));
    if (chunk) this.send({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${GEMINI_IN_RATE}`, data: bytesToB64(int16ToBytes(chunk)) } } });
  }

  sendNote(text: string) {
    this.send({ clientContent: { turns: [{ role: "user", parts: [{ text: `[${text}]` }] }], turnComplete: true } });
  }

  sendToolResults(results: ToolResult[]) {
    this.ws?.send(JSON.stringify({ toolResponse: { functionResponses: results.map((r) => ({ id: r.id, name: r.name, response: r.result })) } }));
  }

  private send(msg: unknown) {
    const s = JSON.stringify(msg);
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else if (this.queue.length < 300) this.queue.push(s);
  }

  private onMessage(raw: string) {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.setupComplete) {
      this.ready = true;
      this.ws!.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: this.setup.greetingInstruction }] }], turnComplete: true } }));
      for (const q of this.queue.splice(0)) this.ws!.send(q);
      this.h.onReady();
      return;
    }
    if (msg.toolCall?.functionCalls) {
      this.h.onToolCalls(msg.toolCall.functionCalls.map((fc: any) => ({ id: String(fc.id ?? ""), name: String(fc.name), args: fc.args ?? {} })));
      return;
    }
    if (msg.goAway) log.warn("gemini live goAway", msg.goAway);
    const sc = msg.serverContent;
    if (!sc) return;
    if (sc.interrupted) this.h.onInterrupted();
    if (sc.inputTranscription?.text) this.h.onTranscript("guest", sc.inputTranscription.text);
    if (sc.outputTranscription?.text) this.h.onTranscript("agent", sc.outputTranscription.text);
    for (const part of sc.modelTurn?.parts ?? []) {
      if (part.inlineData?.data) {
        const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? "")?.[1] ?? GEMINI_OUT_RATE);
        this.h.onAudio(bytesToInt16(b64ToBytes(part.inlineData.data)), rate);
      }
    }
    if (sc.turnComplete) this.h.onTurnEnd();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws?.close();
    } catch {}
  }
}
