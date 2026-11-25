// Full-duplex realtime voice: a media stream from the phone provider ⇄ Gemini Live, with the same booking tools.
//
// Works with:
//  • JSON media-stream protocols (Twilio-style `start` / `media` / `stop`, which SautiKit's Stream action and most
//    providers follow), payloads in µ-law 8 kHz or linear PCM.
//  • Raw binary PCM frames (e.g. FreeSWITCH mod_audio_stream bridging an Africa's Talking SIP call).
//
// Endpoint: wss://<host>/realtime/<provider>?property=<slug>&caller=<+254…>&session=<id>
import type { ServerWebSocket } from "bun";
import { config } from "../config";
import { calls, properties } from "../repo";
import type { Property } from "../db";
import { summarizeCall } from "../ai/agent";
import { systemPrompt } from "../ai/prompt";
import { executeTool, toolDeclarations, type AgentContext } from "../ai/tools";
import { sendOwnerCallSummary } from "../flows";
import { sendSms } from "../channels/sms";
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, mulawDecode, mulawEncode, resample } from "../lib/audio";
import { log, normalizePhone } from "../lib/util";

const liveUrl = () =>
  process.env.GEMINI_LIVE_URL ||
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const GEMINI_IN_RATE = 16000;
const GEMINI_OUT_RATE = 24000;

export interface RealtimeData {
  provider: string;
  query: Record<string, string>;
  bridge?: RealtimeBridge;
}

type Encoding = "mulaw" | "pcm16";

class RealtimeBridge {
  private gemini: WebSocket | null = null;
  private ready = false;
  private queue: string[] = [];
  private streamId = "";
  private encoding: Encoding = "mulaw";
  private rate = 8000;
  private binary = false;
  private ctx: AgentContext | null = null;
  private guestText = "";
  private agentText = "";
  private hangupAfterTurn = false;
  private closed = false;

  constructor(private ws: ServerWebSocket<RealtimeData>, private provider: string, private query: Record<string, string>) {}

  /** Provider's JSON control/media message. */
  onJson(msg: any) {
    const event = String(msg.event ?? msg.type ?? "");
    if (event === "start" || msg.start) {
      const start = msg.start ?? msg;
      this.streamId = String(msg.streamSid ?? start.streamSid ?? start.streamId ?? msg.stream_id ?? "");
      const fmt = start.mediaFormat ?? start.media_format ?? {};
      const enc = String(fmt.encoding ?? start.encoding ?? "").toLowerCase();
      this.encoding = enc.includes("l16") || enc.includes("pcm") || enc.includes("linear") ? "pcm16" : enc ? "mulaw" : this.encoding;
      this.rate = Number(fmt.sampleRate ?? fmt.sample_rate ?? start.sampleRate ?? (this.encoding === "pcm16" ? config.sautikit.streamSampleRate : 8000));
      const custom = start.customParameters ?? start.custom_parameters ?? {};
      this.begin({
        sessionId: String(custom.session ?? start.callSid ?? start.callId ?? start.call_id ?? this.query.session ?? this.streamId ?? crypto.randomUUID()),
        caller: String(custom.caller ?? start.from ?? start.caller ?? this.query.caller ?? ""),
        destination: String(custom.to ?? start.to ?? this.query.to ?? ""),
      });
      return;
    }
    if (event === "media" && msg.media?.payload) {
      if (!this.ctx) this.begin({ sessionId: this.query.session ?? crypto.randomUUID(), caller: this.query.caller ?? "", destination: this.query.to ?? "" });
      this.sendAudioToGemini(b64ToBytes(msg.media.payload));
      return;
    }
    if (event === "stop" || event === "closed") this.close();
  }

  /** Raw binary PCM frames (FreeSWITCH / Asterisk style bridges). */
  onBinary(bytes: Uint8Array) {
    if (!this.ctx) {
      this.binary = true;
      this.encoding = "pcm16";
      this.rate = Number(this.query.rate ?? 16000);
      this.begin({ sessionId: this.query.session ?? crypto.randomUUID(), caller: this.query.caller ?? "", destination: this.query.to ?? "" });
    }
    this.sendAudioToGemini(bytes);
  }

  private begin(info: { sessionId: string; caller: string; destination: string }) {
    if (this.ctx) return;
    const property: Property | null =
      (this.query.property && properties.bySlug(this.query.property)) || properties.forNumber(info.destination);
    if (!property) {
      log.error("realtime: no property configured");
      this.ws.close();
      return;
    }
    const caller = normalizePhone(info.caller);
    calls.start(info.sessionId, property.id, caller, this.provider, "realtime");
    this.ctx = { property, sessionId: info.sessionId, callerPhone: caller, channel: "realtime" };
    log.info(`🎙️ realtime call ${info.sessionId} (${this.provider}) from ${caller} → ${property.name}`);
    this.connectGemini();
  }

