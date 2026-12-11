// The phone emulator's call: browser microphone ⇄ a real Simu Desk voice session, over a WebSocket.
// Same brains, tools, bookings and owner summary as a call on the lodge's number; only the line is different.
//
//   POST /dashboard/burn/call  → { callId, token }      (behind the dashboard login)
//   WS   /web-call?token=…     → WebCallBridge ⇄ LiveSession(mode "web-call")
//   browser → server: binary PCM16 mono 16 kHz, JSON {type:"dtmf", digit}
//   server → browser: binary PCM16 mono 24 kHz, JSON {type:"clear"|"ready"|"ended"|"failed", text}
import type { ServerWebSocket } from "bun";
import { log } from "../lib/util";
import { bytesToInt16, int16ToBytes, resample } from "../lib/audio";
import { LiveSession } from "../voice/live";
import { burnCall, type BurnCall } from "./hub";

export const WEB_OUT_RATE = 24000;
const tokens = new Map<string, { callId: string; exp: number }>();

export function issueWebCallToken(callId: string): string {
  const now = Date.now();
  for (const [k, v] of tokens) if (v.exp < now) tokens.delete(k);
  const t = crypto.randomUUID().replace(/-/g, "");
  tokens.set(t, { callId, exp: now + 60_000 });
  return t;
}

function redeem(token: string): BurnCall | null {
  const t = tokens.get(token);
  tokens.delete(token);
  return t && t.exp >= Date.now() ? burnCall(t.callId) : null;
}

export class WebCallBridge {
  private live: LiveSession | null = null;
  private call: BurnCall | null = null;

  constructor(private ws: ServerWebSocket<any>, query: Record<string, string>) {
    const call = redeem(query.token ?? "");
    if (!call) {
      this.event({ type: "failed", text: "This call link has expired. Dial again." });
      ws.close(1008, "expired");
      return;
    }
    this.call = call;
    const session = new LiveSession({
      property: call.property,
      sessionId: call.sessionId,
      callerPhone: call.phone,
      provider: "web-call",
      mode: "web-call",
      sink: {
        play: (pcm, rate) => this.send(int16ToBytes(rate === WEB_OUT_RATE ? pcm : resample(pcm, rate, WEB_OUT_RATE))),
        clear: () => this.event({ type: "clear", text: "" }),
        hangup: () => {
          this.event({ type: "ended", text: "The receptionist ended the call." });
          setTimeout(() => this.close(), 1500);
        },
      },
      onEvent: (e) => {
        call.onLive(e);
        if (e.type === "ready" || e.type === "failed" || e.type === "ended") this.event({ type: e.type, text: e.text });
      },
    });
    this.live = session;
    call.attach({ pushNote: (n) => session.pushNote(n), language: () => session.lang.current });
    session.start();
    log.info(`burn: web call ${call.id} from ${call.phone} → ${call.property.name}`);
  }

  onJson(m: any) {
    if (m?.type === "dtmf" && typeof m.digit === "string") this.live?.pushNote(`The guest pressed ${m.digit.slice(0, 1)} on the keypad`);
    if (m?.type === "hangup") this.close();
  }

  onBinary(b: Uint8Array) {
    if (b.byteLength >= 2) this.live?.pushAudio(bytesToInt16(b), 16000);
  }

  close() {
    const live = this.live;
    this.live = null;
    live?.close();
    this.call?.end();
    try {
      this.ws.close();
    } catch {}
  }

  private send(bytes: Uint8Array) {
    try {
      this.ws.send(bytes);
    } catch {}
  }
  private event(e: { type: string; text: string }) {
    try {
      this.ws.send(JSON.stringify(e));
    } catch {}
  }
}
