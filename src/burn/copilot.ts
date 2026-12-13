// Co-Pilot mode: the lodge's staff talk to the guest themselves, and the AI listens to both sides and drives the
// live desk (screens, suggestions) and does what staff tap on it (check rooms, hold, deposit request, texts).
//
// Two ways in:
//   • the dashboard phone (Africa's Talking browser client) with Co-Pilot on: the browser taps its own microphone
//     and the call's remote audio and streams both here (sides "staff-tap" and "guest-tap"); audio isn't relayed,
//     Africa's Talking carries the call
//   • the Live call page: a desk phone calls the on-screen guest phone; this server relays the audio between them
//     (sides "staff" and "guest")
//
//   POST /dashboard/burn/copilot  → { callId, staffToken, guestToken }
//   WS   /copilot?token=…         binary PCM16 16 kHz in; for a relayed call, the other side's audio out (24 kHz)
//
// Every utterance is cut out by a simple voice-activity detector, transcribed (src/ai/stt.ts, the call's language
// route) and added to the call as a staff or guest line; the desk redraws from there.
import type { ServerWebSocket } from "bun";
import type { Property } from "../db";
import { calls } from "../repo";
import { log } from "../lib/util";
import { bytesToInt16, int16ToBytes, resample } from "../lib/audio";
import { transcribeAudio } from "../ai/stt";
import { getSession, runTurn, vocabulary } from "../ai/agent";
import { CallLanguage } from "../lang/state";
import { langSettings } from "../lang/settings";
import { createBurnCall, type BurnCall } from "./hub";

export type CopilotSide = "staff" | "guest" | "staff-tap" | "guest-tap";
const RATE = 16000;
const OUT_RATE = 24000;

interface Socket {
  send(data: string | Uint8Array): void;
}

/** One speaker's audio → utterances. Energy-based: speech starts above the noise floor, ends after 700 ms quiet. */
class Utterances {
  private floor = 300;
  private speaking = false;
  private quietMs = 0;
  private buf: Int16Array[] = [];
  private len = 0;
  private startedAt = 0;
  constructor(private onUtterance: (pcm: Int16Array, at: number) => void) {}

  push(pcm: Int16Array) {
    let sum = 0;
    for (const v of pcm) sum += v * v;
    const rms = Math.sqrt(sum / Math.max(1, pcm.length));
    const ms = (pcm.length / RATE) * 1000;
    const loud = rms > Math.max(450, this.floor * 3);
    if (!this.speaking) {
      this.floor = this.floor * 0.95 + Math.min(rms, 2000) * 0.05;
      if (!loud) return;
      this.speaking = true;
      this.startedAt = Date.now();
      this.buf = [];
      this.len = 0;
      this.quietMs = 0;
    }
    this.buf.push(pcm);
    this.len += pcm.length;
    this.quietMs = loud ? 0 : this.quietMs + ms;
    const total = (this.len / RATE) * 1000;
    if (this.quietMs >= 700 || total >= 14_000) this.flush();
  }

  flush() {
    if (!this.speaking) return;
    this.speaking = false;
    const speechMs = (this.len / RATE) * 1000 - this.quietMs;
    if (speechMs < 350) return;
    const out = new Int16Array(this.len);
    let o = 0;
    for (const b of this.buf) {
      out.set(b, o);
      o += b.length;
    }
    this.buf = [];
    this.onUtterance(out, this.startedAt);
  }
}

function wavBase64(pcm: Int16Array, rate = RATE): string {
  const data = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVE", 8);
  h.write("fmt ", 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]).toString("base64");
}

/** What the desk's call badge says */
const brainText = (on: boolean) => (on ? "Co-Pilot on" : "Co-Pilot off · transcribing");

export class CopilotCall {
  readonly burn: BurnCall;
  readonly staffToken = crypto.randomUUID().replace(/-/g, "");
  readonly guestToken = crypto.randomUUID().replace(/-/g, "");
  readonly lang: CallLanguage;
  private sockets: Partial<Record<"staff" | "guest", Socket>> = {};
  private ears: Record<"staff" | "guest", Utterances>;
  /** Transcripts land in the order they were spoken, whatever order the speech-to-text answers in. */
  private queue: Promise<void> = Promise.resolve();
  private working = false;
  private ended = false;
  /**
   * Co-Pilot on: the AI draws the desk screen from the conversation and acts on staff taps. Off: the call is still
   * transcribed (so the record is complete and Co-Pilot has the whole conversation if it's switched on later), but
   * nothing is drawn or acted on. Staff can switch it either way at any point in the call.
   */
  assisting: boolean;
  /** Sides transcribed in the staff member's browser (Settings › Call transcription): they send text, not work */
  private browserSides = new Set<"staff" | "guest">();

