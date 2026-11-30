// Business flows shared by every channel: what happens when a booking is confirmed, changed, cancelled or paid,
// and what the owner hears about after a call.
import { bookingByCheckoutId, confirmBooking, getBooking, setPayment } from "./booking";
import type { Booking, Property } from "./db";
import { properties, roomTypes, calls } from "./repo";
import { sendSms } from "./channels/sms";
import { sendGuestText } from "./channels/guest";
import { prefersWhatsapp, whatsappButtonsReady, whatsappCallLink, type ReplyButton } from "./channels/whatsapp";
import { stkPush, type StkCallback } from "./payments/mpesa";
import {
  collectionStatus,
  collectorFor,
  connectedMoney,
  kindOfCheckout,
  MONEY_NAME,
  mobileMoneyPolling,
  requestCollection,
  type CollectState,
  type MoneyKind,
} from "./payments/mobilemoney";
import { db } from "./db";
import { log, money, prettyDate } from "./lib/util";
import { phrase, hasPack } from "./lang/phrases";
import { langSettings, lodgeMarket } from "./lang/settings";

/** Language for a guest's booking texts: the language they booked in, else the lodge's first language. */
export function smsLanguage(b: Pick<Booking, "language"> | null, p: Property): string {
  if (b?.language && hasPack(b.language)) return b.language;
  return langSettings(p).primary;
}

export type DepositMethod = "mpesa" | MoneyKind | "manual" | "none";

/**
 * How the deposit is collected:
 *  - "mpesa": Kenyan lodge, Kenyan number: an M-Pesa prompt (Daraja).
 *  - "mtn_momo" / "airtel_money": the lodge connected that account under Connections and the guest's number is on
 *    that network: a payment request on the guest's phone.
 *  - "manual": anything else; the guest is texted and the owner collects it.
 */
export function depositMethod(b: Pick<Booking, "deposit" | "guest_phone">, p: Property): DepositMethod {
  if (b.deposit <= 0) return "none";
  return payMethodFor(p, b.guest_phone);
}

/** How a deposit can be collected from this phone number (the guest's own, or another they pay from). */
export function payMethodFor(p: Property, phone: string): "mpesa" | MoneyKind | "manual" {
  if (lodgeMarket(p).autoDeposit === "mpesa" && phone.startsWith("+254")) return "mpesa";
  return collectorFor(p, phone) ?? "manual";
}

/**
 * Reply buttons for the deposit, on WhatsApp only (the guest called on WhatsApp, and the lodge set up the
 * webhook): resend the request or pay from another number; or, when the guest's own number can't be charged,
 * one button per connected mobile-money account.
 */
export async function depositButtons(b: Booking, p: Property, lang: string): Promise<ReplyButton[]> {
  if (b.deposit <= 0 || b.payment_status === "paid" || b.payment_status === "demo_paid") return [];
  if (!prefersWhatsapp(p.id, b.guest_phone) || !whatsappButtonsReady(p.id)) return [];
  const method = depositMethod(b, p);
  if (isAutoDeposit(method))
    return [
      { id: `dep:resend:${b.id}`, title: phrase(lang, "wa.btn_resend") },
      { id: `dep:other:${b.id}`, title: phrase(lang, "wa.btn_other") },
    ];
  return connectedMoney(p).map((k) => ({ id: `dep:net:${k}:${b.id}`, title: MONEY_NAME[k] }));
}

export const isAutoDeposit = (m: DepositMethod): m is "mpesa" | MoneyKind => m !== "manual" && m !== "none";

/** The name guests know the payment app by. */
export function depositAppName(m: DepositMethod, p: Property): string {
  if (m === "mpesa") return "M-Pesa";
  if (m === "mtn_momo" || m === "airtel_money") return MONEY_NAME[m];
  return lodgeMarket(p).mobileMoney;
}

export function describeBooking(b: Booking, p: Property): string {
  const room = roomTypes.byId(b.room_type_id)?.name ?? "room";
  const rooms = b.units > 1 ? `${b.units} ${room}s` : `the ${room}`;
  return (
    `${rooms} for ${b.guests} guest${b.guests > 1 ? "s" : ""}, ${prettyDate(b.check_in)} to ${prettyDate(b.check_out)}, ` +
    `${b.nights} night${b.nights > 1 ? "s" : ""}, total ${money(b.total, p.currency)}, deposit ${money(b.deposit, p.currency)}, under the name ${b.guest_name}.`
  );
}

