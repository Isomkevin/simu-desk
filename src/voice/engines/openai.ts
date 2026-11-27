// OpenAI Realtime (speech-to-speech) over WebSocket — and any server that speaks the same protocol
// (the self-hosted Simu Desk voice sidecar in deploy/voice-local, or another OpenAI-Realtime-compatible server).
//
// Protocol (GA Realtime API):
//   → session.update { session: { type: "realtime", instructions, audio.{input,output}, tools } }
//   → input_audio_buffer.append { audio: base64 PCM16 24 kHz }
//   ← response.output_audio.delta { delta }            agent audio
//   ← response.output_audio_transcript.delta { delta } agent words
//   ← conversation.item.input_audio_transcription.completed { transcript }   caller words
//   ← input_audio_buffer.speech_started                caller barged in
//   ← response.function_call_arguments.done { call_id, name, arguments }
//   ← response.done { response.output[] }              (function_call items also listed here)
//   → conversation.item.create { item: { type: "function_call_output", call_id, output } } + response.create
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, resample } from "../../lib/audio";
import { log } from "../../lib/util";
import { AudioBatcher, parseArgs, toJsonSchema, wsText, type EngineHandlers, type EngineSetup, type ToolCall, type ToolResult, type VoiceEngine } from "./types";

export const OPENAI_RATE = 24000;
export const OPENAI_DEFAULT_MODEL = "gpt-realtime";
export const OPENAI_DEFAULT_VOICE = "marin";

export interface OpenAIOptions {
  /** Empty for a self-hosted server without auth. */
  apiKey: string;
  model?: string;
  voice?: string;
  /** Transcription model for the caller's words (shown in the dashboard). */
  transcribeModel?: string;
  /** wss://… — defaults to OpenAI. Set for self-hosted / compatible servers. */
  url?: string;
  /** "openai" or "local" (only changes the kind/label). */
  kind?: "openai" | "local";
  /** Turn detection: semantic_vad (default) or server_vad. */
  vad?: string;
}

export class OpenAIRealtimeEngine implements VoiceEngine {
  readonly kind: string;
  private ws: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private queue: string[] = [];
  private batcher = new AudioBatcher(OPENAI_RATE);
  private pendingCalls = new Map<string, ToolCall>();
  private h!: EngineHandlers;
  private setup!: EngineSetup;

  constructor(private opts: OpenAIOptions) {
    this.kind = opts.kind ?? "openai";
  }

  get model() {
    return this.opts.model || OPENAI_DEFAULT_MODEL;
  }

  get label() {
    return this.kind === "local" ? `Self-hosted (${this.opts.url ?? ""})` : `OpenAI Realtime (${this.model})`;
  }

  private get url() {
    const base = this.opts.url || process.env.OPENAI_REALTIME_URL || "wss://api.openai.com/v1/realtime";
    return base.includes("?") ? base : `${base}?model=${encodeURIComponent(this.model)}`;
  }

