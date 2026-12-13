// Missed calls: forwarding codes for the owner's own phone, and automatic ring-backs to guests whose call
// was missed (hung up before speaking, dropped, or never connected to the agent).
import { budgetState, limitsFor, ringBackAllowed, server } from "./governance";
import { config } from "./config";
import { db, nowIso, type Booking, type CallbackRecord, type Property } from "./db";
import { calls, properties } from "./repo";
import { langSettings, orderedLanguages } from "./lang/settings";
import { languageName } from "./lang/languages";
import { phrase } from "./lang/phrases";
import { sendSms } from "./channels/sms";
import { notifyOwner } from "./notify/owner";
import { log, normalizePhone } from "./lib/util";

// ── Call-forwarding codes (GSM standard; work on Safaricom, Airtel and Telkom) ──
export function forwardingCodes(p: Property) {
  const n = normalizePhone(p.at_number);
  const secs = Math.max(5, Math.min(30, Math.round((p.ring_seconds || 20) / 5) * 5));
  return {
    number: n,
    seconds: secs,
    noAnswer: `**61*${n}*11*${secs}#`,
    busy: `**67*${n}#`,
    unreachable: `**62*${n}#`,
    cancelAll: `##002#`,
  };
}

export function forwardingSms(p: Property): string {
  const c = forwardingCodes(p);
  return (
    `Simu Desk: send missed calls on your phone to the AI desk. Dial each code once:\n` +
    `No answer (${c.seconds}s): ${c.noAnswer}\nBusy: ${c.busy}\nPhone off: ${c.unreachable}\nTo stop: ${c.cancelAll}`
  );
}

// ── Callbacks ──
const sqlNow = () => nowIso();
export const callbackRepo = {
  byClientRequestId: (id: string) =>
    db.query<CallbackRecord, [string]>("SELECT * FROM callbacks WHERE client_request_id = ?").get(id) ?? null,
  recent: (propertyId: number, limit = 20) =>
    db.query<CallbackRecord, [number, number]>("SELECT * FROM callbacks WHERE property_id = ? ORDER BY id DESC LIMIT ?").all(propertyId, limit),
  update(id: number, patch: Partial<Pick<CallbackRecord, "status" | "callback_session_id" | "attempts" | "reason">>) {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    const params: Record<string, string | number> = { id, now: sqlNow() };
    for (const k of keys) params[k] = patch[k] as string | number;
    db.query(`UPDATE callbacks SET ${keys.map((k) => `${k} = $${k}`).join(", ")}, updated_at = $now WHERE id = $id`).run(params);
  },
};

const isDialable = (phone: string) => /^\+\d{10,15}$/.test(phone);

/** Called whenever a call ends. Schedules a ring-back if the guest never got to speak to the agent. */
export function handleCallEnded(sessionId: string, info: { durationSeconds?: number; afterHandoff?: boolean } = {}) {
  const call = calls.bySession(sessionId);
  if (!call || call.origin === "callback" || call.provider === "web-console" || call.is_test) return null;
  // A call handed to another platform (Vapi) gets its transcript later, in that platform's report:
  // decide about a ring-back only once the report is in (or we gave up waiting for it).
  if (call.mode.startsWith("handoff") && !info.afterHandoff) return null;
  // Calls the cost guardrails turned away (blocked, over budget, too many calls) never get an automatic ring-back.
  if (["blocked", "message", "forwarded", "limited"].includes(call.mode)) return null;
  if (calls.guestSpoke(call)) return null;
  const reason =
    (call.mode === "realtime-sip" || call.mode.startsWith("handoff")) && !calls.transcript(call).some((l) => l.role === "agent")
      ? "call did not connect to the AI desk"
      : info.durationSeconds !== undefined && info.durationSeconds < 8
        ? "guest hung up before speaking"
        : "call ended before the guest spoke";
  return scheduleCallback(call.property_id, call.caller, reason, sessionId);
}

