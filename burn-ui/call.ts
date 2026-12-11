// The emulator call: dialling, audio over the WebSocket, and the server's events (SSE) folded into one state.
import { useSyncExternalStore } from "react";
import { startMic, Speaker, tone, type Mic } from "./audio";

export interface ScreenStream {
  v: number;
  /** Program on display before this update (empty for the first screen). */
  base: string;
  /** Text streamed so far for this update: a full program, or an edit-mode patch when base is set. */
  raw: string;
  /** The settled program. */
  program: string;
  streaming: boolean;
  error?: string;
}

export interface Sms {
  id: number;
  /** Sender as the phone shows it: the lodge's name, or MPESA */
  from: string;
  body: string;
  at: number;
}

export interface DepositPrompt {
  checkoutId: string;
  amount: number;
  currency: string;
  lodge: string;
  app: string;
  ref: string;
  state: "asked" | "paying" | "paid" | "failed" | "declined";
}

export interface Activity {
  id: number;
  text: string;
  kind: "tool" | "guest" | "desk" | "sms" | "pay" | "system";
  at: number;
}

export interface CallState {
  phase: "idle" | "dialing" | "live" | "ended" | "failed";
  callId: string;
  caller: string;
  startedAt: number;
  liveAt: number;
  endedAt: number;
  brain: string;
  transcript: { role: string; text: string }[];
  desk: ScreenStream;
  guest: ScreenStream;
  guestOffered: boolean;
  guestSeen: boolean;
  sms: Sms[];
  smsUnread: number;
  deposit: DepositPrompt | null;
  activity: Activity[];
  notice: string;
  muted: boolean;
  micLevel: number;
}

const emptyScreen = (): ScreenStream => ({ v: 0, base: "", raw: "", program: "", streaming: false });

let seq = 1;

class CallStore {
  state: CallState = {
    phase: "idle",
    callId: "",
    caller: "",
    startedAt: 0,
    liveAt: 0,
    endedAt: 0,
    brain: "",
    transcript: [],
    desk: emptyScreen(),
    guest: emptyScreen(),
    guestOffered: false,
    guestSeen: false,
    sms: [],
    smsUnread: 0,
    deposit: null,
    activity: [],
    notice: "",
    muted: false,
    micLevel: 0,
  };
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private es: EventSource | null = null;
  private mic: Mic | null = null;
  private speaker: Speaker | null = null;
  private ringTimer: ReturnType<typeof setInterval> | null = null;
  private lodge = "";
  private lodgeName = "";
  private receipt = "";

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  get = () => this.state;

  private set(patch: Partial<CallState> | ((s: CallState) => Partial<CallState>)) {
    const p = typeof patch === "function" ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    for (const fn of this.listeners) fn();
  }

  private log(text: string, kind: Activity["kind"]) {
    this.set((s) => ({ activity: [...s.activity.slice(-40), { id: seq++, text, kind, at: Date.now() }] }));
  }

  speakerLevel() {
    return this.speaker?.level() ?? 0;
  }

