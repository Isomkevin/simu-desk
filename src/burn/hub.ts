// Burn the Chat: one live call, two OpenUI screens.
//
// Works for both kinds of call: a call from the phone emulator (webcall.ts) and a real call on the lodge's number
// (voice/realtime.ts). On a real call the guest screen reaches the caller's own phone as a link by SMS (/s/:token).
// Everything
// that happens on the call (what each side said, the booking tools, deposit prompts, payments) lands here, and
// after each step the model redraws two screens in OpenUI Lang:
//   desk  — what the lodge's staff need to see right now
//   guest — what the caller sees on their own phone, while still talking
// Both stream to the browser over SSE. Taps on either screen go back into the call as notes to the receptionist.
import type { Booking, Property } from "../db";
import { db } from "../db";
import { roomTypes } from "../repo";
import { calls as callRecords } from "../repo";
import { log } from "../lib/util";
import { config } from "../config";
import { sendSms } from "../channels/sms";
import { burnBus, type BurnEvent } from "./bus";
import { mergeProgram, stripFences, systemPrompt, type Screen } from "./prompt";
import { streamText } from "./stream";

export interface Sub {
  send(ev: Record<string, unknown>): void;
}

interface ScreenState {
  program: string;
  v: number;
  busy: boolean;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  ctrl: AbortController | null;
}

interface LiveHandle {
  pushNote(note: string): void;
  language(): string;
}

const MAX_TRANSCRIPT = 24;
const TOOLS_THAT_SHOW = new Set(["check_availability", "hold_booking", "confirm_booking", "find_my_booking", "change_booking", "cancel_booking", "resend_payment_request"]);

export type CallKind = "emulator" | "phone";

export interface CallOpts {
  kind?: CallKind;
  /** The voice session id when the call already has one (a real phone call). */
  sessionId?: string;
  /** "copilot": staff talk to the guest and the AI listens (src/burn/copilot.ts). Default: the AI receptionist talks. */
  mode?: "receptionist" | "copilot";
  /** Emulator only: the wallet on its SIM ("M-PESA", "MoMo"…) and the network's name. */
  wallet?: string;
  network?: string;
}

/** Send the guest screen link by SMS on real calls ("off" to disable). */
const GUEST_LINKS = (process.env.BURN_GUEST_LINKS ?? "on") !== "off";

export class BurnCall {
  readonly id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  readonly kind: CallKind;
  readonly sessionId: string;
  readonly network: string;
  readonly mode: "receptionist" | "copilot";
  /** Opaque token for the caller's own guest screen page (/s/:token). */
  readonly guestToken = crypto.randomUUID().replace(/-/g, "");
  guestLinkSent = false;
  status: "connecting" | "live" | "ended" = "connecting";
  readonly createdAt = Date.now();
  liveAt = 0;
  endedAt = 0;
  transcript: { role: string; text: string; at: number }[] = [];
  tools: { name: string; args: unknown; result: unknown; at: number }[] = [];
  actions: { from: Screen; text: string; at: number }[] = [];
  messages: { body: string; kind: string; at: number }[] = [];
  deposit: { checkoutId: string; bookingId: number; amount: number; app: string; ref: string; state: "asked" | "paid" | "failed" } | null = null;
  /** Bookings this call asked a deposit for or paid, besides those the call record links. */
  private touched = new Set<number>();
  brain = "";
  /** A Co-Pilot call with Co-Pilot switched off: a plain call, so the model draws nothing (src/burn/copilot.ts) */
  private paused = false;
  live: LiveHandle | null = null;
  guestOffered = false;
  private subs = new Set<Sub>();
  private screens: Record<Screen, ScreenState> = { desk: blank(), guest: blank() };
  private off: () => void;

  constructor(readonly property: Property, readonly phone: string, opts: CallOpts = {}) {
    this.kind = opts.kind ?? "emulator";
    this.sessionId = opts.sessionId ?? `web-${this.id}`;
    this.network = opts.network ?? "";
    this.mode = opts.mode ?? "receptionist";
    // Only the emulator takes over the number: on a real call, texts and prompts go to the real phone.
    if (this.kind === "emulator") burnBus.register(phone, this.id, opts.wallet);
    this.off = burnBus.on((e) => this.onBus(e));
  }

  /** For the live-calls list. */
  summary() {
    return {
      id: this.id,
      kind: this.kind,
      mode: this.mode,
      phone: this.phone,
      lodge: this.property.name,
      status: this.status,
      startedAt: this.createdAt,
      liveAt: this.liveAt,
      endedAt: this.endedAt,
      lastLine: this.transcript[this.transcript.length - 1]?.text ?? "",
    };
  }

  // ── Subscribers (SSE) ──