export function scheduleCallback(propertyId: number, guestPhone: string, reason: string, sourceSessionId = ""): CallbackRecord | null {
  const p = properties.byId(propertyId);
  const phone = normalizePhone(guestPhone);
  if (!p || !p.auto_callback || !isDialable(phone)) return null;
  if (phone === normalizePhone(p.owner_phone) || phone === normalizePhone(p.at_number)) return null;
  // Each ring-back is an outbound call we pay for: one per number per day, none once the AI budget is used up.
  const allowed = ringBackAllowed(p, phone);
  if (!allowed.ok) {
    log.info(`↩️  not ringing back ${phone}: ${allowed.reason}`);
    return null;
  }
  // One ring-back per guest per window, so nobody gets spammed.
  const since = new Date(Date.now() - config.callbacks.windowMinutes * 60_000).toISOString();
  const recent = db
    .query<{ n: number }, [number, string, string]>(
      "SELECT COUNT(*) AS n FROM callbacks WHERE property_id = ? AND guest_phone = ? AND created_at >= ?",
    )
    .get(propertyId, phone, since);
  if (recent && recent.n > 0) return null;
  const clientRequestId = `cb-${crypto.randomUUID()}`;
  const due = new Date(Date.now() + config.callbacks.delaySeconds * 1000).toISOString();
  db.query(
    `INSERT INTO callbacks (property_id, guest_phone, reason, status, client_request_id, source_session_id, scheduled_for, created_at, updated_at)
     VALUES (?, ?, ?, 'scheduled', ?, ?, ?, ?, ?)`,
  ).run(propertyId, phone, reason, clientRequestId, sourceSessionId, due, sqlNow(), sqlNow());
  log.info(`↩️  missed call from ${phone} (${reason}) — ringing back in ${config.callbacks.delaySeconds}s`);
  return callbackRepo.byClientRequestId(clientRequestId);
}

/** Places due callbacks through the Africa's Talking voice API. Runs every few seconds. */
export async function runDueCallbacks(): Promise<number> {
  const due = db
    .query<CallbackRecord, [string]>("SELECT * FROM callbacks WHERE status = 'scheduled' AND scheduled_for <= ? ORDER BY id LIMIT 5")
    .all(sqlNow());
  for (const cb of due) {
    const p = properties.byId(cb.property_id);
    if (!p) continue;
    // The guest already called back and talked to the desk → nothing to do (automatic ring-backs only;
    // a call the owner asked for still goes ahead).
    const last = calls.lastForGuest(p.id, cb.guest_phone);
    if (cb.kind !== "agent" && last && last.session_id !== cb.source_session_id && last.started_at >= cb.created_at && calls.guestSpoke(last)) {
      callbackRepo.update(cb.id, { status: "cancelled", reason: `${cb.reason}; guest called again` });
      continue;
    }
    callbackRepo.update(cb.id, { status: "dialing", attempts: cb.attempts + 1 });
    const result = await placeCall(p, cb);
    if (!result.ok) {
      log.warn(`callback to ${cb.guest_phone} failed: ${result.message}`);
      callbackRepo.update(cb.id, { status: "failed", reason: `${cb.reason}; ${result.message}`.slice(0, 300) });
      if (cb.kind === "agent") {
        if (p.owner_phone) await notifyOwner(p, `Simu Desk: couldn't place your call to ${cb.guest_phone} (${result.message}). Please call them yourself.`, "owner-alert");
      } else await missedCallSms(p, cb.guest_phone);
    }
  }
  return due.length;
}