/** Guest confirmed: lock the booking, request the deposit, and text guest + owner. */
export async function finalizeBooking(bookingId: number): Promise<Booking> {
  const b = confirmBooking(bookingId);
  const p = properties.byId(b.property_id)!;
  const room = roomTypes.byId(b.room_type_id)?.name ?? "Room";
  const method = depositMethod(b, p);
  const auto = isAutoDeposit(method);
  if (auto && b.payment_status === "none") await requestDeposit(b);
  const lang = smsLanguage(b, p);
  const v = { ...vars(b, p, room), money_app: depositAppName(method, p) };
  const fresh = getBooking(b.id)!;
  const buttons = await depositButtons(fresh, p, lang);
  // phrase() trims, so the parts are joined with spaces here.
  const text = (deposit: string, extra = "") =>
    [phrase(lang, "sms.confirmed", v), deposit, phrase(lang, "sms.checkin", v), extra].filter(Boolean).join(" ");
  const depositLine = auto ? phrase(lang, "sms.deposit_auto", v) : method === "manual" ? phrase(lang, "sms.deposit_manual", v) : "";
  // Guests reading this by SMS learn they can call the lodge on WhatsApp for free (only once it's connected).
  const link = whatsappCallLink(p.id, { scheme: false });
  const smsBody = text(depositLine, link ? phrase(lang, "sms.whatsapp_call", { ...v, wa_link: link }) : "");
  await sendGuestText(
    b.guest_phone,
    // On WhatsApp with network buttons, the buttons are the way to pay.
    buttons.length && !auto ? text(phrase(lang, "wa.pay_with", v)) : text(depositLine),
    p.id,
    "guest-confirmation",
    { buttons, smsBody },
  );
  if (p.owner_phone)
    await sendSms(
      p.owner_phone,
      `Simu Desk: NEW BOOKING ${b.ref} - ${b.guest_name} (${b.guest_phone}), ${room} x${b.units}, ${prettyDate(b.check_in)}-${prettyDate(b.check_out)}, ` +
        `${b.guests} pax, ${money(b.total, p.currency)}. ${auto ? `Deposit requested by ${depositAppName(method, p)}.` : method === "manual" ? `Please send ${money(b.deposit, p.currency)} deposit details (${lodgeMarket(p).mobileMoney}).` : ""}${lang !== "en" ? ` Guest language: ${lang}.` : ""}`.trim(),
      p.id,
      "owner-alert",
    );
  return getBooking(b.id)!;
}

function vars(b: Booking, p: Property, room = roomTypes.byId(b.room_type_id)?.name ?? "Room"): Record<string, string | number> {
  return {
    lodge: p.name,
    ref: b.ref,
    room,
    in: prettyDate(b.check_in),
    out: prettyDate(b.check_out),
    n: b.nights,
    guests: b.guests,
    total: money(b.total, p.currency),
    deposit: money(b.deposit, p.currency),
    balance: money(b.total - b.deposit, p.currency),
    checkin: p.checkin_time,
    directions: p.directions.slice(0, 120),
    money_app: lodgeMarket(p).mobileMoney,
  };
}

