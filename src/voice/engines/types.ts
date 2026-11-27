// The contract every realtime voice brain implements (Gemini Live, OpenAI Realtime, ElevenLabs, self-hosted…).
//
// The VoiceSession (../live.ts) owns the call: transcript, tools, owner SMS, hang-up, failover between brains.
// An engine only moves audio and events between the call and one provider:
//
//   caller audio ─► engine.sendAudio ─► provider ─► handlers.onAudio ─► caller
//                                        │
//                          handlers.onToolCalls ─► session runs the booking tools ─► engine.sendToolResults
import type { FunctionDeclaration } from "../../ai/gemini";

export interface EngineSetup {
  /** Full system prompt for this lodge and caller. */
  prompt: string;
  /** What the agent should say first (exact words, Swahili + English). */
  firstMessage: string;
  /** The same, phrased as an instruction for models that take a user turn to start speaking. */
  greetingInstruction: string;
  /** Booking tools in Gemini's declaration format; adapters convert with toJsonSchema(). */
  tools: FunctionDeclaration[];
}

export interface ToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export interface ToolResult {
  id: string;
  name: string;
  result: Record<string, unknown>;
}

export interface EngineHandlers {
  /** The provider accepted the session; audio can flow. */
  onReady(): void;
  /** Agent speech, PCM16 mono at `rate`. */
  onAudio(pcm: Int16Array, rate: number): void;
  /** The caller started talking over the agent: drop queued agent audio. */
  onInterrupted(): void;
  /** Transcript text (may arrive in pieces). */
  onTranscript(role: "guest" | "agent", text: string): void;
  /** The agent finished a turn. */
  onTurnEnd(): void;
  /** The agent wants to run tools; answer with engine.sendToolResults (same ids). */
  onToolCalls(calls: ToolCall[]): void;
  /** The provider closed. `beforeReady` = it never got going (wrong key, model gone, network): try the next brain. */
  onClosed(reason: string, beforeReady: boolean): void;
}

export interface VoiceEngine {
  /** e.g. "openai" */
  readonly kind: string;
  /** e.g. "OpenAI Realtime (gpt-realtime)" — stored on the call record. */
  readonly label: string;
  start(setup: EngineSetup, handlers: EngineHandlers): void;
  /** Caller audio, PCM16 mono at any rate; the engine resamples to what its provider wants. */
  sendAudio(pcm: Int16Array, rate: number): void;
  /** A system event the agent should react to, e.g. "The guest pressed 1 on the keypad". */
  sendNote(text: string): void;
  sendToolResults(results: ToolResult[]): void;
  close(): void;
}

// ── Tool schema conversion: Gemini's OBJECT/STRING/INTEGER → JSON Schema (OpenAI, ElevenLabs, Vapi, local) ──
type GeminiSchema = { type?: string; description?: string; properties?: Record<string, GeminiSchema>; items?: GeminiSchema; required?: string[]; enum?: string[] };

export function toJsonSchema(s: GeminiSchema | undefined): Record<string, unknown> {
  if (!s) return { type: "object", properties: {} };
  const out: Record<string, unknown> = { type: String(s.type ?? "object").toLowerCase() };
  if (s.description) out.description = s.description;
  if (s.enum) out.enum = s.enum;
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
  if (s.items) out.items = toJsonSchema(s.items);
  if (s.required?.length) out.required = s.required;
  if (out.type === "object" && !out.properties) out.properties = {};
  return out;
}

/** Tool arguments arrive as an object or a JSON string depending on the provider. */
export function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string" && raw.trim()) {
    try {
      const v = JSON.parse(raw);
      return v && typeof v === "object" ? v : {};
    } catch {
      return {};
    }
  }
  return {};
}

/** Collects caller audio into ~`ms` chunks so engines don't send a WebSocket frame per RTP packet. */
export class AudioBatcher {
  private parts: Int16Array[] = [];
  private samples = 0;
  constructor(private rate: number, private ms = 60) {}
  push(pcm: Int16Array): Int16Array | null {
    this.parts.push(pcm);
    this.samples += pcm.length;
    if (this.samples < (this.rate * this.ms) / 1000) return null;
    return this.flush();
  }
  flush(): Int16Array | null {
    if (!this.samples) return null;
    const out = new Int16Array(this.samples);
    let o = 0;
    for (const p of this.parts) {
      out.set(p, o);
      o += p.length;
    }
    this.parts = [];
    this.samples = 0;
    return out;
  }
}

export function wsText(data: unknown): string {
  return typeof data === "string" ? data : new TextDecoder().decode(data as ArrayBuffer);
}