  subscribe(s: Sub) {
    this.subs.add(s);
    s.send({
      type: "snapshot",
      status: this.status,
      kind: this.kind,
      mode: this.mode,
      lodge: this.property.name,
      phone: this.phone,
      liveAt: this.liveAt,
      brain: this.brain,
      transcript: this.transcript,
      tools: this.tools.map((t) => t.name),
      desk: this.screens.desk.program,
      guest: this.screens.guest.program,
      guestOffered: this.guestOffered,
      deposit: this.deposit,
      messages: this.messages,
    });
    return () => this.subs.delete(s);
  }

  private broadcast(ev: Record<string, unknown>) {
    for (const s of this.subs) {
      try {
        s.send(ev);
      } catch {}
    }
  }

  // ── Call events ──

  attach(live: LiveHandle) {
    this.live = live;
  }

  onLive(e: { type: string; text: string; role?: string; data?: any }) {
    switch (e.type) {
      case "brain":
        this.brain = e.text;
        // Changed mid-call (Co-Pilot switched on or off): the desk's badge says so at once
        if (this.status === "live") this.broadcast({ type: "status", status: "live", brain: this.brain });
        break;
      case "ready":
        this.status = "live";
        this.liveAt = Date.now();
        this.broadcast({ type: "status", status: "live", brain: this.brain });
        this.schedule("desk", 50);
        break;
      case "transcript":
        if (!e.text) break;
        this.transcript.push({ role: e.role ?? "agent", text: e.text, at: Date.now() });
        if (this.transcript.length > 200) this.transcript.shift();
        this.broadcast({ type: "transcript", role: e.role, text: e.text });
        // The guest's words change what the desk needs; the agent's reply rarely does on its own.
        if (e.role === "guest" || e.role === "staff") this.schedule("desk", 700);
        break;
      case "tool": {
        const d = e.data ?? {};
        this.tools.push({ name: d.name, args: d.args, result: d.result, at: Date.now() });
        this.broadcast({ type: "tool", name: d.name });
        this.schedule("desk", 150);
        if (TOOLS_THAT_SHOW.has(d.name)) this.schedule("guest", 250);
        break;
      }
      case "failed":
        this.broadcast({ type: "notice", text: e.text });
        break;
      case "ended":
        this.end();
        break;
    }
  }

  private onBus(e: BurnEvent) {
    if (this.status === "ended" && e.type !== "payment") return;
    if (e.type === "sms" && e.to === this.phone && (this.kind === "phone") === !!e.network) {
      this.messages.push({ body: e.body, kind: e.kind, at: Date.now() });
      this.broadcast({ type: "sms", body: e.body, kind: e.kind });
      this.schedule("desk", 400);
    } else if (e.type === "deposit-prompt" && e.to === this.phone && (this.kind === "phone" || e.checkoutId.startsWith("emu-"))) {
      this.deposit = { checkoutId: e.checkoutId, bookingId: e.bookingId, amount: e.amount, app: e.app, ref: e.ref, state: "asked" };
      this.touched.add(e.bookingId);
      this.broadcast({ type: "deposit-prompt", checkoutId: e.checkoutId, amount: e.amount, currency: e.currency, lodge: e.lodge, app: e.app, ref: e.ref });
      this.schedule("desk", 100);
      this.schedule("guest", 150);
    } else if (e.type === "payment" && (this.touched.has(e.bookingId) || this.bookings().some((b) => b.id === e.bookingId))) {
      const paid = e.status === "paid" || e.status === "demo_paid";
      if (this.deposit) this.deposit.state = paid ? "paid" : "failed";
      this.broadcast({ type: "payment", status: paid ? "paid" : "failed" });
      if (this.status !== "ended")
        this.live?.pushNote(
          paid
            ? "The guest's deposit has just come through: it is paid. Tell them warmly that their booking is confirmed."
            : "The guest's deposit did not go through. Offer to send the payment request again.",
        );
      this.schedule("desk", 100);
      this.schedule("guest", 100);
    }
  }

  /** The co-pilot's reply to staff (what it did, a line to say): shown on the page, fed to the next desk screen. */
  copilotSays(text: string) {
    const clean = text.trim().slice(0, 400);
    if (!clean) return;
    this.copilotLines.push({ text: clean, at: Date.now() });
    this.broadcast({ type: "copilot", text: clean });
    this.schedule("desk", 100);
    this.schedule("guest", 300);
  }
  copilotLines: { text: string; at: number }[] = [];

