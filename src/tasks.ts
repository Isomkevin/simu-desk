// The owner's to-do list: guests to call back, and booking requests waiting for the owner's OK (src/rules.ts).
// The receptionist adds to it from any channel (phone, WhatsApp, web, guest screens); the dashboard closes items.
import { BookingError, cancelBooking, changeBooking, getBooking, type ChangeInput } from "./booking";
import { config } from "./config";
import { db, nowIso, type Booking, type Property } from "./db";
import { finalizeBooking, notifyCancel, notifyChange, smsLanguage } from "./flows";
import { sendGuestText } from "./channels/guest";
import { notifyOwner } from "./notify/owner";
import { phrase } from "./lang/phrases";
import { properties, roomTypes } from "./repo";
import { approvals, fresh } from "./rules";
import { inTest } from "./lib/testscope";
import { log, money, normalizePhone, prettyDate } from "./lib/util";

export type TaskKind = "callback" | "book" | "change" | "cancel" | "refund";
export type TaskStatus = "open" | "done" | "approved" | "declined";
/** Where the request came from: a channel, the guest's screen, or a test in "Try it out". */
export type TaskSource = "phone" | "realtime" | "whatsapp" | "web" | "screen" | "test" | "staff";

export interface OwnerTask {
  id: number;
  property_id: number;
  kind: TaskKind;
  status: TaskStatus;
  guest_phone: string;
  guest_name: string;
  booking_id: number | null;
  detail: string;
  payload: string;
  source: string;
  session_id: string;
  outcome: string;
  created_at: string;
  closed_at: string | null;
}

export const ownerTasks = {
  open: (propertyId: number) =>
    db.query<OwnerTask, [number]>("SELECT * FROM owner_tasks WHERE property_id = ? AND status = 'open' AND is_test = 0 ORDER BY id").all(propertyId),
  closed: (propertyId: number, limit = 30) =>
    db.query<OwnerTask, [number, number]>("SELECT * FROM owner_tasks WHERE property_id = ? AND status != 'open' AND is_test = 0 ORDER BY closed_at DESC, id DESC LIMIT ?").all(propertyId, limit),
  /** What Simulator test calls left for the owner (shown on the Simulator page, never on To do). */
  tests: (propertyId: number, limit = 20) =>
    db.query<OwnerTask, [number, number]>("SELECT * FROM owner_tasks WHERE property_id = ? AND is_test = 1 ORDER BY id DESC LIMIT ?").all(propertyId, limit),
  byId: (propertyId: number, id: number) =>
    db.query<OwnerTask, [number, number]>("SELECT * FROM owner_tasks WHERE id = ? AND property_id = ?").get(id, propertyId) ?? null,
  openFor: (bookingId: number, kind?: TaskKind) =>
    db
      .query<OwnerTask, { b: number; k: string }>("SELECT * FROM owner_tasks WHERE booking_id = $b AND status = 'open' AND ($k = '' OR kind = $k) ORDER BY id")
      .all({ b: bookingId, k: kind ?? "" }),
  openForSession: (sessionId: string) =>
    sessionId ? db.query<OwnerTask, [string]>("SELECT * FROM owner_tasks WHERE session_id = ? AND status = 'open'").all(sessionId) : [],
  create(t: Pick<OwnerTask, "property_id" | "kind"> & Partial<Omit<OwnerTask, "id" | "status" | "created_at" | "closed_at">>): OwnerTask {
    const row = db
      .query<{ id: number }, any>(
        `INSERT INTO owner_tasks (property_id, kind, guest_phone, guest_name, booking_id, detail, payload, source, session_id, created_at, is_test)
         VALUES ($p, $kind, $phone, $name, $booking, $detail, $payload, $source, $session, $now, $test) RETURNING id`,
      )
      .get({
        p: t.property_id,
        kind: t.kind,
        phone: t.guest_phone ?? "",
        name: t.guest_name ?? "",
        booking: t.booking_id ?? null,
        detail: t.detail ?? "",
        payload: t.payload ?? "{}",
        source: t.source ?? "",
        session: t.session_id ?? "",
        now: nowIso(),
        test: inTest() ? 1 : 0,
      })!;
    return ownerTasks.byId(t.property_id, row.id)!;
  },
  close(id: number, status: Exclude<TaskStatus, "open">, outcome = "") {
    db.query("UPDATE owner_tasks SET status = ?, outcome = ?, closed_at = ? WHERE id = ? AND status = 'open'").run(status, outcome, nowIso(), id);
  },
  addDetail(id: number, more: string) {
    db.query("UPDATE owner_tasks SET detail = TRIM(detail || ' · ' || ?) WHERE id = ?").run(more, id);
  },
};

