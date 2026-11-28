// Missed calls: forwarding codes for the owner's own phone, and automatic ring-backs to guests whose call
// was missed (hung up before speaking, dropped, or never connected to the agent).
import { ringBackAllowed } from "./governance";
import { config } from "./config";
import { db, nowIso, type CallbackRecord, type Property } from "./db";
import { calls, properties } from "./repo";
import { sendSms } from "./channels/sms";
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
  if (!call || call.origin === "callback" || call.provider === "web-console") return null;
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
    // The guest already called back and talked to the desk → nothing to do.
    const last = calls.lastForGuest(p.id, cb.guest_phone);
    if (last && last.session_id !== cb.source_session_id && last.started_at >= cb.created_at && calls.guestSpoke(last)) {
      callbackRepo.update(cb.id, { status: "cancelled", reason: `${cb.reason}; guest called again` });
      continue;
    }
    callbackRepo.update(cb.id, { status: "dialing", attempts: cb.attempts + 1 });
    const result = await placeCall(p, cb);
    if (!result.ok) {
      log.warn(`callback to ${cb.guest_phone} failed: ${result.message}`);
      callbackRepo.update(cb.id, { status: "failed", reason: `${cb.reason}; ${result.message}`.slice(0, 300) });
      await missedCallSms(p, cb.guest_phone);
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
  await sendSms(
    phone,
    `${p.name}: sorry we missed your call! Call us back on ${p.at_number || p.owner_phone} any time - our desk answers 24/7 in English and Swahili.`,
    p.id,
    "missed-call",
  );
}

/** AT reported the outbound callback was answered (first callback on the new session). */
export function markCallbackAnswered(clientRequestId: string, sessionId: string): CallbackRecord | null {
  const cb = callbackRepo.byClientRequestId(clientRequestId);
  if (!cb) return null;
  callbackRepo.update(cb.id, { status: "answered", callback_session_id: sessionId });
  return callbackRepo.byClientRequestId(clientRequestId);
}

/** AT reported the outbound callback ended. If it was never answered, text the guest instead. */
export async function markCallbackEnded(clientRequestId: string) {
  const cb = callbackRepo.byClientRequestId(clientRequestId);
  if (!cb || cb.status !== "dialing") return;
  callbackRepo.update(cb.id, { status: "no_answer" });
  const p = properties.byId(cb.property_id);
  if (p) await missedCallSms(p, cb.guest_phone);
}

export function callContextForCallback(cb: CallbackRecord): string {
  const when = new Date(cb.created_at).toLocaleTimeString("en-GB", { timeZone: config.timezone, hour: "2-digit", minute: "2-digit" });
  return `This is an OUTBOUND call: you are returning a missed call this guest made to the lodge at ${when} (${cb.reason}). Open by saying you are calling back from the lodge because you missed their call, and ask how you can help.`;
}

export function startCallbackWorker() {
  const t = setInterval(() => runDueCallbacks().catch((e) => log.error("callbacks", e)), 5_000);
  t.unref?.();
  return t;
}