async function placeCall(p: Property, cb: CallbackRecord): Promise<{ ok: boolean; message: string }> {
  if (!config.at.apiKey) return { ok: false, message: "AT_API_KEY not set (dry-run)" };
  if (!p.at_number) return { ok: false, message: "lodge has no Simu Desk number" };
  try {
    const res = await fetch(`${config.at.voiceApiBase}/call`, {
      method: "POST",
      headers: { apiKey: config.at.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: config.at.username, from: p.at_number, to: cb.guest_phone, clientRequestId: cb.client_request_id }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: any = await res.json().catch(() => ({}));
    const status = String(body?.entries?.[0]?.status ?? body?.errorMessage ?? `HTTP ${res.status}`);
    return { ok: res.ok && /queued|success/i.test(status), message: status };
  } catch (err) {
    return { ok: false, message: String((err as Error).message ?? err) };
  }
}

async function missedCallSms(p: Property, phone: string) {
  // Nobody spoke yet, so we don't know their language: English when the lodge offers it, else its first language.
  const ls = langSettings(p);
  const lang = ls.enabled.includes("en") ? "en" : ls.primary;
  const names = orderedLanguages(ls).map(languageName).join(lang === "en" ? " and " : ", ");
  await sendSms(phone, `${phrase(lang, "sms.missed", { lodge: p.name, number: p.at_number || p.owner_phone })}${lang === "en" ? ` (${names})` : ""}`, p.id, "missed-call");
}

/** AT reported the outbound callback was answered (first callback on the new session). */
export function markCallbackAnswered(clientRequestId: string, sessionId: string): CallbackRecord | null {
  const cb = callbackRepo.byClientRequestId(clientRequestId);
  if (!cb) return null;
  callbackRepo.update(cb.id, { status: "answered", callback_session_id: sessionId });
  return callbackRepo.byClientRequestId(clientRequestId);
}

/** AT reported the outbound callback ended. If it was never answered, try again (owner's calls) or text the guest. */
export async function markCallbackEnded(clientRequestId: string) {
  const cb = callbackRepo.byClientRequestId(clientRequestId);
  if (!cb || cb.status !== "dialing") return;
  const p = properties.byId(cb.property_id);
  if (cb.kind === "agent") {
    if (cb.attempts < AGENT_ATTEMPTS) {
      const next = withinCallingHours(new Date(Date.now() + AGENT_RETRY_MINUTES * 60_000));
      db.query("UPDATE callbacks SET status = 'scheduled', scheduled_for = ?, updated_at = ? WHERE id = ?").run(next.toISOString(), sqlNow(), cb.id);
      log.info(`↩️  ${cb.guest_phone} didn't answer the receptionist; trying again at ${next.toISOString()}`);
      return;
    }
    callbackRepo.update(cb.id, { status: "no_answer" });
    if (!p) return;
    await sendSms(
      cb.guest_phone,
      `${p.name}: we tried to call you${cb.purpose ? ` about ${AGENT_PURPOSES[cb.purpose as AgentPurpose]?.sms ?? "your enquiry"}` : ""}. Call us back on ${p.at_number || p.owner_phone} any time. Asante!`,
      p.id,
      "missed-call",
    );
    if (p.owner_phone) await notifyOwner(p, `Simu Desk: ${cb.guest_phone} didn't answer the receptionist (${cb.attempts} tries). They were sent an SMS.`, "owner-alert");
    return;
  }
  callbackRepo.update(cb.id, { status: "no_answer" });
  if (p) await missedCallSms(p, cb.guest_phone);
}

// ── Calls the owner asks the receptionist to make ("Let the receptionist call") ──
export type AgentPurpose = "finish_booking" | "answer_question" | "confirm_booking" | "other";
export const AGENT_PURPOSES: Record<AgentPurpose, { label: string; brief: string; sms: string }> = {
  finish_booking: {
    label: "Finish their booking",
    brief: "Help the guest finish the booking they started: confirm dates, guests and room, hold it, and send the M-Pesa deposit request.",
    sms: "your booking",
  },
  answer_question: {
    label: "Answer their question",
    brief: "Follow up on what the guest asked about last time and answer it. Offer to book if they're interested.",
    sms: "your enquiry",
  },
  confirm_booking: {
    label: "Confirm their booking details",
    brief: "Confirm the guest's booking: dates, number of guests, arrival time and whether the deposit is paid. Offer to resend the M-Pesa request if it isn't.",
    sms: "your booking",
  },
  other: { label: "Something else", brief: "Follow the owner's note below.", sms: "your enquiry" },
};
const AGENT_ATTEMPTS = 2;
const AGENT_RETRY_MINUTES = 15;
const AGENT_PER_GUEST_PER_DAY = 3;

/** Calling hours in the lodge's time zone, e.g. CALL_HOURS=8-20 (default). */
function callingHours(): [number, number] {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec((process.env.CALL_HOURS ?? "8-20").trim());
  const a = m ? Number(m[1]) : 8;
  const b = m ? Number(m[2]) : 20;
  return a < b && b <= 24 ? [a, b] : [8, 20];
}
const localHour = (d: Date) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, hour: "2-digit", hour12: false }).format(d)) % 24;
/** The same moment if it's inside calling hours, otherwise the next opening (on the hour). */
export function withinCallingHours(d: Date): Date {
  const [open, close] = callingHours();
  let t = new Date(d);
  for (let i = 0; i < 48 && !(localHour(t) >= open && localHour(t) < close); i++) {
    t = new Date(t.getTime() + 3600_000);
    t.setUTCMinutes(0, 0, 0);
  }
  return t;
}