  start(setup: EngineSetup, handlers: EngineHandlers) {
    this.setup = setup;
    this.h = handlers;
    if (this.kind === "openai" && !this.opts.apiKey) {
      handlers.onClosed("no OpenAI API key", true);
      return;
    }
    const headers: Record<string, string> = {};
    if (this.opts.apiKey) headers.Authorization = `Bearer ${this.opts.apiKey}`;
    // Bun's WebSocket accepts headers (browsers don't; this only runs on the server).
    const ws = new WebSocket(this.url, { headers } as any);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify(this.sessionUpdate()));
    ws.onmessage = (ev) => this.onMessage(wsText(ev.data));
    ws.onerror = (e) => log.error(`${this.kind} realtime error`, String((e as ErrorEvent).message ?? e));
    ws.onclose = (e) => {
      if (this.ws !== ws || this.closed) return;
      this.closed = true;
      this.h.onClosed(`${this.label} closed (${e.code}${e.reason ? ` ${e.reason}` : ""})`, !this.ready);
    };
  }

  private sessionUpdate() {
    return {
      type: "session.update",
      session: {
        type: "realtime",
        model: this.model,
        output_modalities: ["audio"],
        instructions: this.setup.prompt,
        audio: {
          input: {
            format: { type: "audio/pcm", rate: OPENAI_RATE },
            turn_detection: { type: this.opts.vad || "semantic_vad" },
            transcription: { model: this.opts.transcribeModel || "gpt-4o-mini-transcribe" },
          },
          output: { format: { type: "audio/pcm", rate: OPENAI_RATE }, voice: this.opts.voice || OPENAI_DEFAULT_VOICE },
        },
        tools: this.setup.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: toJsonSchema(t.parameters as any) })),
        tool_choice: "auto",
      },
    };
  }

  private becomeReady() {
    if (this.ready) return;
    this.ready = true;
    // Greeting: a user-side instruction, then ask for a response.
    this.raw({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: this.setup.greetingInstruction }] } });
    this.raw({ type: "response.create" });
    for (const q of this.queue.splice(0)) this.ws!.send(q);
    this.h.onReady();
  }

  sendAudio(pcm: Int16Array, rate: number) {
    const chunk = this.batcher.push(resample(pcm, rate, OPENAI_RATE));
    if (chunk) this.send({ type: "input_audio_buffer.append", audio: bytesToB64(int16ToBytes(chunk)) });
  }

  sendNote(text: string) {
    this.send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: `[${text}]` }] } });
    this.send({ type: "response.create" });
  }

  sendToolResults(results: ToolResult[]) {
    for (const r of results) this.raw({ type: "conversation.item.create", item: { type: "function_call_output", call_id: r.id, output: JSON.stringify(r.result) } });
    this.raw({ type: "response.create" });
  }

  private raw(msg: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private send(msg: unknown) {
    const s = JSON.stringify(msg);
    if (this.ready && this.ws?.readyState === WebSocket.OPEN) this.ws.send(s);
    else if (this.queue.length < 300) this.queue.push(s);
  }

  private onMessage(raw: string) {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    switch (m.type) {
      case "session.created":
        // Some compatible servers never confirm session.update; created + our update is enough to start.
        if (this.kind === "local") this.becomeReady();
        break;
      case "session.updated":
        this.becomeReady();
        break;
      case "response.output_audio.delta":
      case "response.audio.delta": // beta name
        if (m.delta) this.h.onAudio(bytesToInt16(b64ToBytes(m.delta)), OPENAI_RATE);
        break;
      case "response.output_audio_transcript.delta":
      case "response.audio_transcript.delta":
        if (m.delta) this.h.onTranscript("agent", m.delta);
        break;
      case "conversation.item.input_audio_transcription.completed":
        if (m.transcript) this.h.onTranscript("guest", m.transcript);
        break;
      case "input_audio_buffer.speech_started":
        this.h.onInterrupted();
        break;
      case "response.function_call_arguments.done":
        if (m.call_id) this.pendingCalls.set(m.call_id, { id: m.call_id, name: m.name, args: parseArgs(m.arguments) });
        break;
      case "response.done": {
        for (const item of m.response?.output ?? [])
          if (item?.type === "function_call" && item.call_id && !this.pendingCalls.has(item.call_id))
            this.pendingCalls.set(item.call_id, { id: item.call_id, name: item.name, args: parseArgs(item.arguments) });
        if (this.pendingCalls.size) {
          const calls = [...this.pendingCalls.values()];
          this.pendingCalls.clear();
          this.h.onToolCalls(calls);
        } else this.h.onTurnEnd();
        break;
      }
      case "error":
        log.warn(`${this.kind} realtime: ${m.error?.message ?? JSON.stringify(m.error ?? m)}`);
        if (!this.ready) {
          this.closed = true;
          try {
            this.ws?.close();
          } catch {}
          this.h.onClosed(`${this.label}: ${m.error?.message ?? "error"}`, true);
        }
        break;
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws?.close();
    } catch {}
  }
}