  /**
   * A tap on one of the screens: goes to the receptionist as a note, so it answers out loud. After the call
   * there's no receptionist to hear it, so it's refused (false) and the page says so; only staff on a Co-Pilot
   * call can still ask Co-Pilot to do things (send the deposit request after hanging up, say).
   */
  action(from: Screen, text: string, form?: Record<string, unknown>): boolean {
    const clean = text.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!clean) return false;
    if (this.status === "ended" && !(from === "desk" && this.mode === "copilot")) {
      callRecords.appendLine(this.sessionId, "system", `${from === "guest" ? "Guest tapped" : "Desk asked"} after the call ended (not acted on): ${clean}`);
      return false;
    }
    this.actions.push({ from, text: clean, at: Date.now() });
    const filled = form && Object.keys(form).length ? ` They filled in: ${JSON.stringify(form).slice(0, 300)}.` : "";
    const note =
      from === "guest"
        ? `The guest tapped "${clean}" on the screen we sent to their phone.${filled} Respond to it out loud and act on it, as if they had said it.`
        : this.mode === "copilot"
          ? `${clean}.${filled}`
          : `The lodge staff watching the dashboard asked you: "${clean}".${filled} Do it now if it is reasonable, and tell the guest naturally.`;
    this.live?.pushNote(note);
    callRecords.appendLine(this.sessionId, "system", `${from === "guest" ? "Guest tapped" : "Desk asked"}: ${clean}`);
    this.broadcast({ type: "action", from, text: clean });
    this.schedule("desk", 200);
    if (from === "guest") this.schedule("guest", 200);
    return true;
  }

  end() {
    if (this.status === "ended") return;
    this.status = "ended";
    this.endedAt = Date.now();
    this.broadcast({ type: "status", status: "ended" });
    this.schedule("desk", 300);
    if (this.guestOffered) this.schedule("guest", 300);
    // Payments can still land after hang-up; stop routing texts to the emulator a little later.
    setTimeout(() => {
      if (this.kind === "emulator") burnBus.release(this.phone, this.id);
      this.off();
    }, 5 * 60_000);
  }

  // ── Screens ──

  /** Co-Pilot switched off (or back on) during a call: stop drawing, or redraw the desk from what's been said. */
  pause(off: boolean) {
    this.paused = off;
    if (!off) this.schedule("desk", 50);
  }

  private schedule(screen: Screen, delay: number) {
    if (this.paused) return;
    const s = this.screens[screen];
    if (s.busy) {
      s.dirty = true;
      return;
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      s.timer = null;
      void this.generate(screen);
    }, delay);
  }

  private async generate(screen: Screen) {
    const s = this.screens[screen];
    s.busy = true;
    s.dirty = false;
    const v = ++s.v;
    const base = s.program;
    const edit = !!base.trim();
    const ctrl = new AbortController();
    s.ctrl = ctrl;
    let raw = "";
    this.broadcast({ type: "screen-start", screen, v, base });
    try {
      const system = await systemPrompt(screen, edit);
      const user = this.context(screen, base);
      await streamText({
        system,
        user,
        signal: ctrl.signal,
        onText: (delta) => {
          raw += delta;
          this.broadcast({ type: "screen-chunk", screen, v, text: delta });
        },
      });
      const patch = stripFences(raw).trim();
      if (patch) s.program = edit ? await mergeProgram(base, patch) : patch;
      this.broadcast({ type: "screen-end", screen, v, program: s.program });
      if (screen === "guest" && !this.guestOffered && s.program) this.offerGuestScreen();
    } catch (err) {
      if (!ctrl.signal.aborted) {
        log.warn(`burn: ${screen} screen failed: ${(err as Error).message}`);
        this.broadcast({ type: "screen-end", screen, v, program: s.program, error: String((err as Error).message ?? err) });
      }
    } finally {
      s.busy = false;
      s.ctrl = null;
      if (s.dirty) this.schedule(screen, 150);
    }
  }

  /** The first guest screen: a notification on the phone, and the receptionist is told it can point to it. */
  private offerGuestScreen() {
    this.guestOffered = true;
    if (this.kind === "phone") {
      // A real caller: the screen goes to their own phone as a link. Without the link there's nothing to point to.
      if (!GUEST_LINKS || this.guestLinkSent) return;
      this.guestLinkSent = true;
      const url = `${config.publicBaseUrl}/s/${this.guestToken}`;
      void sendSms(this.phone, `${this.property.name}: your stay details, live while we talk. Tap to view and confirm: ${url}`, this.property.id, "burn-guest-screen").catch((err) =>
        log.warn(`burn: guest link SMS failed: ${(err as Error).message}`),
      );
    }
    this.broadcast({ type: "guest-link", lodge: this.property.name });
    if (this.status === "live")
      this.live?.pushNote(
        this.kind === "phone"
          ? "We just texted the guest a link to a screen with these details. Mention once, briefly, that they can open it and tap to choose or confirm while you talk."
          : "A screen with these details was just sent to the guest's phone. Mention once, briefly, that they can look at it and tap to choose or confirm.",
      );
  }

  /** A booking paid from this phone (Pay Bill quoting its reference) belongs to the call too. */
  touch(bookingId: number) {
    this.touched.add(bookingId);
  }

  private bookings(): Booking[] {
    const rec = callRecords.bySession(this.sessionId);
    if (!rec) return [];
    return db.query<Booking, [number]>("SELECT * FROM bookings WHERE call_id = ? ORDER BY id").all(rec.id);
  }

  private context(screen: Screen, current: string): string {
    const p = this.property;
    const rooms = roomTypes.forProperty(p.id);
    const roomName = (id: number) => rooms.find((r) => r.id === id)?.name ?? "Room";
    const now = Date.now();
    const state = {
      screen: screen === "desk" ? "lodge dashboard (wide)" : "guest's phone (narrow)",
      today: new Date().toISOString().slice(0, 10),
      lodge: {
        name: p.name,
        location: p.location,
        currency: p.currency,
        check_in_time: p.checkin_time,
        check_out_time: p.checkout_time,
        deposit_percent: p.deposit_percent,
        directions: p.directions,
        rooms: rooms.map((r) => ({ id: r.id, name: r.name, description: r.description, sleeps: r.capacity, price_per_night: r.price_per_night })),
      },
      call: {
        mode: this.mode,
        who_called: this.mode === "copilot" ? "the lodge's staff called the guest" : "the guest called the lodge",
        status: this.status,
        caller: this.phone,
        seconds: this.liveAt ? Math.round(((this.endedAt || now) - this.liveAt) / 1000) : 0,
        language: this.live?.language() ?? "en",
        receptionist: this.brain,
      },
      transcript: this.transcript.slice(-MAX_TRANSCRIPT).map((t) => ({ who: t.role === "guest" ? "caller" : t.role === "staff" ? "staff" : "receptionist", said: t.text })),
      copilot_said_to_staff: this.mode === "copilot" ? this.copilotLines.slice(-3).map((l) => l.text) : undefined,
      tool_results: this.tools.slice(-8).map((t) => ({ tool: t.name, args: t.args, result: clip(t.result) })),
      bookings: this.bookings().map((b) => ({
        reference: b.ref,
        room: roomName(b.room_type_id),
        guest_name: b.guest_name,
        check_in: b.check_in,
        check_out: b.check_out,
        nights: b.nights,
        guests: b.guests,
        total: b.total,
        deposit: b.deposit,
        status: b.status,
        payment: b.payment_status,
        hold_expires_at: b.hold_expires_at,
      })),
      deposit_request: this.deposit,
      texts_sent_to_guest: this.messages.slice(-3).map((m) => m.body),
      taps: this.actions.slice(-6).map((a) => `${a.from === "guest" ? "guest" : "staff"}: ${a.text}`),
    };
    const head = current
      ? `The screen currently on display:\n${current}\n\nThe call now:\n`
      : "Draw the first screen for this call.\n\nThe call now:\n";
    return head + JSON.stringify(state, null, 1);
  }
}