export interface AgentCallRequest {
  phone: string;
  purpose: AgentPurpose;
  note?: string;
  when: "now" | "30m" | "morning" | "at";
  /** With when "at": local date-time in the lodge's time zone, e.g. "2026-12-01T14:30". */
  at?: string;
  sourceSessionId?: string;
  bookingId?: number | null;
}

/** The owner asks the receptionist to call a guest. Checks the guardrails and schedules the call. */
export function requestAgentCallback(p: Property, r: AgentCallRequest): { ok: true; cb: CallbackRecord; moved: boolean } | { ok: false; error: string } {
  const phone = normalizePhone(r.phone);
  if (!AGENT_PURPOSES[r.purpose]) return { ok: false, error: "Choose what the call is for." };
  if (!isDialable(phone)) return { ok: false, error: "That number can't be called." };
  if (phone === normalizePhone(p.owner_phone) || phone === normalizePhone(p.at_number)) return { ok: false, error: "That's the lodge's own number." };
  if (!config.at.apiKey || !p.at_number) return { ok: false, error: "Simu Desk can't place calls yet: connect Africa's Talking and add your Simu Desk number first." };
  if (!p.ai_enabled) return { ok: false, error: "The receptionist is switched off for this lodge." };
  if (limitsFor(p).blocklist.some((b) => normalizePhone(b) === phone)) return { ok: false, error: "That number is on your blocked list." };
  if (server.killSwitch()) return { ok: false, error: "The AI receptionist is paused right now, so it can't make calls." };
  const b = budgetState(p);
  if ((b.lodgeOver || b.serverOver) && limitsFor(p).overBudget !== "alert") return { ok: false, error: "Your AI allowance is used up, so the receptionist can't make calls. Call the guest yourself." };
  const pending = db
    .query<CallbackRecord, [number, string]>("SELECT * FROM callbacks WHERE property_id = ? AND guest_phone = ? AND status IN ('scheduled', 'dialing') ORDER BY id DESC LIMIT 1")
    .get(p.id, phone);
  if (pending) return { ok: false, error: "The receptionist is already going to call this guest. Cancel that call first to change it." };
  const dayAgo = new Date(Date.now() - 86400e3).toISOString();
  const recent = db.query<{ n: number }, [number, string, string]>("SELECT COUNT(*) AS n FROM callbacks WHERE property_id = ? AND guest_phone = ? AND kind = 'agent' AND created_at >= ?").get(p.id, phone, dayAgo)!.n;
  if (recent >= AGENT_PER_GUEST_PER_DAY) return { ok: false, error: `The receptionist has already called this guest ${recent} times today. Let them rest, or call yourself.` };

  let want = new Date();
  if (r.when === "30m") want = new Date(Date.now() + 30 * 60_000);
  if (r.when === "morning") {
    const [open] = callingHours();
    const tomorrow = new Date(Date.now() + 86400e3);
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(tomorrow);
    // 09:00 local tomorrow (or the opening hour if later)
    const offsetProbe = new Date(`${day}T12:00:00Z`);
    const localNoon = localHour(offsetProbe);
    const offsetH = localNoon - 12;
    want = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), Math.max(9, open) - offsetH, 0, 0));
  }
  if (r.when === "at") {
    const t = localToUtc(r.at ?? "");
    if (!t) return { ok: false, error: "Choose a date and time for the call." };
    if (t.getTime() < Date.now() - 60_000) return { ok: false, error: "That time has already passed." };
    if (t.getTime() > Date.now() + 14 * 86400e3) return { ok: false, error: "Choose a time within the next two weeks." };
    want = t;
  }
  const at = withinCallingHours(want);
  const moved = at.getTime() - want.getTime() > 60_000;
  const clientRequestId = `cb-${crypto.randomUUID()}`;
  const note = (r.note ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  db.query(
    `INSERT INTO callbacks (property_id, guest_phone, reason, status, client_request_id, source_session_id, scheduled_for, created_at, updated_at, kind, purpose, note, booking_id)
     VALUES (?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, 'agent', ?, ?, ?)`,
  ).run(p.id, phone, `owner asked: ${AGENT_PURPOSES[r.purpose].label.toLowerCase()}`, clientRequestId, r.sourceSessionId ?? "", at.toISOString(), sqlNow(), sqlNow(), r.purpose, note, r.bookingId ?? null);
  log.info(`📞 receptionist will call ${phone} at ${at.toISOString()} (${r.purpose})`);
  return { ok: true, cb: callbackRepo.byClientRequestId(clientRequestId)!, moved };
}