  async dial(caller: string, lodge: string, lodgeName = "") {
    if (this.state.phase === "dialing" || this.state.phase === "live") return;
    this.lodge = lodge;
    this.lodgeName = lodgeName;
    this.reset();
    this.set({ phase: "dialing", caller, startedAt: Date.now(), notice: "" });
    this.speaker = new Speaker();
    await this.speaker.resume();
    this.startRingback();
    try {
      const r = await fetch("/dashboard/burn/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caller, lodge }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      this.set({ callId: j.callId, caller: j.phone });
      this.listen(j.callId);
      this.mic = await startMic(
        (pcm) => {
          if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
        },
        (peak) => {
          if (Math.abs(peak - this.state.micLevel) > 0.02) this.set({ micLevel: peak });
        },
      );
      const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/web-call?token=" + j.token);
      ws.binaryType = "arraybuffer";
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") {
          this.stopRingback();
          this.speaker?.play(e.data);
          return;
        }
        const m = JSON.parse(e.data);
        if (m.type === "clear") this.speaker?.clear();
        if (m.type === "ready") {
          this.stopRingback();
          this.set({ phase: "live", liveAt: Date.now() });
        }
        if (m.type === "failed") this.set({ notice: m.text });
        if (m.type === "ended") this.finish();
      };
      ws.onclose = () => this.finish();
      this.ws = ws;
    } catch (err) {
      this.stopRingback();
      this.set({ phase: "failed", notice: String((err as Error).message || err) });
      this.cleanupMedia();
    }
  }

  hangup() {
    try {
      this.ws?.send(JSON.stringify({ type: "hangup" }));
    } catch {}
    if (this.state.callId) void fetch("/dashboard/burn/hangup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ call: this.state.callId }) });
    this.finish();
  }

  dtmf(digit: string) {
    tone([697, 1209], 120);
    try {
      this.ws?.send(JSON.stringify({ type: "dtmf", digit }));
    } catch {}
  }

  toggleMute() {
    const muted = !this.state.muted;
    this.mic?.setMuted(muted);
    this.set({ muted });
  }

  markSmsRead() {
    this.set({ smsUnread: 0 });
  }
  markGuestSeen() {
    this.set({ guestSeen: true });
  }

  async action(screen: "desk" | "guest", text: string, form?: Record<string, unknown>) {
    if (!this.state.callId) return;
    await fetch("/dashboard/burn/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call: this.state.callId, screen, text, form }),
    });
  }

  async pay(approve: boolean) {
    const d = this.state.deposit;
    if (!d || !this.state.callId) return;
    this.set({ deposit: { ...d, state: approve ? "paying" : "declined" } });
    // The network takes a moment before the PIN is checked, as it does on a real phone
    if (approve) await new Promise((r) => setTimeout(r, 1800));
    const r = await fetch("/dashboard/burn/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call: this.state.callId, checkoutId: d.checkoutId, approve }),
    });
    const j = await r.json().catch(() => ({}));
    if (approve && j.receipt) this.receipt = String(j.receipt);
  }

  private listen(callId: string) {
    this.es?.close();
    const es = new EventSource(`/dashboard/burn/events/${callId}`);
    es.onmessage = (e) => this.onEvent(JSON.parse(e.data));
    this.es = es;
  }

  private onEvent(m: any) {
    switch (m.type) {
      case "snapshot":
        this.set({
          transcript: m.transcript.map((t: any) => ({ role: t.role, text: t.text })),
          desk: { ...emptyScreen(), program: m.desk },
          guest: { ...emptyScreen(), program: m.guest },
          guestOffered: m.guestOffered,
        });
        break;
      case "status":
        if (m.brain) this.set({ brain: m.brain });
        if (m.status === "live" && this.state.phase === "dialing") {
          this.stopRingback();
          this.set({ phase: "live", liveAt: Date.now() });
        }
        break;
      case "transcript":
        this.set((s) => ({ transcript: [...s.transcript, { role: m.role, text: m.text }] }));
        break;
      case "tool":
        this.log(toolLabel(m.name), "tool");
        break;
      case "action":
        this.log(m.from === "guest" ? `Guest tapped “${m.text}”` : `Desk: ${m.text}`, m.from === "guest" ? "guest" : "desk");
        break;
      case "sms":
        this.set((s) => ({ sms: [...s.sms, { id: seq++, from: this.lodgeName || "Lodge", body: m.body, at: Date.now() }], smsUnread: s.smsUnread + 1 }));
        this.log("Text sent to the guest's phone", "sms");
        break;
      case "deposit-prompt":
        this.set({ deposit: { checkoutId: m.checkoutId, amount: m.amount, currency: m.currency, lodge: m.lodge, app: m.app, ref: m.ref, state: "asked" } });
        this.log(`${m.app} prompt sent: ${m.currency} ${Number(m.amount).toLocaleString()}`, "pay");
        break;
      case "payment":
        this.set((s) => ({ deposit: s.deposit ? { ...s.deposit, state: m.status === "paid" ? "paid" : s.deposit.state === "declined" ? "declined" : "failed" } : null }));
        if (m.status === "paid" && this.state.deposit) this.mpesaConfirmation(this.state.deposit);
        this.log(m.status === "paid" ? "Deposit paid" : "Deposit not paid", "pay");
        break;
      case "guest-link":
        this.set({ guestOffered: true });
        this.log("Screen sent to the guest's phone", "system");
        break;
      case "notice":
        this.set({ notice: m.text });
        break;
      case "screen-start": {
        const key = m.screen as "desk" | "guest";
        this.set((s) => ({ [key]: { ...s[key], v: m.v, base: m.base, raw: "", streaming: true, error: undefined } }) as Partial<CallState>);
        break;
      }
      case "screen-chunk": {
        const key = m.screen as "desk" | "guest";
        this.set((s) => (s[key].v === m.v ? ({ [key]: { ...s[key], raw: s[key].raw + m.text } } as Partial<CallState>) : {}));
        break;
      }
      case "screen-end": {
        const key = m.screen as "desk" | "guest";
        this.set((s) => (s[key].v === m.v ? ({ [key]: { ...s[key], program: m.program, streaming: false, error: m.error } } as Partial<CallState>) : {}));
        break;
      }
    }
  }

  /** The SMS M-PESA itself sends after a payment, in its usual shape */
  private mpesaConfirmation(d: DepositPrompt) {
    const now = new Date();
    const date = `${now.getDate()}/${now.getMonth() + 1}/${String(now.getFullYear()).slice(2)}`;
    const time = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    const code = (this.receipt || "SL" + Math.random().toString(36).slice(2, 10)).toUpperCase().slice(0, 10);
    const amount = d.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const body = `${code} Confirmed. Ksh${amount} sent to ${d.lodge.toUpperCase()} for account ${d.ref} on ${date} at ${time}. New M-PESA balance is Ksh14,220.50. Transaction cost, Ksh0.00.`;
    setTimeout(() => this.set((s) => ({ sms: [...s.sms, { id: seq++, from: "MPESA", body, at: Date.now() }], smsUnread: s.smsUnread + 1 })), 1200);
  }

  private startRingback() {
    this.stopRingback();
    const ring = () => tone([440, 480], 1200, 0.04);
    ring();
    this.ringTimer = setInterval(ring, 3000);
  }
  private stopRingback() {
    if (this.ringTimer) clearInterval(this.ringTimer);
    this.ringTimer = null;
  }

  private finish() {
    if (this.state.phase === "ended" || this.state.phase === "idle") return;
    this.stopRingback();
    this.cleanupMedia();
    this.set({ phase: "ended", endedAt: Date.now(), micLevel: 0 });
    // Keep the SSE stream open: the screens still update after hang-up (payment, final summary).
  }

  private cleanupMedia() {
    this.mic?.stop();
    this.mic = null;
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    setTimeout(() => {
      this.speaker?.close();
      this.speaker = null;
    }, 400);
  }

  private reset() {
    this.es?.close();
    this.es = null;
    this.set({
      callId: "",
      transcript: [],
      desk: emptyScreen(),
      guest: emptyScreen(),
      guestOffered: false,
      guestSeen: false,
      sms: [],
      smsUnread: 0,
      deposit: null,
      activity: [],
      liveAt: 0,
      endedAt: 0,
      brain: "",
      muted: false,
    });
  }
}

function toolLabel(name: string) {
  return (
    {
      check_availability: "Checked availability",
      hold_booking: "Held a booking",
      confirm_booking: "Confirmed the booking",
      find_my_booking: "Looked up the guest's booking",
      change_booking: "Changed the booking",
      cancel_booking: "Cancelled the booking",
      resend_payment_request: "Re-sent the deposit request",
      transfer_to_owner: "Asked the owner to call back",
      end_call: "Wrapped up the call",
    } as Record<string, string>
  )[name] ?? name;
}

export const call = new CallStore();
export const useCall = () => useSyncExternalStore(call.subscribe, call.get);
