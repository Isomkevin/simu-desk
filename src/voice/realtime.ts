// WebSocket media streams ⇄ LiveSession (Gemini Live).
//
// Accepts:
//  • JSON media-stream protocols (Twilio-style `start` / `media` / `stop`, followed by SautiKit's Stream action and
//    most providers), payloads µ-law 8 kHz or linear PCM.
//  • Raw binary PCM16 frames (e.g. FreeSWITCH mod_audio_stream).
//
// Endpoint: wss://<host>/realtime/<provider>?property=<slug>&caller=<+254…>&session=<id>&rate=<pcm rate>
import type { ServerWebSocket } from "bun";
import { config } from "../config";
import { properties } from "../repo";
import { b64ToBytes, bytesToB64, bytesToInt16, int16ToBytes, mulawDecode, mulawEncode, resample } from "../lib/audio";
import { log, normalizePhone } from "../lib/util";
import { LiveSession, type AudioSink } from "./live";
import { VoiceTestBridge } from "./voicetest";
import { WebCallBridge } from "../burn/webcall";
import { CopilotBridge } from "../burn/copilot";
import { createBurnCall, type BurnCall } from "../burn/hub";

/** Real calls also get the live OpenUI desk (Dashboard → Live call). "off" saves the extra model calls. */
const LIVE_DESK = (process.env.BURN_LIVE_DESK ?? "on") !== "off";

export interface RealtimeData {
  provider: string;
  query: Record<string, string>;
  bridge?: { onJson(m: any): void; onBinary(b: Uint8Array): void; close(): void };
}

class StreamBridge implements AudioSink {
  private live: LiveSession | null = null;
  private desk: BurnCall | null = null;
  private streamId = "";
  private encoding: "mulaw" | "pcm16" = "mulaw";
  private rate = 8000;
  private binary = false;

  constructor(private ws: ServerWebSocket<RealtimeData>, private provider: string, private query: Record<string, string>) {}

  onJson(msg: any) {
    const event = String(msg.event ?? msg.type ?? "");
    if (event === "start" || msg.start) {
      const start = msg.start ?? msg;
      this.streamId = String(msg.streamSid ?? start.streamSid ?? start.streamId ?? msg.stream_id ?? "");
      const fmt = start.mediaFormat ?? start.media_format ?? {};
      const enc = String(fmt.encoding ?? start.encoding ?? "").toLowerCase();
      if (enc) this.encoding = enc.includes("l16") || enc.includes("pcm") || enc.includes("linear") ? "pcm16" : "mulaw";
      this.rate = Number(fmt.sampleRate ?? fmt.sample_rate ?? start.sampleRate ?? (this.encoding === "pcm16" ? config.sautikit.streamSampleRate : 8000));
      const custom = start.customParameters ?? start.custom_parameters ?? {};
      this.begin(
        String(custom.session ?? start.callSid ?? start.callId ?? start.call_id ?? this.query.session ?? (this.streamId || crypto.randomUUID())),
        String(custom.caller ?? start.from ?? start.caller ?? this.query.caller ?? ""),
        String(custom.to ?? start.to ?? this.query.to ?? ""),
      );
      return;
    }
    if (event === "media" && msg.media?.payload) {
      if (!this.live) this.begin(this.query.session ?? crypto.randomUUID(), this.query.caller ?? "", this.query.to ?? "");
      const bytes = b64ToBytes(msg.media.payload);
      this.live?.pushAudio(this.encoding === "mulaw" ? mulawDecode(bytes) : bytesToInt16(bytes), this.rate);
      return;
    }
    if (event === "dtmf" && msg.dtmf?.digit) this.live?.pushNote(`The guest pressed ${msg.dtmf.digit} on the keypad`);
    if (event === "stop" || event === "closed") this.close();
  }

  onBinary(bytes: Uint8Array) {
    if (!this.live) {
      this.binary = true;
      this.encoding = "pcm16";
      this.rate = Number(this.query.rate ?? 16000);
      this.begin(this.query.session ?? crypto.randomUUID(), this.query.caller ?? "", this.query.to ?? "");
    }
    this.live?.pushAudio(bytesToInt16(bytes), this.rate);
  }

  private begin(sessionId: string, caller: string, destination: string) {
    if (this.live) return;
    const property = (this.query.property && properties.bySlug(this.query.property)) || properties.forNumber(destination);
    if (!property) {
      log.error("realtime: no property configured");
      this.ws.close();
      return;
    }
    const callerPhone = normalizePhone(caller);
    const desk = LIVE_DESK && callerPhone ? createBurnCall(property, callerPhone, { kind: "phone", sessionId }) : null;
    this.desk = desk;
    const live = new LiveSession({
      property,
      sessionId,
      callerPhone,
      provider: this.provider,
      mode: "realtime",
      sink: this,
      onEvent: desk ? (e) => desk.onLive(e) : undefined,
    });
    desk?.attach({ pushNote: (n) => live.pushNote(n), language: () => live.lang.current });
    this.live = live;
    live.start();
  }

  // ── AudioSink ──
  play(pcm: Int16Array, rate: number) {
    const out16 = resample(pcm, rate, this.rate);
    const out = this.encoding === "mulaw" ? mulawEncode(out16) : int16ToBytes(out16);
    if (this.binary) {
      this.ws.send(out);
      return;
    }
    const frameBytes = Math.round(this.rate * 0.02) * (this.encoding === "mulaw" ? 1 : 2);
    for (let i = 0; i < out.length; i += frameBytes)
      this.ws.send(JSON.stringify({ event: "media", streamSid: this.streamId, media: { payload: bytesToB64(out.subarray(i, i + frameBytes)) } }));
  }
  clear() {
    if (!this.binary) this.ws.send(JSON.stringify({ event: "clear", streamSid: this.streamId }));
  }
  hangup() {
    this.close();
  }

  close() {
    this.live?.close();
    this.desk?.end();
    try {
      this.ws.close();
    } catch {}
  }
}

export const realtimeHandlers = {
  open(ws: ServerWebSocket<RealtimeData>) {
    // "voice-test" = the dashboard's Talk to it (browser mic); everything else is a phone media stream.
    ws.data.bridge =
      ws.data.provider === "voice-test"
        ? new VoiceTestBridge(ws, ws.data.query)
        : ws.data.provider === "web-call"
          ? new WebCallBridge(ws, ws.data.query)
          : ws.data.provider === "copilot"
            ? new CopilotBridge(ws, ws.data.query)
            : new StreamBridge(ws, ws.data.provider, ws.data.query);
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
