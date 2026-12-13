// The emulator call: dialling, audio over the WebSocket, and the server's events (SSE) folded into one state.
import { BrowserEars, engine as browserEngine } from "./stt/browserStt";
import { useSyncExternalStore } from "react";
import { startMic, startScriptedMic, Speaker, tone, type Mic, type ScriptedMic } from "./audio";
import { defaultNetworkFor, defaultPin, networkById, type Network } from "./sim/networks";

/** The emulator's SIM: its network, the phone's look, and the wallet's PIN and balance. */
export interface Sim {
  net: Network;
  os: "ios" | "android";
  pin: string;
  /** Wallet balance in the lodge's currency; set on first use. */
  balance: number | null;
}

function loadSim(): Sim {
  let saved: any = {};
  try {
    saved = JSON.parse(localStorage.getItem("burn.sim") || "{}");
  } catch {}
  const boot = (window as any).__BURN__;
  const net = saved.net ? networkById(saved.net) : null;
  // First visit: the network that suits the lodge's country.
  const pick = net ?? defaultNetworkFor(boot?.lodge?.country);
  return { net: pick, os: saved.os === "android" ? "android" : "ios", pin: saved.pin && String(saved.pin).length === pick.pin ? String(saved.pin) : defaultPin(pick), balance: null };
}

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
  /** When it reached the phone (for the prompt's timeout). */
  at: number;
  amount: number;
  currency: string;
  lodge: string;
  app: string;
  ref: string;
  state: "asked" | "paying" | "paid" | "failed" | "declined" | "expired";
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
  sim: Sim;
  /** Another call the desk is watching (a real phone line): read-only, no phone. */
  watching: string;
  /** Co-Pilot mode: staff call the guest from the desk phone; the AI listens and drives the screens. */
  copilot: boolean;
  /** A Co-Pilot call ringing on the on-screen guest phone */
  incoming: { from: string; number: string } | null;
  /** What the co-pilot said to staff (what it did, a line to say) */
  copilotSaid: { id: number; text: string }[];
  /** Staff called the guest from the desk phone (with Co-Pilot on or off) */
  copilotCall: boolean;
  /** On a desk-phone call: is Co-Pilot listening right now? Staff can switch it either way mid-call. */
  aiOn: boolean;
  /** Where this desk-phone call is being transcribed: in this browser, or by the server's route */
  sttWhere: "browser" | "server";
  /** On a live Co-Pilot call on one computer: who the microphone speaks for */
  talkingAs: "staff" | "guest";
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
    sim: loadSim(),
    watching: "",
    copilot: (() => {
      try {
        return localStorage.getItem("burn.copilot") === "on";
      } catch {
        return false;
      }
    })(),
    incoming: null,
    copilotSaid: [],
    copilotCall: false,
    aiOn: false,
    sttWhere: "server",
    talkingAs: "staff",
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

  setSim(patch: Partial<Sim>) {
    const sim = { ...this.state.sim, ...patch };
    if (patch.net && patch.net.id !== this.state.sim.net.id) {
      if (!patch.pin) sim.pin = defaultPin(patch.net);
      sim.balance = null;
    }
    this.set({ sim });
    try {
      localStorage.setItem("burn.sim", JSON.stringify({ net: sim.net.id, os: sim.os, pin: sim.pin }));
    } catch {}
  }

  /** Wallet balance, starting a few deposits' worth above the first amount it meets. */
  balanceFor(amount: number) {
    if (this.state.sim.balance === null) this.setSim({ balance: Math.round(amount * 4.6) + 0.5 });
    return this.state.sim.balance!;
  }

  /** Add a text to the phone, as if it had just arrived. */
  receive(from: string, body: string, delay = 0) {
    const add = () => this.set((s) => ({ sms: [...s.sms, { id: seq++, from, body, at: Date.now() }], smsUnread: s.smsUnread + 1 }));
    if (delay) setTimeout(add, delay);
    else add();
  }

  // ── Co-Pilot mode ──
  // Both ends can be on this page: the desk phone (staff) and the on-screen guest phone. Scripted (recordings):
  // each side has its own scripted voice, and each side's speaker plays the other, so every voice is heard once.
  // Live on one computer: one microphone, sent as whoever is talking (staff unless the guest's talk key is held),
  // and nothing is played back (the people are in the same room).
  private lines: Partial<Record<"staff" | "guest", { ws: WebSocket; mic?: ScriptedMic; ears?: BrowserEars }>> = {};

  /** Audio for one side of a desk-phone call: to the server (the call itself), and to this browser's ears if on */
  private sendAudio(side: "staff" | "guest", pcm: ArrayBuffer) {
    const l = this.lines[side];
    if (!l || l.ws.readyState !== WebSocket.OPEN) return;
    l.ws.send(pcm);
    l.ears?.push(new Int16Array(pcm));
  }
  private guestToken = "";
  private copilotScripted = false;
  private sharedMic: Mic | null = null;
  private talkingAs: "staff" | "guest" = "staff";

  setCopilot(on: boolean) {
    const busy = this.state.phase === "dialing" || this.state.phase === "live";
    if (busy && !this.state.copilotCall) return;
    if (busy) {
      // Mid-call: tell the server (it stops or starts listening at once); its answer confirms the switch
      const ws = this.lines.staff?.ws;
      if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "copilot", on }));
      this.set({ aiOn: on, copilot: on, copilotSaid: on ? this.state.copilotSaid : [] });
    } else this.set({ copilot: on });
    try {
      localStorage.setItem("burn.copilot", on ? "on" : "off");
    } catch {}
  }

  /** Who the one microphone speaks for on a live Co-Pilot call (the guest phone's hold-to-talk). */
  talkAs(side: "staff" | "guest") {
    this.talkingAs = side;
    if (this.state.talkingAs !== side) this.set({ talkingAs: side });
  }

  /** Staff call the guest from the desk phone. The on-screen phone rings; the AI listens once it's answered. */
  async callGuest(guest: string, lodge: string, lodgeName: string, opts: { scripted?: boolean; copilot?: boolean } = {}) {
    const ai = opts.copilot ?? this.state.copilot;
    if (this.state.phase === "dialing" || this.state.phase === "live") return;
    this.lodge = lodge;
    this.lodgeName = lodgeName;
    this.reset();
    this.copilotScripted = !!opts.scripted;
    this.set({ phase: "dialing", caller: guest, startedAt: Date.now(), notice: "", copilotSaid: [], copilotCall: true, aiOn: ai, copilot: ai });
    this.speaker = new Speaker();
    await this.speaker.resume();
    if (opts.scripted) {
      this.tapeSpeaker = this.speaker;
      this.speaker.startTape();
    }
    this.startRingback();
    try {
      const r = await fetch("/dashboard/burn/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ guest, lodge, relayed: true, wallet: this.state.sim.net.wallet, copilot: ai }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      this.guestToken = j.guestToken;
      this.set({ callId: j.callId, caller: j.guest });
      this.listen(j.callId);
      if (!opts.scripted) {
        this.talkingAs = "staff";
        this.sharedMic = await startMic(
          (pcm) => {
            if (!this.state.muted) this.sendAudio(this.talkingAs, pcm);
          },
          (peak) => Math.abs(peak - this.state.micLevel) > 0.02 && this.set({ micLevel: peak }),
        );
      }
      this.openLine("staff", j.staffToken);
      // The guest's phone rings (it's on this page)
      this.set({ incoming: { from: lodgeName, number: (window as any).__BURN__?.lodge?.number ?? "" } });
    } catch (err) {
      this.stopRingback();
      this.set({ phase: "failed", notice: String((err as Error).message || err) });
      this.cleanupMedia();
    }
  }

  /** The guest answers the Co-Pilot call on the on-screen phone. */
  answerCopilot() {
    if (!this.state.incoming || !this.guestToken) return;
    this.set({ incoming: null });
    this.openLine("guest", this.guestToken);
  }

  declineCopilot() {
    this.set({ incoming: null });
    this.hangup();
  }

  private openLine(side: "staff" | "guest", token: string) {
    const ws = new WebSocket((location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/copilot?token=" + token);
    ws.binaryType = "arraybuffer";
    let mic: ScriptedMic | undefined;
    if (this.copilotScripted) {
      mic = startScriptedMic(
        (pcm) => this.sendAudio(side, pcm),
        (peak) => side === "staff" && Math.abs(peak - this.state.micLevel) > 0.02 && this.set({ micLevel: peak }),
      );
    }
    // Transcribed in this browser (Settings › Call transcription): the server is told, and gets text, not work
    const stt = browserEngine();
    let ears: BrowserEars | undefined;
    if (stt) {
      ears = new BrowserEars(
        stt,
        (text) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: "transcript", text })),
        (err) => {
          // Something went wrong here: hand transcription back to the server for the rest of the call
          console.warn("browser transcription failed", err);
          for (const l of Object.values(this.lines)) {
            if (l) l.ears = undefined;
            if (l?.ws.readyState === WebSocket.OPEN) l.ws.send(JSON.stringify({ type: "hello", browserStt: false }));
          }
          this.set({ sttWhere: "server" });
        },
      );
      ws.addEventListener("open", () => {
        ws.send(JSON.stringify({ type: "hello", browserStt: true }));
        this.set({ sttWhere: "browser" });
      });
      void stt.load().catch(() => {});
    }
    ws.onmessage = (e) => {
      if (typeof e.data !== "string") {
        if (this.copilotScripted) this.speaker?.play(e.data, side);
        return;
      }
      const m = JSON.parse(e.data);
      if (m.type === "connected") {
        this.stopRingback();
        if (this.state.phase === "dialing") this.set({ phase: "live", liveAt: Date.now() });
      }
      if (m.type === "failed") this.set({ notice: m.text });
      if (m.type === "copilot" && side === "staff") this.set({ aiOn: !!m.on, copilot: !!m.on });
      if (m.type === "ended") this.finish();
    };
    ws.onclose = () => {
      this.lines[side]?.ears?.flush();
      if (side === "staff" && this.state.phase === "live") this.finish();
    };
    this.lines[side] = { ws, mic, ears };
  }

  /** The scripted staff member or guest says a line on a Co-Pilot call (recordings). Resolves when it's said. */
  async sayAs(side: "staff" | "guest", b64: string) {
    const mic = this.lines[side]?.mic;
    if (!mic) return;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await mic.say(new Int16Array(bytes.buffer, 0, bytes.length >> 1));
  }

  /** Watch another call on the desk (a real phone line). Hangs up nothing; the phone stays as it is. */
  watch(callId: string) {
    if (this.state.phase === "dialing" || this.state.phase === "live") return;
    this.reset();
    this.set({ watching: callId, callId, phase: "live", caller: "" });
    this.listen(callId);
  }

  // ── Recording hooks (scripts/record-call.ts) ──
  private scripted: ScriptedMic | null = null;
  private tapeSpeaker: Speaker | null = null;

  /** The scripted caller says one line (PCM16 16 kHz, base64). Resolves when it has been sent. */
  async say(b64: string) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
    this.speaker?.playCaller(pcm);
    await this.scripted?.say(pcm);
  }
  /** Is the receptionist's voice playing right now? */
  agentSpeaking() {
    return (this.speaker?.level() ?? 0) > 0.015;
  }
  /** The call's soundtrack so far, as base64 webm, and when it started (ms since epoch). */
  async tape(): Promise<{ b64: string; startedAt: number }> {
    const sp = this.tapeSpeaker;
    if (!sp) return { b64: "", startedAt: 0 };
    const blob = await sp.stopTape();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { b64: btoa(s), startedAt: sp.tapeStartedAt };
  }

  async dial(caller: string, lodge: string, lodgeName = "", opts: { scripted?: boolean } = {}) {
    if (this.state.phase === "dialing" || this.state.phase === "live") return;
    this.lodge = lodge;
    this.lodgeName = lodgeName;
    this.reset();
    this.set({ phase: "dialing", caller, startedAt: Date.now(), notice: "" });
    this.speaker = new Speaker();
    await this.speaker.resume();
    if (opts.scripted) {
      this.tapeSpeaker = this.speaker;
      this.speaker.startTape();
    }
    this.startRingback();
    try {
      const r = await fetch("/dashboard/burn/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ caller, lodge, wallet: this.state.sim.net.wallet, network: this.state.sim.net.id }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      this.set({ callId: j.callId, caller: j.phone });
      this.listen(j.callId);
      const onFrame = (pcm: ArrayBuffer) => {
        if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(pcm);
      };
      const onLevel = (peak: number) => {
        if (Math.abs(peak - this.state.micLevel) > 0.02) this.set({ micLevel: peak });
      };
      if (opts.scripted) {
        this.scripted = startScriptedMic(onFrame, onLevel);
        this.mic = this.scripted;
      } else this.mic = await startMic(onFrame, onLevel);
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

  clearNotice() {
    this.set({ notice: "" });
  }

  async action(screen: "desk" | "guest", text: string, form?: Record<string, unknown>) {
    if (!this.state.callId) return;
    const r = await fetch("/dashboard/burn/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call: this.state.callId, screen, text, form }),
    }).catch(() => null);
    // After the call there's nobody to act on a tap (except Co-Pilot, for staff): say so rather than look sent
    if (r && r.status === 409) this.set({ notice: "This call has ended, so that can't be done from this screen. Call the guest back, or open the booking in Bookings." });
    else if (!r || !r.ok) this.set({ notice: "That tap didn't go through. Check the connection and try again." });
  }

  /** The guest answered the push prompt: PIN sent (right or wrong), cancelled, or it timed out. */
  async pay(outcome: "approved" | "wrong_pin" | "cancelled" | "expired") {
    const d = this.state.deposit;
    if (!d || !this.state.callId) return;
    this.set({ deposit: { ...d, state: outcome === "approved" || outcome === "wrong_pin" ? "paying" : outcome === "expired" ? "expired" : "declined" } });
    const r = await fetch("/dashboard/burn/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call: this.state.callId, checkoutId: d.checkoutId, outcome: outcome === "expired" ? "timeout" : outcome }),
    });
    const j = await r.json().catch(() => ({}));
    if (j.receipt) this.receipt = String(j.receipt);
    if (outcome === "wrong_pin") this.receive(this.state.sim.net.sender, this.state.sim.net.wrongPin(), 900);
  }

  /** Pay Bill from the wallet's own menu, quoting the booking reference. The server settles the booking. */
  async paybill(account: string, amount: number): Promise<{ ok: boolean; message?: string }> {
    if (!this.state.callId) return { ok: false, message: "No network service. Call the lodge first." };
    const net = this.state.sim.net;
    const r = await fetch("/dashboard/burn/paybill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ call: this.state.callId, account, amount, wallet: net.wallet }),
    });
    const j = await r.json().catch(() => ({ ok: false, message: "Connection problem" }));
    if (!j.ok) return { ok: false, message: j.message };
    const balance = this.balanceFor(amount) - amount;
    this.setSim({ balance });
    this.receive(net.sender, net.receipt({ amount, currency: this.currency(), merchant: j.lodge, ref: j.ref, code: j.receipt, balance, at: new Date() }), 1500);
    return { ok: true };
  }

  private currency() {
    return this.state.deposit?.currency || (window as any).__BURN__?.lodge?.currency || "KES";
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
          ...(this.state.watching ? { phase: m.status === "ended" ? "ended" : "live", caller: m.phone, liveAt: m.liveAt || Date.now(), brain: m.brain || "" } : {}),
          transcript: m.transcript.map((t: any) => ({ role: t.role, text: t.text })),
          desk: { ...emptyScreen(), program: m.desk },
          guest: { ...emptyScreen(), program: m.guest },
          guestOffered: m.guestOffered,
        });
        break;
      case "status":
        if (m.brain) this.set({ brain: m.brain });
        if (m.status === "ended" && this.state.watching) this.set({ phase: "ended", endedAt: Date.now() });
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
        if (!this.state.watching) this.receive(this.lodgeName || "Lodge", m.body);
        this.log(this.state.watching ? `Text sent: ${String(m.body).slice(0, 70)}…` : "Text sent to the guest's phone", "sms");
        break;
      case "deposit-prompt":
        this.set({ deposit: { checkoutId: m.checkoutId, at: Date.now(), amount: m.amount, currency: m.currency, lodge: m.lodge, app: m.app, ref: m.ref, state: "asked" } });
        this.log(`${m.app} prompt sent: ${m.currency} ${Number(m.amount).toLocaleString()}`, "pay");
        break;
      case "payment": {
        const was = this.state.deposit?.state;
        this.set((s) => ({ deposit: s.deposit ? { ...s.deposit, state: m.status === "paid" ? "paid" : s.deposit.state === "declined" || s.deposit.state === "expired" ? s.deposit.state : "failed" } : null }));
        // The network's own receipt, for a push the phone approved (a Pay Bill receipt is sent by paybill()).
        if (m.status === "paid" && was === "paying" && this.state.deposit && !this.state.watching) this.networkReceipt(this.state.deposit);
        this.log(m.status === "paid" ? "Deposit paid" : "Deposit not paid", "pay");
        break;
      }
      case "guest-link":
        this.set({ guestOffered: true });
        this.log("Screen sent to the guest's phone", "system");
        break;
      case "notice":
        this.set({ notice: m.text });
        break;
      case "copilot":
        this.set((s) => ({ copilotSaid: [...s.copilotSaid.slice(-5), { id: seq++, text: m.text }] }));
        this.log(`Co-pilot: ${m.text}`, "system");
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

  /** The SMS the network itself sends after a payment, in its own shape, with the wallet's new balance. */
  private networkReceipt(d: DepositPrompt) {
    const net = this.state.sim.net;
    const balance = this.balanceFor(d.amount) - d.amount;
    this.setSim({ balance });
    const code = (this.receipt || Math.random().toString(36).slice(2, 12)).toUpperCase().slice(0, 10);
    this.receive(net.sender, net.receipt({ amount: d.amount, currency: d.currency, merchant: d.lodge, ref: d.ref, code, balance, at: new Date() }), 1200);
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
    this.sharedMic?.stop();
    this.sharedMic = null;
    for (const side of ["staff", "guest"] as const) {
      const l = this.lines[side];
      if (!l) continue;
      l.mic?.stop();
      try {
        l.ws.send(JSON.stringify({ type: "hangup" }));
        l.ws.close();
      } catch {}
    }
    this.lines = {};
    if (this.state.incoming) this.set({ incoming: null });
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    setTimeout(() => {
      if (this.speaker === this.tapeSpeaker) return; // a recording still needs its soundtrack
      this.speaker?.close();
      this.speaker = null;
    }, 400);
  }

  /** Back to the emulator after watching another call. */
  stopWatching() {
    if (!this.state.watching) return;
    this.reset();
    this.set({ phase: "idle", watching: "" });
  }

  private reset() {
    this.es?.close();
    this.es = null;
    this.set({
      watching: "",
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
      copilotCall: false,
      aiOn: false,
      sttWhere: "server",
      copilotSaid: [],
      talkingAs: "staff",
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
      copilot: "Co-pilot acted",
      transfer_to_owner: "Asked the owner to call back",
      end_call: "Wrapped up the call",
    } as Record<string, string>
  )[name] ?? name;
}

export const call = new CallStore();
export const useCall = () => useSyncExternalStore(call.subscribe, call.get);
