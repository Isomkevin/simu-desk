// ElevenLabs Agents over their conversation WebSocket.
//
// The agent lives in the owner's ElevenLabs account (Simu Desk creates it on "Connect", with the booking tools as
// client tools and overrides enabled). Each call passes this lodge's prompt and greeting as overrides, and the
// booking tools run here in Simu Desk.
//
//   → { type: "conversation_initiation_client_data", conversation_config_override: { agent: { prompt: { prompt }, first_message, language }, tts: { voice_id } } }
//   → { user_audio_chunk: base64 }                         (format from conversation_initiation_metadata)
//   ← conversation_initiation_metadata { conversation_initiation_metadata_event: { agent_output_audio_format, user_input_audio_format } }
//   ← audio { audio_event: { audio_base_64 } }
//   ← user_transcript { user_transcription_event: { user_transcript } }
//   ← agent_response { agent_response_event: { agent_response } }
//   ← interruption
//   ← ping { ping_event: { event_id } }  → { type: "pong", event_id }
//   ← client_tool_call { client_tool_call: { tool_name, tool_call_id, parameters } }
//   → { type: "client_tool_result", tool_call_id, result, is_error }
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, mulawDecode, mulawEncode, resample } from "../../lib/audio";
import { log } from "../../lib/util";
import { AudioBatcher, parseArgs, wsText, type EngineHandlers, type EngineSetup, type ToolResult, type VoiceEngine } from "./types";

export const elevenApiBase = () => (process.env.ELEVENLABS_API_BASE || "https://api.elevenlabs.io").replace(/\/+$/, "");
const elevenWsBase = () => (process.env.ELEVENLABS_WS_BASE || elevenApiBase().replace(/^http/, "ws")).replace(/\/+$/, "");

export interface ElevenLabsOptions {
  apiKey: string;
  agentId: string;
  voiceId?: string;
  /** ISO code for the agent's language, e.g. "en" or "sw". Empty = agent default. */
  language?: string;
}

interface Fmt {
  enc: "pcm" | "ulaw";
  rate: number;
}
function parseFormat(f: string | undefined, fallback: Fmt): Fmt {
  const m = /^(pcm|ulaw)_(\d+)$/.exec(String(f ?? ""));
  return m ? { enc: m[1] as Fmt["enc"], rate: Number(m[2]) } : fallback;
}

/** Signed URL for a private agent (needs the API key), else the public URL. */
export async function elevenConversationUrl(apiKey: string, agentId: string): Promise<string> {
  if (apiKey) {
    const res = await fetch(`${elevenApiBase()}/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`, {
      headers: { "xi-api-key": apiKey },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const j = (await res.json()) as { signed_url?: string };
      if (j.signed_url) return j.signed_url;
    } else if (res.status === 401 || res.status === 403) {
      throw new Error(`ElevenLabs rejected the API key (${res.status})`);
    } else if (res.status === 404) {
      throw new Error("ElevenLabs agent not found. Reconnect to create it again.");
    }
  }
  return `${elevenWsBase()}/v1/convai/conversation?agent_id=${encodeURIComponent(agentId)}`;
}

export class ElevenLabsEngine implements VoiceEngine {
  readonly kind = "elevenlabs";
  private ws: WebSocket | null = null;
  private ready = false;
  private closed = false;
  private queue: string[] = [];
  private input: Fmt = { enc: "pcm", rate: 16000 };
  private output: Fmt = { enc: "pcm", rate: 16000 };
  private batcher = new AudioBatcher(16000, 100);
  private h!: EngineHandlers;
  private setup!: EngineSetup;

  constructor(private opts: ElevenLabsOptions) {}

  get label() {
    return `ElevenLabs Agents (${this.opts.agentId.slice(0, 14)})`;
  }

  start(setup: EngineSetup, handlers: EngineHandlers) {
    this.setup = setup;
    this.h = handlers;
    if (!this.opts.agentId) {
      handlers.onClosed("ElevenLabs agent not set up", true);
      return;
    }
    elevenConversationUrl(this.opts.apiKey, this.opts.agentId)
      .then((url) => (this.closed ? undefined : this.open(url)))
      .catch((e) => {
        this.closed = true;
        handlers.onClosed(String((e as Error).message ?? e), true);
      });
  }

  private open(url: string) {
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      const agent: Record<string, unknown> = { prompt: { prompt: this.setup.prompt }, first_message: this.setup.firstMessage };
      if (this.opts.language) agent.language = this.opts.language;
      const override: Record<string, unknown> = { agent };
      if (this.opts.voiceId) override.tts = { voice_id: this.opts.voiceId };
      ws.send(JSON.stringify({ type: "conversation_initiation_client_data", conversation_config_override: override }));
    };
    ws.onmessage = (ev) => this.onMessage(wsText(ev.data));
    ws.onerror = (e) => log.error("elevenlabs error", String((e as ErrorEvent).message ?? e));
    ws.onclose = (e) => {
      if (this.ws !== ws || this.closed) return;
      this.closed = true;
      this.h.onClosed(`ElevenLabs closed (${e.code}${e.reason ? ` ${e.reason}` : ""})`, !this.ready);
    };
  }

  sendAudio(pcm: Int16Array, rate: number) {
    const chunk = this.batcher.push(resample(pcm, rate, this.input.rate));
    if (!chunk) return;
    const bytes = this.input.enc === "ulaw" ? mulawEncode(chunk) : int16ToBytes(chunk);
    this.send({ user_audio_chunk: bytesToB64(bytes) });
  }

  sendNote(text: string) {
    this.send({ type: "user_message", text: `[${text}]` });
  }

  sendToolResults(results: ToolResult[]) {
    for (const r of results)
      this.raw({ type: "client_tool_result", tool_call_id: r.id, result: JSON.stringify(r.result), is_error: typeof r.result?.error === "string" });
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
      case "conversation_initiation_metadata": {
        const ev = m.conversation_initiation_metadata_event ?? {};
        this.output = parseFormat(ev.agent_output_audio_format, this.output);
        this.input = parseFormat(ev.user_input_audio_format, this.input);
        this.batcher = new AudioBatcher(this.input.rate, 100);
        this.ready = true;
        for (const q of this.queue.splice(0)) this.ws!.send(q);
        this.h.onReady();
        break;
      }
      case "audio": {
        const b64 = m.audio_event?.audio_base_64;
        if (!b64) break;
        const bytes = b64ToBytes(b64);
        this.h.onAudio(this.output.enc === "ulaw" ? mulawDecode(bytes) : bytesToInt16(bytes), this.output.rate);
        break;
      }
      case "user_transcript": {
        const t = m.user_transcription_event?.user_transcript;
        if (t) this.h.onTranscript("guest", t);
        break;
      }
      case "agent_response": {
        const t = m.agent_response_event?.agent_response;
        if (t) this.h.onTranscript("agent", t);
        this.h.onTurnEnd();
        break;
      }
      case "interruption":
        this.h.onInterrupted();
        break;
      case "ping":
        this.raw({ type: "pong", event_id: m.ping_event?.event_id });
        break;
      case "client_tool_call": {
        const c = m.client_tool_call ?? {};
        if (c.tool_call_id) this.h.onToolCalls([{ id: String(c.tool_call_id), name: String(c.tool_name), args: parseArgs(c.parameters) }]);
        break;
      }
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