function blank(): ScreenState {
  return { program: "", v: 0, busy: false, dirty: false, timer: null, ctrl: null };
}

function clip(v: unknown): unknown {
  const s = JSON.stringify(v ?? null);
  return s.length <= 1500 ? v : s.slice(0, 1500) + "…";
}

// ── Registry ──

const live = new Map<string, BurnCall>();

export function createBurnCall(property: Property, phone: string, opts: CallOpts = {}): BurnCall {
  // One number, one call: a new call from the same number replaces the old one.
  for (const c of live.values()) if (c.phone === phone && c.kind === (opts.kind ?? "emulator") && c.status !== "ended") c.end();
  const call = new BurnCall(property, phone, opts);
  live.set(call.id, call);
  // Keep the last few calls so a page reload can still show them.
  if (live.size > 50) {
    const oldest = [...live.values()].filter((c) => c.status === "ended").sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldest) live.delete(oldest.id);
  }
  return call;
}

export const burnCall = (id: string) => live.get(id) ?? null;

/** The guest screen page's call. Links work for a day after the call. */
export function callByGuestToken(token: string): BurnCall | null {
  for (const c of live.values()) if (c.guestToken === token && (!c.endedAt || Date.now() - c.endedAt < 24 * 3600_000)) return c;
  return null;
}

/** Calls for the desk's list: live ones first, then the most recent. */
export function recentCalls(propertyId?: number) {
  return [...live.values()]
    .filter((c) => propertyId === undefined || c.property.id === propertyId)
    .sort((a, b) => Number(b.status !== "ended") - Number(a.status !== "ended") || b.createdAt - a.createdAt)
    .map((c) => c.summary());
}