  private connectGemini() {
    if (!config.ai.geminiApiKey) {
      log.error("realtime: GEMINI_API_KEY missing");
      this.ws.close();
      return;
    }
    const ws = new WebSocket(`${liveUrl()}?key=${encodeURIComponent(config.ai.geminiApiKey)}`);
    this.gemini = ws;
    ws.onopen = () => {
      const ctx = this.ctx!;
      ws.send(
        JSON.stringify({
          setup: {
            model: `models/${config.ai.liveModel}`,
            generationConfig: {
              responseModalities: ["AUDIO"],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.ai.liveVoice } } },
            },
            systemInstruction: { parts: [{ text: systemPrompt(ctx.property, "realtime", ctx.callerPhone) }] },
            tools: [{ functionDeclarations: toolDeclarations("realtime") }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
          },
        }),
      );
    };
    ws.onmessage = async (ev) => {
      const raw = typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer);
      let msg: any;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.setupComplete) {
        this.ready = true;
        // Let the agent greet first.
        ws.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: "user", parts: [{ text: "[Phone call connected. Greet the caller warmly in Swahili and English, briefly.]" }] }],
              turnComplete: true,
            },
          }),
        );
        for (const q of this.queue.splice(0)) ws.send(q);
        return;
      }
      if (msg.toolCall?.functionCalls) return this.handleToolCalls(msg.toolCall.functionCalls);
      const sc = msg.serverContent;
      if (!sc) return;
      if (sc.interrupted) this.clearProviderAudio();
      if (sc.inputTranscription?.text) this.guestText += sc.inputTranscription.text;
      if (sc.outputTranscription?.text) this.agentText += sc.outputTranscription.text;
      for (const part of sc.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) this.sendAudioToProvider(b64ToBytes(part.inlineData.data));
      }
      if (sc.turnComplete) {
        this.flushTranscript();
        if (this.hangupAfterTurn) setTimeout(() => this.close(), 2500);
      }
    };
    ws.onerror = (e) => log.error("gemini live error", String((e as ErrorEvent).message ?? e));
    ws.onclose = (e) => {
      log.info(`gemini live closed (${e.code}) ${e.reason ?? ""}`);
      this.close();
    };
  }

  private async handleToolCalls(fcs: { id: string; name: string; args?: Record<string, unknown> }[]) {
    const ctx = this.ctx!;
    const functionResponses = [];
    for (const fc of fcs) {
      ctx.action = undefined;
      let result = await executeTool(fc.name, (fc.args ?? {}) as Record<string, any>, ctx);
      const action = ctx.action as AgentContext["action"];
      if (action?.type === "transfer") {
        // A media stream can't dial out; promise a callback and alert the owner instead.
        if (ctx.property.owner_phone)
          await sendSms(ctx.property.owner_phone, `Simu Desk: please call back ${ctx.callerPhone} — ${action.reason}`, ctx.property.id, "owner-alert");
        result = { ...result, transferring: false, note: "Tell the guest the owner will call them back within a few minutes." };
      }
      if (action?.type === "hangup") this.hangupAfterTurn = true;
      calls.appendLine(ctx.sessionId, "system", `${fc.name}: ${JSON.stringify(result).slice(0, 300)}`);
      functionResponses.push({ id: fc.id, name: fc.name, response: result });
    }
    this.gemini?.send(JSON.stringify({ toolResponse: { functionResponses } }));
  }

  private flushTranscript() {
    if (!this.ctx) return;
    if (this.guestText.trim()) calls.appendLine(this.ctx.sessionId, "guest", this.guestText);
    if (this.agentText.trim()) calls.appendLine(this.ctx.sessionId, "agent", this.agentText);
    this.guestText = "";
    this.agentText = "";
  }

  private sendAudioToGemini(bytes: Uint8Array) {
    const pcm = this.encoding === "mulaw" ? mulawDecode(bytes) : bytesToInt16(bytes);
    const at16k = resample(pcm, this.rate, GEMINI_IN_RATE);
    const msg = JSON.stringify({ realtimeInput: { audio: { mimeType: `audio/pcm;rate=${GEMINI_IN_RATE}`, data: bytesToB64(int16ToBytes(at16k)) } } });
    if (this.ready && this.gemini?.readyState === WebSocket.OPEN) this.gemini.send(msg);
    else if (this.queue.length < 200) this.queue.push(msg);
  }

  private sendAudioToProvider(pcm24k: Uint8Array) {
    const pcm = resample(bytesToInt16(pcm24k), GEMINI_OUT_RATE, this.rate);
    const out = this.encoding === "mulaw" ? mulawEncode(pcm) : int16ToBytes(pcm);
    if (this.binary) {
      this.ws.send(out);
      return;
    }
    // Send in ~20 ms frames so providers can buffer and interrupt cleanly.
    const frameBytes = Math.max(160, Math.round((this.rate * 0.02) * (this.encoding === "mulaw" ? 1 : 2)));
    for (let i = 0; i < out.length; i += frameBytes) {
      this.ws.send(JSON.stringify({ event: "media", streamSid: this.streamId, media: { payload: bytesToB64(out.subarray(i, i + frameBytes)) } }));
    }
  }

  private clearProviderAudio() {
    if (!this.binary) this.ws.send(JSON.stringify({ event: "clear", streamSid: this.streamId }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.flushTranscript();
    try {
      this.gemini?.close();
    } catch {}
    try {
      this.ws.close();
    } catch {}
    if (this.ctx) {
      const id = this.ctx.sessionId;
      calls.end(id, {});
      sendOwnerCallSummary(id, summarizeCall).catch((e) => log.error("owner summary", e));
    }
  }
}

export const realtimeHandlers = {
  open(ws: ServerWebSocket<RealtimeData>) {
    ws.data.bridge = new RealtimeBridge(ws, ws.data.provider, ws.data.query);
  },
  message(ws: ServerWebSocket<RealtimeData>, message: string | Buffer) {
    const bridge = ws.data.bridge!;
    if (typeof message === "string") {
      try {
        bridge.onJson(JSON.parse(message));
      } catch (err) {
        log.warn("realtime: bad message", String(err));
      }
    } else bridge.onBinary(new Uint8Array(message));
  },
  close(ws: ServerWebSocket<RealtimeData>) {
    ws.data.bridge?.close();
  },
};