export function cancelAgentCallback(propertyId: number, id: number): boolean {
  return db.query("UPDATE callbacks SET status = 'cancelled', updated_at = ? WHERE id = ? AND property_id = ? AND status = 'scheduled'").run(sqlNow(), id, propertyId).changes > 0;
}

export const pendingAgentCallbacks = (propertyId: number) =>
  db.query<CallbackRecord, [number]>("SELECT * FROM callbacks WHERE property_id = ? AND kind = 'agent' AND status IN ('scheduled', 'dialing') ORDER BY scheduled_for").all(propertyId);

export function callContextForCallback(cb: CallbackRecord): string {
  if (cb.kind === "agent") return agentCallContext(cb);
  const when = new Date(cb.created_at).toLocaleTimeString("en-GB", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit" });
  return `This is an OUTBOUND call: you are returning a missed call this guest made to the lodge at ${when} (${cb.reason}). Open by saying you are calling back from the lodge because you missed their call, and ask how you can help.`;
}

export function startCallbackWorker() {
  const t = setInterval(() => runDueCallbacks().catch((e) => log.error("callbacks", e)), 5_000);
  t.unref?.();
  return t;
}

/** What the receptionist is told when it places a call the owner asked for. */
function agentCallContext(cb: CallbackRecord): string {
  const purpose = AGENT_PURPOSES[cb.purpose as AgentPurpose] ?? AGENT_PURPOSES.other;
  const last = cb.source_session_id ? calls.bySession(cb.source_session_id) : null;
  const booking = cb.booking_id ? db.query<Booking, [number]>("SELECT * FROM bookings WHERE id = ?").get(cb.booking_id) : null;
  const parts = [
    "This is an OUTBOUND call: the lodge owner asked you to call this guest.",
    "Open by greeting them, saying you're calling from the lodge, and checking it's a good time. If it isn't, offer to send the details by SMS and end the call politely.",
    `Purpose: ${purpose.brief}`,
  ];
  if (cb.note) parts.push(`The owner's note (follow it, but never promise prices, discounts or terms beyond what it says and the lodge's normal rates): "${cb.note}"`);
  if (last?.summary) parts.push(`Their last call: ${last.summary}`);
  if (booking)
    parts.push(
      `Their booking ${booking.ref}: ${booking.guest_name}, ${booking.guests} guest(s), ${booking.check_in} to ${booking.check_out}, status ${booking.status}, deposit ${booking.payment_status}.`,
    );
  return parts.join(" ");
}

/** "2026-12-01T14:30" in the lodge's time zone → a UTC Date (null if it isn't a date-time). */
export function localToUtc(local: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local.trim());
  if (!m) return null;
  const asUtc = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!);
  // Offset of the lodge's zone at that moment (two passes cover DST edges in zones that have them).
  let t = asUtc;
  for (let i = 0; i < 2; i++) {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
        .formatToParts(new Date(t))
        .map((x) => [x.type, x.value]),
    );
    const shown = Date.UTC(+parts.year!, +parts.month! - 1, +parts.day!, +parts.hour! % 24, +parts.minute!);
    t = asUtc - (shown - t);
  }
  return new Date(t);
}