const dashboardLink = (p: Property) => `${config.publicBaseUrl}/dashboard/requests?p=${encodeURIComponent(p.slug)}`;
const testNote = (source: string) => (source === "test" && !inTest() ? " (test in Try it out)" : "");

// ── Call-backs ──

export interface CallbackAsk {
  phone: string;
  name?: string;
  reason: string;
  source: TaskSource;
  sessionId?: string;
  bookingId?: number | null;
  /** The owner already gets told another way (WhatsApp sends its own translated alert, or the call is being put through). */
  quiet?: boolean;
}

/**
 * A guest needs the owner: put them on the to-do list and tell the owner. Several asks from the same number within
 * half an hour are one to-do (a guest who asks twice on a call shouldn't produce two texts).
 */
export async function requestCallback(p: Property, ask: CallbackAsk): Promise<OwnerTask> {
  const phone = normalizePhone(ask.phone) || ask.phone;
  const reason = ask.reason.trim().slice(0, 300) || "asked for the owner";
  const since = new Date(Date.now() - 30 * 60_000).toISOString();
  const same = db
    .query<OwnerTask, [number, string, string, number]>(
      "SELECT * FROM owner_tasks WHERE property_id = ? AND kind = 'callback' AND status = 'open' AND guest_phone = ? AND created_at >= ? AND is_test = ? ORDER BY id DESC",
    )
    .get(p.id, phone, since, inTest() ? 1 : 0);
  if (same) {
    if (!same.detail.includes(reason)) ownerTasks.addDetail(same.id, reason);
    return ownerTasks.byId(p.id, same.id)!;
  }
  const t = ownerTasks.create({
    property_id: p.id,
    kind: "callback",
    guest_phone: phone,
    guest_name: ask.name ?? "",
    booking_id: ask.bookingId ?? null,
    detail: reason,
    source: ask.source,
    session_id: ask.sessionId ?? "",
  });
  if (!ask.quiet && p.owner_phone)
    await notifyOwner(p, `Simu Desk: please call back ${ask.name ? `${ask.name} ` : ""}${phone || "the guest"} - ${reason}${testNote(ask.source)}. On your to-do list: ${dashboardLink(p)}`, "owner-alert");
  return t;
}

/**
 * After a transfer the phone system put through: the owner answered (to-do done) or didn't (they get a text to call
 * the guest back, and the to-do stays open).
 */
export async function transferEnded(sessionId: string, dialled: string, answeredSeconds: number) {
  for (const t of ownerTasks.openForSession(sessionId).filter((x) => x.kind === "callback")) {
    const p = properties.byId(t.property_id);
    // Only the owner's leg counts (the same report comes for calls bridged to the voice server).
    if (!p || !p.owner_phone || normalizePhone(dialled) !== normalizePhone(p.owner_phone)) continue;
    if (answeredSeconds > 0) {
      ownerTasks.close(t.id, "done", `Put through to you: you talked for ${Math.max(1, Math.round(answeredSeconds / 60))} min.`);
      continue;
    }
    ownerTasks.addDetail(t.id, "put through to you, but not answered");
    if (p.owner_phone)
      await notifyOwner(p, `Simu Desk: you missed a call put through from ${t.guest_phone} - ${t.detail}. Please call them back. ${dashboardLink(p)}`, "owner-alert");
  }
}

// ── Requests waiting for the owner's OK ──

const guestVars = (b: Booking, p: Property) => ({
  lodge: p.name,
  ref: b.ref,
  room: roomTypes.byId(b.room_type_id)?.name ?? "Room",
  in: prettyDate(b.check_in),
  out: prettyDate(b.check_out),
  owner: p.owner_name || p.name,
  number: p.at_number || p.owner_phone || "",
});

const describe = (b: Booking, p: Property) =>
  `${b.ref} - ${b.guest_name} (${b.guest_phone}), ${roomTypes.byId(b.room_type_id)?.name ?? "room"}${b.units > 1 ? ` x${b.units}` : ""}, ${prettyDate(b.check_in)}-${prettyDate(b.check_out)}, ${b.guests} pax, ${money(b.total, p.currency)}`;