  constructor(readonly property: Property, readonly guestPhone: string, readonly relayed: boolean, wallet?: string, assisting = true) {
    this.assisting = assisting;
    const sessionId = `copilot-${crypto.randomUUID().slice(0, 12)}`;
    calls.start(sessionId, property.id, guestPhone, "copilot", "copilot", "outbound");
    // Calling the on-screen phone is a Simulator test, not a real guest.
    if (relayed) calls.markTest(sessionId);
    this.lang = new CallLanguage(langSettings(property));
    // The emulator's number on a relayed call; a real guest's number otherwise (texts go to the real phone)
    this.burn = createBurnCall(property, guestPhone, { kind: relayed ? "emulator" : "phone", sessionId, mode: "copilot", wallet });
    this.burn.attach({ pushNote: (n) => void this.act(n), language: () => this.lang.current });
    if (!assisting) this.burn.pause(true);
    this.ears = {
      staff: new Utterances((pcm, at) => this.heard("staff", pcm, at)),
      guest: new Utterances((pcm, at) => this.heard("guest", pcm, at)),
    };
  }

  /** A socket joined (staff desk phone, guest phone, or one of the dashboard phone's taps). */
  join(side: CopilotSide, ws: Socket) {
    const who = side.startsWith("staff") ? "staff" : "guest";
    if (!side.endsWith("-tap")) this.sockets[who] = ws;
    if (this.burn.status === "connecting" && (!this.relayed || (this.sockets.staff && this.sockets.guest))) {
      this.burn.onLive({ type: "brain", text: brainText(this.assisting) });
      this.burn.onLive({ type: "ready", text: "" });
      for (const s of Object.values(this.sockets)) s?.send(JSON.stringify({ type: "connected" }));
    }
  }

  /** Audio from one side: heard by the co-pilot, and passed to the other side on a relayed call. */
  audio(side: CopilotSide, pcm: Int16Array) {
    const who = side.startsWith("staff") ? "staff" : "guest";
    if (!this.browserSides.has(who)) this.ears[who].push(pcm);
    if (this.relayed && !side.endsWith("-tap")) {
      const other = this.sockets[who === "staff" ? "guest" : "staff"];
      other?.send(int16ToBytes(resample(pcm, RATE, OUT_RATE)));
    }
  }

  leave(side: CopilotSide) {
    const who = side.startsWith("staff") ? "staff" : "guest";
    if (side.endsWith("-tap") || this.sockets[who]) {
      this.ears[who].flush();
      if (!side.endsWith("-tap")) delete this.sockets[who];
      // Either side hanging up ends a relayed call; the dashboard phone ends when its staff tap closes
      if (this.relayed || who === "staff") this.end();
      const other = this.sockets[who === "staff" ? "guest" : "staff"];
      other?.send(JSON.stringify({ type: "ended" }));
    }
  }

  /** A side's browser says it transcribes (or, if it ran into trouble, that the server should take over again). */
  setBrowserStt(who: "staff" | "guest", on: boolean) {
    if (on) {
      this.ears[who].flush();
      this.browserSides.add(who);
    } else this.browserSides.delete(who);
  }