/** UTC ISO → "2026-12-01T14:30" in the lodge's time zone (for <input type="datetime-local">). */
export function utcToLocalInput(iso: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${String(+parts.hour! % 24).padStart(2, "0")}:${parts.minute}`;
}

export const agentCallById = (propertyId: number, id: number) =>
  db.query<CallbackRecord, [number, number]>("SELECT * FROM callbacks WHERE id = ? AND property_id = ? AND kind = 'agent'").get(id, propertyId) ?? null;

/** Change a call that hasn't started yet: purpose, note, time (or "now"). */
export function updateAgentCallback(
  propertyId: number,
  id: number,
  u: { purpose?: AgentPurpose; note?: string; when?: "now" | "at"; at?: string },
): { ok: true; cb: CallbackRecord; moved: boolean } | { ok: false; error: string } {
  const cb = agentCallById(propertyId, id);
  if (!cb) return { ok: false, error: "That call no longer exists." };
  if (cb.status !== "scheduled") return { ok: false, error: "That call has already started or finished, so it can't be changed." };
  if (u.purpose && !AGENT_PURPOSES[u.purpose]) return { ok: false, error: "Choose what the call is for." };
  let want = new Date(cb.scheduled_for);
  if (u.when === "now") want = new Date();
  if (u.when === "at") {
    const t = localToUtc(u.at ?? "");
    if (!t) return { ok: false, error: "Choose a date and time for the call." };
    if (t.getTime() < Date.now() - 60_000) return { ok: false, error: "That time has already passed." };
    if (t.getTime() > Date.now() + 14 * 86400e3) return { ok: false, error: "Choose a time within the next two weeks." };
    want = t;
  }
  const at = withinCallingHours(want);
  db.query("UPDATE callbacks SET purpose = ?, note = ?, scheduled_for = ?, reason = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'").run(
    u.purpose ?? cb.purpose ?? "other",
    u.note === undefined ? (cb.note ?? "") : u.note.replace(/\s+/g, " ").trim().slice(0, 500),
    at.toISOString(),
    `owner asked: ${AGENT_PURPOSES[(u.purpose ?? cb.purpose) as AgentPurpose]?.label.toLowerCase() ?? "follow-up"}`,
    sqlNow(),
    id,
  );
  return { ok: true, cb: agentCallById(propertyId, id)!, moved: at.getTime() - want.getTime() > 60_000 };
}

/** Remove a finished or cancelled call from the list. Calls in progress or still to come must be cancelled first. */
export function deleteAgentCallback(propertyId: number, id: number): boolean {
  return db.query("DELETE FROM callbacks WHERE id = ? AND property_id = ? AND kind = 'agent' AND status NOT IN ('scheduled', 'dialing')").run(id, propertyId).changes > 0;
}

export const agentCallHistory = (propertyId: number, limit = 100) =>
  db
    .query<CallbackRecord, [number, number]>("SELECT * FROM callbacks WHERE property_id = ? AND kind = 'agent' AND status NOT IN ('scheduled', 'dialing') ORDER BY updated_at DESC, id DESC LIMIT ?")
    .all(propertyId, limit);
