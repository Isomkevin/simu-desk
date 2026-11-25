// Business flows shared by every channel: what happens when a booking is confirmed, changed, cancelled or paid,
// and what the owner hears about after a call.
import { bookingByCheckoutId, confirmBooking, getBooking, setPayment } from "./booking";
import type { Booking, Property } from "./db";
import { properties, roomTypes, calls } from "./repo";
import { sendSms } from "./channels/sms";
import { stkPush, type StkCallback } from "./payments/mpesa";
import { log, money, prettyDate } from "./lib/util";

export function describeBooking(b: Booking, p: Property): string {
  const room = roomTypes.byId(b.room_type_id)?.name ?? "room";
  const rooms = b.units > 1 ? `${b.units} ${room}s` : `the ${room}`;
  return (
    `${rooms} for ${b.guests} guest${b.guests > 1 ? "s" : ""}, ${prettyDate(b.check_in)} to ${prettyDate(b.check_out)}, ` +
    `${b.nights} night${b.nights > 1 ? "s" : ""}, total ${money(b.total, p.currency)}, deposit ${money(b.deposit, p.currency)}, under the name ${b.guest_name}.`
  );
}

/** Guest confirmed: lock the booking, request the M-Pesa deposit, and text guest + owner. */
export async function finalizeBooking(bookingId: number): Promise<Booking> {
  const b = confirmBooking(bookingId);
  const p = properties.byId(b.property_id)!;
  const room = roomTypes.byId(b.room_type_id)?.name ?? "Room";
  if (b.deposit > 0 && b.payment_status === "none") await requestDeposit(b);
  await sendSms(
    b.guest_phone,
    `${p.name}: booking ${b.ref} confirmed. ${room}, ${prettyDate(b.check_in)}-${prettyDate(b.check_out)} (${b.nights}n), ${b.guests} guest(s). ` +
      `Total ${money(b.total, p.currency)}. Deposit ${money(b.deposit, p.currency)} via the M-Pesa prompt. Check-in from ${p.checkin_time}. ` +
      `Directions: ${p.directions.slice(0, 120)}`,
    p.id,
    "guest-confirmation",
  );
  if (p.owner_phone)
    await sendSms(
      p.owner_phone,
      `Simu Desk: NEW BOOKING ${b.ref} - ${b.guest_name} (${b.guest_phone}), ${room} x${b.units}, ${prettyDate(b.check_in)}-${prettyDate(b.check_out)}, ` +
        `${b.guests} pax, ${money(b.total, p.currency)}. Deposit requested.`,
      p.id,
      "owner-alert",
    );
  return getBooking(b.id)!;
}

export async function requestDeposit(b: Booking): Promise<void> {
  const p = properties.byId(b.property_id)!;
  const res = await stkPush({ phone: b.guest_phone, amount: b.deposit, reference: b.ref, description: "Lodge deposit" });
  if (!res.ok) {
    log.warn(`STK push failed for ${b.ref}: ${res.message}`);
    setPayment(b.id, "failed");
    return;
  }
  setPayment(b.id, "pending", { checkoutId: res.checkoutRequestId });
  if (res.demo) {
    // Demo mode: behave like a guest who approves the prompt ~6 seconds later.
    setTimeout(() => {
      handlePaymentResult({ checkoutRequestId: res.checkoutRequestId, success: true, resultDesc: "Demo payment", receipt: "DEMO" + b.ref.slice(3) }, true).catch(
        (e) => log.error("demo payment", e),
      );
    }, 6_000);
  }
  log.info(`Deposit of ${money(b.deposit, p.currency)} requested for ${b.ref}`);
}

export async function handlePaymentResult(cb: StkCallback, demo = false): Promise<Booking | null> {
  const b = bookingByCheckoutId(cb.checkoutRequestId);
  if (!b) return null;
  const p = properties.byId(b.property_id)!;
  if (!cb.success) {
    setPayment(b.id, "failed");
    await sendSms(
      b.guest_phone,
      `${p.name}: we did not receive the deposit for ${b.ref} (${cb.resultDesc}). Call us back and we will resend the M-Pesa request.`,
      p.id,
      "payment",
    );
    return getBooking(b.id);
  }
  setPayment(b.id, demo ? "demo_paid" : "paid", { receipt: cb.receipt });
  await sendSms(
    b.guest_phone,
    `${p.name}: deposit received for ${b.ref}${cb.receipt ? ` (M-Pesa ${cb.receipt})` : ""}. Balance ${money(b.total - b.deposit, p.currency)} on arrival. Karibu!`,
    p.id,
    "payment",
  );
  if (p.owner_phone)
    await sendSms(p.owner_phone, `Simu Desk: deposit ${money(b.deposit, p.currency)} PAID for ${b.ref} (${b.guest_name}).`, p.id, "owner-alert");
  return getBooking(b.id);
}

export async function notifyChange(after: Booking, before: Booking) {
  const p = properties.byId(after.property_id)!;
  const room = roomTypes.byId(after.room_type_id)?.name ?? "Room";
  await sendSms(
    after.guest_phone,
    `${p.name}: booking ${after.ref} updated to ${room}, ${prettyDate(after.check_in)}-${prettyDate(after.check_out)}, total ${money(after.total, p.currency)}.`,
    p.id,
    "guest-change",
  );
  if (p.owner_phone)
    await sendSms(
      p.owner_phone,
      `Simu Desk: ${after.ref} (${after.guest_name}) CHANGED ${prettyDate(before.check_in)}-${prettyDate(before.check_out)} -> ${prettyDate(after.check_in)}-${prettyDate(after.check_out)}, ${room}.`,
      p.id,
      "owner-alert",
    );
}

export async function notifyCancel(b: Booking) {
  const p = properties.byId(b.property_id)!;
  await sendSms(b.guest_phone, `${p.name}: booking ${b.ref} has been cancelled. We hope to host you another time.`, p.id, "guest-cancel");
  if (p.owner_phone)
    await sendSms(p.owner_phone, `Simu Desk: ${b.ref} (${b.guest_name}, ${prettyDate(b.check_in)}) CANCELLED by guest.`, p.id, "owner-alert");
}

const summarized = new Set<string>();

/** After every call: summarise and text the owner (once per call; skips calls where the guest never spoke). */
export async function sendOwnerCallSummary(sessionId: string, summarize: (id: string) => Promise<string>) {
  if (summarized.has(sessionId)) return;
  summarized.add(sessionId);
  const call = calls.bySession(sessionId);
  if (!call) return;
  const p = properties.byId(call.property_id);
  const summary = await summarize(sessionId);
  calls.setSummary(sessionId, summary);
  const spoke = calls.transcript(call).some((l) => l.role === "guest");
  if (p?.owner_phone && spoke) {
    const label = call.origin === "callback" ? "ring-back to" : p.forwarding_enabled ? "answered your missed call from" : "call from";
    await sendSms(p.owner_phone, `Simu Desk ${label} ${call.caller || "unknown number"}: ${summary}`.slice(0, 320), p.id, "owner-summary");
  }
}