  /** A line the browser transcribed: written down exactly like one the server heard. */
  browserHeard(who: "staff" | "guest", text: string) {
    if (!this.browserSides.has(who) || this.ended) return;
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 2000);
    if (!clean) return;
    this.queue = this.queue.then(() => this.written(who, clean));
  }

  /** One transcribed line, from wherever it was heard */
  private written(who: "staff" | "guest", text: string, heard?: { lang: string; confidence: number }) {
    // Both people speak the call's language here (staff choose it as much as the guest)
    this.lang.observeGuest(text, heard);
    calls.appendLine(this.burn.sessionId, who === "guest" ? "guest" : "staff", text);
    this.burn.onLive({ type: "transcript", text, role: who === "guest" ? "guest" : "staff" });
  }

  /**
   * Staff switched Co-Pilot on or off during the call. On: the desk is redrawn at once from everything said so far
   * (the transcript never stopped) and taps are acted on again. Off: the screen holds still; the transcript goes on.
   */
  setAssisting(on: boolean) {
    if (this.ended || this.assisting === on) return;
    this.assisting = on;
    this.burn.pause(!on);
    this.burn.onLive({ type: "brain", text: brainText(on) });
    for (const s of Object.values(this.sockets)) s?.send(JSON.stringify({ type: "copilot", on }));
  }

  end() {
    if (this.ended) return;
    this.ended = true;
    void this.queue.then(() => {
      calls.end(this.burn.sessionId, { duration: Math.round((Date.now() - this.burn.createdAt) / 1000), status: "completed" });
      this.burn.end();
    });
  }

  private heard(who: "staff" | "guest", pcm: Int16Array, at: number) {
    const audio = { mimeType: "audio/wav", data: wavBase64(pcm) };
    const stt = transcribeAudio(audio, { purpose: "desk", propertyId: this.property.id, lang: this.lang.current, candidates: this.lang.enabled, vocabulary: vocabulary(getSession(this.burn.sessionId, this.property, this.guestPhone, "realtime").ctx) });
    this.queue = this.queue.then(async () => {
      const r = await stt.catch(() => null);
      const text = r?.text?.trim();
      if (!text) return;
      this.written(who, text, r?.lang ? { lang: r.lang, confidence: r.confidence ?? 0.6 } : undefined);
      void at;
    });
  }

  /**
   * Staff tapped something on the desk ("Hold the Lake View for Achieng"): the co-pilot does it with the booking
   * tools and says, for staff, what it did and one line they could say. Nothing is said to the guest by the AI.
   */
  private async act(note: string) {
    if (!this.assisting) {
      this.burn.copilotSays("Co-Pilot is off for this call. Turn it on to have me do that.");
      return;
    }
    if (this.working) await this.queue;
    this.working = true;
    try {
      const session = getSession(this.burn.sessionId, this.property, this.guestPhone, "realtime");
      session.ctx.callerPhone = this.guestPhone;
      // Staff are asking (no identity checks on bookings), in the language this call is in (not the lodge's default)
      session.ctx.staff = true;
      if (session.lang.current !== this.lang.current) session.lang.select(this.lang.current, "requested");
      session.ctx.lang = session.lang.current;
      const heard = this.burn.transcript
        .slice(-16)
        .map((t) => `${t.role === "guest" ? "Guest" : "Staff"}: ${t.text}`)
        .join("\n");
      const note = (retry: boolean) => ({
        systemNote:
          `CO-PILOT MODE. The lodge's staff member is on the phone with the guest; you are not speaking to the guest. ` +
          `What was said so far:\n${heard || "(nothing yet)"}\n\nStaff asked you: ${note}\n` +
          `Do it now with your tools when it is clear (use the guest's name, dates and phone from the conversation). ` +
          `Then reply in one or two short lines addressed to the staff member: what you did, and one sentence they could say to the guest next. ` +
          `Write the reply in the language the staff member is speaking on this call (English if they speak English), whatever language the lodge usually uses. ` +
          `Keep it under 220 characters.` +
          (retry ? ` (Your last attempt didn't go through: check what is already done before doing it again.)` : ""),
      });
      let r = await runTurn(session, note(false));
      // A busy model (free-tier limits) shouldn't leave staff with "having trouble": try once more after a pause
      for (let i = 0; r.failed && i < 2; i++) {
        await Bun.sleep(4000 + i * 4000);
        r = await runTurn(session, note(true));
      }
      this.burn.onLive({ type: "tool", text: "", data: { name: "copilot", args: { asked: note }, result: { reply: r.reply, failed: !!r.failed } } });
      // A failed turn's reply is the line meant for a guest: staff need to know what happened instead
      this.burn.copilotSays(
        r.failed
          ? "I couldn't finish that: the AI service is busy or not answering. Check the booking on the desk screen before you ask again, in case part of it went through."
          : r.reply,
      );
    } catch (err) {
      log.warn(`copilot: action failed: ${(err as Error).message}`);
      this.burn.copilotSays(`I couldn't do that: ${(err as Error).message}`);
    } finally {
      this.working = false;
    }
  }
}

// ── Registry and sockets ──

const byToken = new Map<string, { call: CopilotCall; side: CopilotSide }>();

export function startCopilot(property: Property, guestPhone: string, relayed: boolean, wallet?: string, assisting = true) {
  const call = new CopilotCall(property, guestPhone, relayed, wallet, assisting);
  byToken.set(call.staffToken, { call, side: relayed ? "staff" : "staff-tap" });
  byToken.set(call.guestToken, { call, side: relayed ? "guest" : "guest-tap" });
  // Tokens expire with the call (and after 3 hours at the latest)
  setTimeout(() => {
    byToken.delete(call.staffToken);
    byToken.delete(call.guestToken);
  }, 3 * 3600_000);
  return call;
}

export class CopilotBridge {
  private entry: { call: CopilotCall; side: CopilotSide } | null;
  constructor(private ws: ServerWebSocket<any>, query: Record<string, string>) {
    this.entry = byToken.get(query.token ?? "") ?? null;
    if (!this.entry) {
      ws.send(JSON.stringify({ type: "failed", text: "This call link has expired." }));
      ws.close(1008, "expired");
      return;
    }
    this.entry.call.join(this.entry.side, { send: (d) => this.safeSend(d) });
  }
  onJson(m: any) {
    if (m?.type === "hangup") this.close();
    // Only the staff side can switch Co-Pilot
    if (m?.type === "copilot" && this.entry?.side.startsWith("staff")) this.entry.call.setAssisting(!!m.on);
    // Transcription in the staff member's browser (only for the sockets this page opened: staff and guest lines)
    const who = this.entry?.side.startsWith("staff") ? "staff" : "guest";
    if (m?.type === "hello" && this.entry && !this.entry.side.endsWith("-tap")) this.entry.call.setBrowserStt(who, !!m.browserStt);
    if (m?.type === "transcript" && this.entry && typeof m.text === "string") this.entry.call.browserHeard(who, m.text);
  }
  onBinary(b: Uint8Array) {
    if (b.byteLength >= 2) this.entry?.call.audio(this.entry.side, bytesToInt16(b));
  }
  close() {
    const e = this.entry;
    this.entry = null;
    e?.call.leave(e.side);
    try {
      this.ws.close();
    } catch {}
  }
  private safeSend(d: string | Uint8Array) {
    try {
      this.ws.send(d);
    } catch {}
  }
}