/** Ask for the deposit, from the guest's own number or from `payer` (another number they chose on WhatsApp). */
export async function requestDeposit(b: Booking, payer = b.guest_phone): Promise<void> {
  const p = properties.byId(b.property_id)!;
  const method = payMethodFor(p, payer);
  if (method === "mtn_momo" || method === "airtel_money") return requestMobileMoney(b, p, method, payer);
  if (method !== "mpesa") return;
  const res = await stkPush({ phone: payer, amount: b.deposit, reference: b.ref, description: "Lodge deposit" });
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

async function requestMobileMoney(b: Booking, p: Property, kind: MoneyKind, payer: string): Promise<void> {
  const res = await requestCollection(kind, p, {
    phone: payer,
    amount: b.deposit,
    reference: b.ref,
    note: `${p.name} deposit ${b.ref}`.slice(0, 60),
  });
  if (!res.ok) {
    log.warn(`${MONEY_NAME[kind]} request failed for ${b.ref}: ${res.message}`);
    setPayment(b.id, "failed");
    if (p.owner_phone)
      await sendSms(p.owner_phone, `Simu Desk: ${MONEY_NAME[kind]} could not send the deposit request for ${b.ref} (${res.message.slice(0, 80)}). Please collect it yourself.`, p.id, "owner-alert");
    return;
  }
  setPayment(b.id, "pending", { checkoutId: res.checkoutId });
  watchDeposit(res.checkoutId, res.demo ? 6_000 : undefined);
  log.info(`Deposit of ${money(b.deposit, p.currency)} requested by ${MONEY_NAME[kind]} for ${b.ref}`);
}

// ── Mobile-money status: polled, and re-checked whenever the operator calls back ──

const watching = new Map<string, { started: number; timer: ReturnType<typeof setTimeout> | null }>();

/** Poll a pending MTN MoMo / Airtel Money request until it settles or times out. */
export function watchDeposit(checkoutId: string, firstDelay = mobileMoneyPolling.intervalMs, started = Date.now()) {
  const prev = watching.get(checkoutId);
  if (prev?.timer) clearTimeout(prev.timer);
  const w = { started: prev?.started ?? started, timer: null as ReturnType<typeof setTimeout> | null };
  watching.set(checkoutId, w);
  const tick = async () => {
    w.timer = null;
    const state = await checkDeposit(checkoutId).catch((e) => (log.warn(`deposit check ${checkoutId}: ${e}`), "pending" as const));
    if (state !== "pending") return void watching.delete(checkoutId);
    if (Date.now() - w.started >= mobileMoneyPolling.maxMs) {
      watching.delete(checkoutId);
      await giveUpDeposit(checkoutId);
      return;
    }
    w.timer = setTimeout(tick, mobileMoneyPolling.intervalMs);
    (w.timer as any).unref?.();
  };
  w.timer = setTimeout(tick, firstDelay);
  (w.timer as any).unref?.();
}

/** Ask the operator how a request went, and act on it. Callbacks only ever trigger this; they are never trusted. */
export async function checkDeposit(checkoutId: string): Promise<CollectState | "unknown"> {
  const kind = kindOfCheckout(checkoutId);
  const b = bookingByCheckoutId(checkoutId);
  if (!kind || !b) return "unknown";
  // A late success can still arrive after Simu Desk gave up waiting, so failed bookings are re-checked too.
  if (b.payment_status !== "pending" && b.payment_status !== "failed") return b.payment_status === "none" ? "unknown" : "paid";
  const p = properties.byId(b.property_id)!;
  const st = await collectionStatus(p, checkoutId);
  if (st.state === "pending") return "pending";
  if (st.state === "failed" && b.payment_status === "failed") return "failed";
  await handlePaymentResult(
    { checkoutRequestId: checkoutId, success: st.state === "paid", resultDesc: st.message, receipt: st.receipt, via: MONEY_NAME[kind] },
    checkoutId.includes(":demo-"),
  );
  return st.state;
}

async function giveUpDeposit(checkoutId: string) {
  const b = bookingByCheckoutId(checkoutId);
  const kind = kindOfCheckout(checkoutId);
  if (!b || !kind || b.payment_status !== "pending") return;
  await handlePaymentResult({ checkoutRequestId: checkoutId, success: false, resultDesc: "no answer to the payment request", via: MONEY_NAME[kind] });
}

/** After a restart: keep watching mobile-money requests from the last hour. */
export function resumeDepositWatch(): number {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const rows = db
    .query<{ mpesa_checkout_id: string; updated_at: string }, [string]>(
      `SELECT mpesa_checkout_id, updated_at FROM bookings WHERE payment_status = 'pending' AND updated_at >= ?
       AND (mpesa_checkout_id LIKE 'momo:%' OR mpesa_checkout_id LIKE 'airtel:%')`,
    )
    .all(since);
  for (const r of rows) watchDeposit(r.mpesa_checkout_id, 1_000, Date.parse(r.updated_at) || Date.now());
  return rows.length;
}

export async function handlePaymentResult(cb: StkCallback, demo = false): Promise<Booking | null> {
  const b = bookingByCheckoutId(cb.checkoutRequestId);
  if (!b) return null;
  const p = properties.byId(b.property_id)!;
  const via = cb.via ?? "M-Pesa";
  // Operators repeat callbacks: act once per outcome. A success may still follow a failure (paid late).
  if (b.payment_status === "paid" || b.payment_status === "demo_paid") return b;
  if (!cb.success) {
    if (b.payment_status === "failed") return b;
    setPayment(b.id, "failed");
    const lang = smsLanguage(b, p);
    await sendGuestText(b.guest_phone, phrase(lang, "sms.deposit_failed", { ...vars(b, p), money_app: via, reason: cb.resultDesc }), p.id, "payment", {
      buttons: await depositButtons(getBooking(b.id)!, p, lang),
    });
    return getBooking(b.id);
  }
  setPayment(b.id, demo ? "demo_paid" : "paid", { receipt: cb.receipt });
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.deposit_received", { ...vars(b, p), receipt: cb.receipt ? ` (${via} ${cb.receipt})` : "" }), p.id, "payment");
  if (p.owner_phone)
    await sendSms(p.owner_phone, `Simu Desk: deposit ${money(b.deposit, p.currency)} PAID for ${b.ref} (${b.guest_name})${via !== "M-Pesa" ? ` by ${via}` : ""}.`, p.id, "owner-alert");
  return getBooking(b.id);
}

export async function notifyChange(after: Booking, before: Booking) {
  const p = properties.byId(after.property_id)!;
  const room = roomTypes.byId(after.room_type_id)?.name ?? "Room";
  await sendGuestText(after.guest_phone, phrase(smsLanguage(after, p), "sms.changed", vars(after, p, room)), p.id, "guest-change");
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
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.cancelled", vars(b, p)), p.id, "guest-cancel");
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
    const label = call.origin === "callback" ? "ring-back to" : "call from";
    await sendSms(p.owner_phone, `Simu Desk ${label} ${call.caller || "unknown number"}: ${summary}`.slice(0, 320), p.id, "owner-summary");
  }
}