/** The guest said yes, but new bookings need the owner's OK: keep the room reserved until the owner decides. */
export async function requestBooking(bookingId: number, source: TaskSource, sessionId = ""): Promise<{ booking: Booking; task: OwnerTask }> {
  const b = getBooking(bookingId);
  if (!b) throw new BookingError("not_found", "That booking no longer exists.");
  if (b.status !== "held") throw new BookingError("hold_lapsed", "The hold on that room has lapsed. Please check availability again.");
  const existing = ownerTasks.openFor(b.id, "book")[0];
  if (existing) return { booking: b, task: existing };
  const p = properties.byId(b.property_id)!;
  // No expiry: the room stays off sale until the owner approves or declines.
  db.query("UPDATE bookings SET hold_expires_at = NULL, notes = TRIM(notes || ' ' || ?), updated_at = ? WHERE id = ?").run("Waiting for the owner's OK.", nowIso(), b.id);
  const task = ownerTasks.create({
    property_id: p.id,
    kind: "book",
    guest_phone: b.guest_phone,
    guest_name: b.guest_name,
    booking_id: b.id,
    detail: describe(b, p),
    source,
    session_id: sessionId,
  });
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.requested", guestVars(b, p)), p.id, "guest-request");
  if (p.owner_phone) await notifyOwner(p, `Simu Desk: BOOKING TO APPROVE ${describe(b, p)}${testNote(source)}. Approve or decline: ${dashboardLink(p)}`, "owner-alert");
  return { booking: getBooking(b.id)!, task };
}

/** A change the owner must OK: checked now (so the guest isn't promised impossible dates), applied on approval. */
export async function requestChange(b: Booking, change: ChangeInput, source: TaskSource, sessionId = ""): Promise<{ task: OwnerTask; preview: Booking }> {
  const p = properties.byId(b.property_id)!;
  const preview = changeBooking(b.id, change, { dryRun: true });
  const room = roomTypes.byId(preview.room_type_id)?.name ?? "room";
  const detail = `${b.ref} - ${b.guest_name} (${b.guest_phone}): ${prettyDate(b.check_in)}-${prettyDate(b.check_out)} -> ${prettyDate(preview.check_in)}-${prettyDate(preview.check_out)}, ${room}, ${preview.guests} pax, new total ${money(preview.total, p.currency)}`;
  const task = ownerTasks.create({
    property_id: p.id,
    kind: "change",
    guest_phone: b.guest_phone,
    guest_name: b.guest_name,
    booking_id: b.id,
    detail,
    payload: JSON.stringify(change),
    source,
    session_id: sessionId,
  });
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.request_noted", guestVars(b, p)), p.id, "guest-request");
  if (p.owner_phone) await notifyOwner(p, `Simu Desk: CHANGE TO APPROVE ${detail}${testNote(source)}. ${dashboardLink(p)}`, "owner-alert");
  return { task, preview };
}

export async function requestCancel(b: Booking, reason: string, source: TaskSource, sessionId = ""): Promise<OwnerTask> {
  const p = properties.byId(b.property_id)!;
  const existing = ownerTasks.openFor(b.id, "cancel")[0];
  if (existing) return existing;
  const detail = `${describe(b, p)}${reason ? `. Reason: ${reason}` : ""}${paid(b) ? `. Deposit ${money(b.deposit, p.currency)} paid` : ""}`;
  const task = ownerTasks.create({ property_id: p.id, kind: "cancel", guest_phone: b.guest_phone, guest_name: b.guest_name, booking_id: b.id, detail, payload: JSON.stringify({ reason }), source, session_id: sessionId });
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.request_noted", guestVars(b, p)), p.id, "guest-request");
  if (p.owner_phone) await notifyOwner(p, `Simu Desk: CANCELLATION TO APPROVE ${detail}${testNote(source)}. ${dashboardLink(p)}`, "owner-alert");
  return task;
}

const paid = (b: Booking) => b.payment_status === "paid" || b.payment_status === "demo_paid";

/** A cancelled booking whose deposit was paid: the owner decides the refund and sends it (Simu Desk can't send money). */
export function refundIfPaid(b: Booking, source: TaskSource, sessionId = ""): OwnerTask | null {
  if (!paid(b) || !b.deposit || ownerTasks.openFor(b.id, "refund").length) return null;
  const p = properties.byId(b.property_id)!;
  const rule = approvals(fresh(p)).refund;
  return ownerTasks.create({
    property_id: p.id,
    kind: "refund",
    guest_phone: b.guest_phone,
    guest_name: b.guest_name,
    booking_id: b.id,
    detail: `${b.ref} - ${b.guest_name} (${b.guest_phone}) cancelled; deposit ${money(b.deposit, p.currency)} paid${b.mpesa_receipt ? ` (${b.mpesa_receipt})` : ""}. ${rule === "policy" ? "The guest was told what your policy gives back." : "The guest was told you decide refunds."}`,
    source,
    session_id: sessionId,
  });
}

/** Cancel now (no approval needed, or approved): text the guest and owner, and add a refund to-do if money was paid. */
export async function cancelNow(b: Booking, reason: string, source: TaskSource, sessionId = ""): Promise<Booking> {
  const cancelled = cancelBooking(b.id, reason);
  await notifyCancel(cancelled);
  refundIfPaid(cancelled, source, sessionId);
  return cancelled;
}

// ── The owner decides ──

export async function approveTask(p: Property, id: number): Promise<{ ok: true; msg: string } | { ok: false; error: string }> {
  const t = ownerTasks.byId(p.id, id);
  if (!t || t.status !== "open") return { ok: false, error: "That request was already dealt with." };
  const b = t.booking_id ? getBooking(t.booking_id) : null;
  try {
    switch (t.kind) {
      case "callback":
        ownerTasks.close(t.id, "done", "Called back.");
        return { ok: true, msg: `Marked ${t.guest_name || t.guest_phone} as called back.` };
      case "refund":
        ownerTasks.close(t.id, "approved", "Refund sent.");
        return { ok: true, msg: "Marked the refund as sent." };
      case "book": {
        if (!b) throw new BookingError("not_found", "That booking no longer exists.");
        const done = await finalizeBooking(b.id);
        ownerTasks.close(t.id, "approved", `Confirmed ${done.ref}.`);
        return { ok: true, msg: `${done.ref} confirmed. ${done.guest_name} has been texted${done.deposit ? " and asked for the deposit" : ""}.` };
      }
      case "change": {
        if (!b) throw new BookingError("not_found", "That booking no longer exists.");
        const changed = changeBooking(b.id, JSON.parse(t.payload || "{}") as ChangeInput);
        await notifyChange(changed, b);
        ownerTasks.close(t.id, "approved", `Moved to ${prettyDate(changed.check_in)}-${prettyDate(changed.check_out)}.`);
        return { ok: true, msg: `${changed.ref} changed. ${changed.guest_name} has been texted.` };
      }
      case "cancel": {
        if (!b) throw new BookingError("not_found", "That booking no longer exists.");
        const reason = (JSON.parse(t.payload || "{}") as { reason?: string }).reason ?? "";
        const cancelled = await cancelNow(b, reason || "approved by owner", (t.source || "phone") as TaskSource, t.session_id);
        ownerTasks.close(t.id, "approved", `Cancelled ${cancelled.ref}.`);
        const refund = ownerTasks.openFor(cancelled.id, "refund").length;
        return { ok: true, msg: `${cancelled.ref} cancelled and ${cancelled.guest_name} texted.${refund ? " Their deposit is on your list to refund." : ""}` };
      }
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    log.warn(`approve task ${id}: ${msg}`);
    return { ok: false, error: `Couldn't do it: ${msg}` };
  }
}

export async function declineTask(p: Property, id: number): Promise<{ ok: true; msg: string } | { ok: false; error: string }> {
  const t = ownerTasks.byId(p.id, id);
  if (!t || t.status !== "open") return { ok: false, error: "That request was already dealt with." };
  const b = t.booking_id ? getBooking(t.booking_id) : null;
  if (t.kind === "callback") return { ok: false, error: "Call-backs are marked done, not declined." };
  if (t.kind === "refund") {
    ownerTasks.close(t.id, "declined", "No refund.");
    return { ok: true, msg: "Marked: no refund." };
  }
  if (t.kind === "book" && b && b.status === "held") cancelBooking(b.id, "declined by owner");
  if (b) await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.request_declined", guestVars(b, p)), p.id, "guest-request");
  ownerTasks.close(t.id, "declined", "Declined.");
  return { ok: true, msg: `Declined.${b ? ` ${b.guest_name} has been texted to call you.` : ""}` };
}

/** The owner acted on the booking directly (Bookings page): requests about it are settled by that. */
export function settleForBooking(bookingId: number, op: "confirm" | "cancel" | "change") {
  for (const t of ownerTasks.openFor(bookingId)) {
    if (op === "confirm" && t.kind === "book") ownerTasks.close(t.id, "approved", "Confirmed from the booking page.");
    if (op === "cancel" && (t.kind === "book" || t.kind === "cancel" || t.kind === "change")) ownerTasks.close(t.id, t.kind === "cancel" ? "approved" : "declined", "Cancelled from the booking page.");
    if (op === "change" && t.kind === "change") ownerTasks.close(t.id, "approved", "Changed from the booking page.");
  }
}

export const TASK_TITLES: Record<TaskKind, string> = {
  callback: "Call back",
  book: "New booking to approve",
  change: "Change to approve",
  cancel: "Cancellation to approve",
  refund: "Refund to decide",
};
