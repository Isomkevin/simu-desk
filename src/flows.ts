// Business flows shared by every channel: what happens when a booking is confirmed, changed, cancelled or paid,
// and what the owner hears about after a call.
import { asTest, inTest } from "./lib/testscope";
import { directionsForText } from "./rules";
import { bookingByCheckoutId, confirmBooking, getBooking, setPayment } from "./booking";
import { burnBus } from "./burn/bus";
import type { Booking, Property } from "./db";
import { properties, roomTypes, calls } from "./repo";
import { notifyOwner } from "./notify/owner";
import { sendGuestText } from "./channels/guest";
import { prefersWhatsapp, whatsappButtonsReady, whatsappCallLink, type ReplyButton } from "./channels/whatsapp";
import { darajaFor, mpesaAvailable, stkPush, type StkCallback } from "./payments/mpesa";
import {
  collectionStatus,
  collectorFor,
  connectedMoney,
  kindOfCheckout,
  MONEY_NAME,
  mobileMoneyPolling,
  operatorOf,
  requestCollection,
  type CollectState,
  type CollectStatus,
  type MoneyKind,
} from "./payments/mobilemoney";
import { GATEWAY_NAME, gatewayOfCheckout, gatewayStatus, isLinkCheckout, requestViaGateway, type GatewayKind } from "./payments/gateways";
import { db } from "./db";
import { log, money, prettyDate } from "./lib/util";
import { phrase, hasPack } from "./lang/phrases";
import { langSettings, lodgeMarket } from "./lang/settings";

/**
 * Language for a guest's booking texts: the language they booked in, else the lodge's first language. A guest who
 * booked on WhatsApp in a language without fixed texts (German…) gets English, which WhatsApp then translates.
 */
export function smsLanguage(b: Pick<Booking, "language"> | null, p: Property): string {
  if (b?.language && hasPack(b.language)) return b.language;
  if (b?.language && b.language !== "und") return "en";
  return langSettings(p).primary;
}

export type DepositMethod = "mpesa" | MoneyKind | GatewayKind | "manual" | "none";

/**
 * How the deposit is collected. Every automatic method pays one of the lodge's own accounts (src/payments/payee.ts):
 *  - "mpesa": Kenyan lodge with M-Pesa connected (or owning this server), Kenyan number: an M-Pesa prompt (Daraja).
 *  - "mtn_momo" / "airtel_money": the lodge connected that account under Connections and the guest's number is on
 *    that network: a payment request on the guest's phone.
 *  - "irembopay" / "paypack": the lodge connected a payment gateway: a payment request on the guest's phone, or, for
 *    other numbers with IremboPay, a payment link (card, mobile money or bank).
 *  - "manual": anything else; the guest is texted and the owner collects it.
 */
export function depositMethod(b: Pick<Booking, "deposit" | "guest_phone">, p: Property): DepositMethod {
  if (b.deposit <= 0) return "none";
  return payMethodFor(p, b.guest_phone);
}

/** How a deposit can be collected from this phone number (the guest's own, or another they pay from). */
export function payMethodFor(p: Property, phone: string): "mpesa" | MoneyKind | GatewayKind | "manual" {
  if (lodgeMarket(p).autoDeposit === "mpesa" && phone.startsWith("+254") && mpesaAvailable(p)) return "mpesa";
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

export const isAutoDeposit = (m: DepositMethod): m is "mpesa" | MoneyKind | GatewayKind => m !== "manual" && m !== "none";
const isGateway = (m: DepositMethod): m is GatewayKind => m === "irembopay" || m === "paypack";

/** The name guests know the payment app by (a gateway charges the guest's own MTN MoMo or Airtel Money). */
export function depositAppName(m: DepositMethod, p: Property, phone?: string): string {
  if (m === "mpesa") return "M-Pesa";
  if (m === "mtn_momo" || m === "airtel_money") return MONEY_NAME[m];
  if (isGateway(m)) {
    const net = phone ? operatorOf(phone, p.country) : null;
    return net ? MONEY_NAME[net] : lodgeMarket(p).mobileMoney;
  }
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
  const asked = auto && b.payment_status === "none" ? await requestDeposit(b) : {};
  const lang = smsLanguage(b, p);
  const v = { ...vars(b, p, room), money_app: depositAppName(method, p, b.guest_phone), pay_link: asked.link ?? "" };
  const fresh = getBooking(b.id)!;
  const buttons = await depositButtons(fresh, p, lang);
  // phrase() trims, so the parts are joined with spaces here.
  const text = (deposit: string, extra = "") =>
    [phrase(lang, "sms.confirmed", v), deposit, phrase(lang, "sms.checkin", v), extra].filter(Boolean).join(" ");
  // A payment link (IremboPay, for numbers that can't get a phone request) replaces the "approve on your phone" line.
  const depositLine = asked.linkOnly
    ? phrase(lang, "sms.deposit_link", v)
    : auto
      ? phrase(lang, "sms.deposit_auto", v)
      : method === "manual"
        ? phrase(lang, "sms.deposit_manual", v)
        : "";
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
    await notifyOwner(p, `Simu Desk: NEW BOOKING ${b.ref} - ${b.guest_name} (${b.guest_phone}), ${room} x${b.units}, ${prettyDate(b.check_in)}-${prettyDate(b.check_out)}, ` +
        `${b.guests} pax, ${money(b.total, p.currency)}. ${asked.linkOnly ? `Deposit payment link sent (${GATEWAY_NAME.irembopay}).` : auto ? `Deposit requested by ${depositAppName(method, p, b.guest_phone)}.` : method === "manual" ? `Please send ${money(b.deposit, p.currency)} deposit details (${lodgeMarket(p).mobileMoney}).` : ""}${lang !== "en" ? ` Guest language: ${lang}.` : ""}`.trim(), "owner-alert");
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
    directions: directionsForText(p),
    money_app: lodgeMarket(p).mobileMoney,
  };
}

export interface DepositAsk {
  /** A payment page for the guest (IremboPay). */
  link?: string;
  /** The guest only got the link, no request on their phone. */
  linkOnly?: boolean;
}

/** Ask for the deposit, from the guest's own number or from `payer` (another number they chose on WhatsApp). */
export async function requestDeposit(b: Booking, payer = b.guest_phone): Promise<DepositAsk> {
  const p = properties.byId(b.property_id)!;
  const method = payMethodFor(p, payer);
  if (burnBus.isEmulator(payer)) return promptOnEmulator(b, p, method, payer);
  // A Simulator test booking whose on-screen phone has gone: never a real payment request. Behave like a guest
  // who approves it a few seconds later.
  if (b.is_test || inTest()) {
    const checkoutId = `test-${b.ref}-${Date.now()}`;
    setPayment(b.id, "pending", { checkoutId });
    setTimeout(() => {
      handlePaymentResult({ checkoutRequestId: checkoutId, success: true, resultDesc: "Simulator payment", receipt: "TEST" + b.ref.slice(3) }, true).catch((e) => log.error("test payment", e));
    }, 6_000);
    return {};
  }
  if (method === "mtn_momo" || method === "airtel_money") return requestMobileMoney(b, p, method, payer);
  if (isGateway(method)) return requestThroughGateway(b, p, method, payer);
  if (method !== "mpesa") return {};
  const account = await darajaFor(p);
  if (!account) return {};
  const res = await stkPush(account, { phone: payer, amount: b.deposit, reference: b.ref, description: "Lodge deposit" });
  if (!res.ok) {
    log.warn(`STK push failed for ${b.ref}: ${res.message}`);
    setPayment(b.id, "failed");
    return {};
  }
  setPayment(b.id, "pending", { checkoutId: res.checkoutRequestId });
  observeDeposit(b, p, payer, res.checkoutRequestId, "M-PESA");
  if (res.demo) {
    // Demo mode: behave like a guest who approves the prompt ~6 seconds later.
    setTimeout(() => {
      handlePaymentResult({ checkoutRequestId: res.checkoutRequestId, success: true, resultDesc: "Demo payment", receipt: "DEMO" + b.ref.slice(3) }, true).catch(
        (e) => log.error("demo payment", e),
      );
    }, 6_000);
  }
  log.info(`Deposit of ${money(b.deposit, p.currency)} requested for ${b.ref}`);
  return {};
}

/** A real deposit request went out: tell the live desk watching this call (if any). Nothing else listens. */
function observeDeposit(b: Booking, p: Property, payer: string, checkoutId: string, app: string) {
  burnBus.emit({ type: "deposit-prompt", to: payer, checkoutId, bookingId: b.id, amount: b.deposit, currency: p.currency, lodge: p.name, app, ref: b.ref });
}

/**
 * Burn the Chat demo call: the deposit prompt (M-Pesa STK, MoMo…) appears on the on-screen phone, and the
 * guest approves it there (POST /dashboard/burn/pay). Nothing is sent to a payment network.
 */
function promptOnEmulator(b: Booking, p: Property, method: string, payer: string): DepositAsk {
  const checkoutId = `emu-${crypto.randomUUID()}`;
  setPayment(b.id, "pending", { checkoutId });
  const app =
    burnBus.walletFor(payer) ??
    (method === "mtn_momo" ? "MoMo" : method === "airtel_money" ? "Airtel Money" : method === "mpesa" ? "M-PESA" : lodgeMarket(p).mobileMoney);
  burnBus.emit({ type: "deposit-prompt", to: payer, checkoutId, bookingId: b.id, amount: b.deposit, currency: p.currency, lodge: p.name, app, ref: b.ref });
  log.info(`Deposit of ${money(b.deposit, p.currency)} for ${b.ref} sent to the on-screen phone`);
  return {};
}

async function requestMobileMoney(b: Booking, p: Property, kind: MoneyKind, payer: string): Promise<DepositAsk> {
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
      await notifyOwner(p, `Simu Desk: ${MONEY_NAME[kind]} could not send the deposit request for ${b.ref} (${res.message.slice(0, 80)}). Please collect it yourself.`, "owner-alert");
    return {};
  }
  setPayment(b.id, "pending", { checkoutId: res.checkoutId });
  observeDeposit(b, p, payer, res.checkoutId, MONEY_NAME[kind]);
  watchDeposit(res.checkoutId, res.demo ? 6_000 : undefined);
  log.info(`Deposit of ${money(b.deposit, p.currency)} requested by ${MONEY_NAME[kind]} for ${b.ref}`);
  return {};
}

async function requestThroughGateway(b: Booking, p: Property, kind: GatewayKind, payer: string): Promise<DepositAsk> {
  const network = operatorOf(payer, p.country);
  const res = await requestViaGateway(kind, p, {
    phone: payer,
    amount: b.deposit,
    reference: b.ref,
    note: `${p.name} deposit ${b.ref}`.slice(0, 60),
    network: network && lodgeMarket(p).connectable.includes(network) ? network : null,
    guestName: b.guest_name,
    lang: smsLanguage(b, p),
  });
  if (!res.ok) {
    log.warn(`${GATEWAY_NAME[kind]} request failed for ${b.ref}: ${res.message}`);
    setPayment(b.id, "failed");
    if (p.owner_phone)
      await notifyOwner(p, `Simu Desk: ${GATEWAY_NAME[kind]} could not send the deposit request for ${b.ref} (${res.message.slice(0, 80)}). Please collect it yourself.`, "owner-alert");
    return {};
  }
  setPayment(b.id, "pending", { checkoutId: res.checkoutId, payLink: res.link });
  observeDeposit(b, p, payer, res.checkoutId, GATEWAY_NAME[kind]);
  const linkOnly = isLinkCheckout(res.checkoutId);
  watchDeposit(res.checkoutId, res.demo ? 6_000 : linkOnly ? LINK_POLL.intervalMs : undefined);
  log.info(`Deposit of ${money(b.deposit, p.currency)} requested through ${GATEWAY_NAME[kind]} for ${b.ref}${linkOnly ? " (payment link)" : ""}`);
  return { link: res.link, linkOnly };
}

/** A payment link can take the guest a while: check every minute for two hours, then leave it to the callback. */
const LINK_POLL = { intervalMs: Number(process.env.PAYMENT_LINK_POLL_MS ?? 60_000), maxMs: 2 * 3600_000 };

/**
 * Checkout id → how it's checked and named. Guests know a gateway payment by their own network ("MTN MoMo"), or
 * "card or mobile money" for a payment link; the owner also sees which gateway it went through.
 */
function checkoutInfo(checkoutId: string, b?: Booking): { name: string; gateway?: string; status: (p: Property) => Promise<CollectStatus> } | null {
  const k = kindOfCheckout(checkoutId);
  if (k) return { name: MONEY_NAME[k], status: (p) => collectionStatus(p, checkoutId) };
  const g = gatewayOfCheckout(checkoutId);
  if (!g) return null;
  const p = b ? properties.byId(b.property_id) : null;
  const net = b && p ? operatorOf(b.guest_phone, p.country) : null;
  const name = isLinkCheckout(checkoutId) ? GATEWAY_NAME[g] : net ? MONEY_NAME[net] : p ? lodgeMarket(p).mobileMoney : GATEWAY_NAME[g];
  return { name, gateway: GATEWAY_NAME[g], status: (pp) => gatewayStatus(pp, checkoutId) };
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
    const link = isLinkCheckout(checkoutId);
    if (Date.now() - w.started >= (link ? LINK_POLL.maxMs : mobileMoneyPolling.maxMs)) {
      watching.delete(checkoutId);
      // An unpaid link isn't a failure: the guest can still pay, and the gateway's callback will say so.
      if (!link) await giveUpDeposit(checkoutId);
      return;
    }
    w.timer = setTimeout(tick, link ? LINK_POLL.intervalMs : mobileMoneyPolling.intervalMs);
    (w.timer as any).unref?.();
  };
  w.timer = setTimeout(tick, firstDelay);
  (w.timer as any).unref?.();
}

/** Ask the operator how a request went, and act on it. Callbacks only ever trigger this; they are never trusted. */
export async function checkDeposit(checkoutId: string): Promise<CollectState | "unknown"> {
  const b = bookingByCheckoutId(checkoutId);
  const info = b ? checkoutInfo(checkoutId, b) : null;
  if (!info || !b) return "unknown";
  // A late success can still arrive after Simu Desk gave up waiting, so failed bookings are re-checked too.
  if (b.payment_status !== "pending" && b.payment_status !== "failed") return b.payment_status === "none" ? "unknown" : "paid";
  const p = properties.byId(b.property_id)!;
  const st = await info.status(p);
  if (st.state === "pending") return "pending";
  if (st.state === "failed" && b.payment_status === "failed") return "failed";
  await handlePaymentResult(
    { checkoutRequestId: checkoutId, success: st.state === "paid", resultDesc: st.message, receipt: st.receipt, via: info.name, gateway: info.gateway },
    checkoutId.includes(":demo-"),
  );
  return st.state;
}

async function giveUpDeposit(checkoutId: string) {
  const b = bookingByCheckoutId(checkoutId);
  const info = b ? checkoutInfo(checkoutId, b) : null;
  if (!b || !info || b.payment_status !== "pending") return;
  await handlePaymentResult({ checkoutRequestId: checkoutId, success: false, resultDesc: "no answer to the payment request", via: info.name, gateway: info.gateway });
}

/** After a restart: keep watching mobile-money and gateway requests (payment links for longer). */
export function resumeDepositWatch(): number {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const linkSince = new Date(Date.now() - LINK_POLL.maxMs).toISOString();
  const rows = db
    .query<{ mpesa_checkout_id: string; updated_at: string }, [string, string]>(
      `SELECT mpesa_checkout_id, updated_at FROM bookings WHERE payment_status = 'pending' AND (
         (updated_at >= ? AND (mpesa_checkout_id LIKE 'momo:%' OR mpesa_checkout_id LIKE 'airtel:%' OR mpesa_checkout_id LIKE 'paypack:%' OR mpesa_checkout_id LIKE 'irembo:%'))
         OR (updated_at >= ? AND mpesa_checkout_id LIKE 'irembolink:%'))`,
    )
    .all(since, linkSince);
  for (const r of rows) watchDeposit(r.mpesa_checkout_id, 1_000, Date.parse(r.updated_at) || Date.now());
  return rows.length;
}

export async function handlePaymentResult(cb: StkCallback, demo = false): Promise<Booking | null> {
  const b = bookingByCheckoutId(cb.checkoutRequestId);
  if (!b) return null;
  // A deposit on a Simulator test booking: its texts and owner alert stay with the test.
  if (b.is_test && !inTest()) return asTest(true, () => handlePaymentResult(cb, demo));
  const p = properties.byId(b.property_id)!;
  const via = cb.via ?? "M-Pesa";
  // Operators repeat callbacks: act once per outcome. A success may still follow a failure (paid late).
  if (b.payment_status === "paid" || b.payment_status === "demo_paid") return b;
  if (!cb.success) {
    if (b.payment_status === "failed") return b;
    setPayment(b.id, "failed");
    burnBus.emit({ type: "payment", bookingId: b.id, status: "failed" });
    const lang = smsLanguage(b, p);
    await sendGuestText(b.guest_phone, phrase(lang, "sms.deposit_failed", { ...vars(b, p), money_app: via, reason: cb.resultDesc }), p.id, "payment", {
      buttons: await depositButtons(getBooking(b.id)!, p, lang),
    });
    return getBooking(b.id);
  }
  setPayment(b.id, demo ? "demo_paid" : "paid", { receipt: cb.receipt });
  burnBus.emit({ type: "payment", bookingId: b.id, status: demo ? "demo_paid" : "paid" });
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.deposit_received", { ...vars(b, p), receipt: cb.receipt ? ` (${via} ${cb.receipt})` : "" }), p.id, "payment");
  if (p.owner_phone)
    await notifyOwner(p, `Simu Desk: deposit ${money(b.deposit, p.currency)} PAID for ${b.ref} (${b.guest_name})${via !== "M-Pesa" ? ` by ${via}` : ""}${cb.gateway && cb.gateway !== via ? ` through ${cb.gateway}` : ""}.`, "owner-alert");
  return getBooking(b.id);
}

export async function notifyChange(after: Booking, before: Booking) {
  const p = properties.byId(after.property_id)!;
  const room = roomTypes.byId(after.room_type_id)?.name ?? "Room";
  await sendGuestText(after.guest_phone, phrase(smsLanguage(after, p), "sms.changed", vars(after, p, room)), p.id, "guest-change");
  if (p.owner_phone)
    await notifyOwner(p, `Simu Desk: ${after.ref} (${after.guest_name}) CHANGED ${prettyDate(before.check_in)}-${prettyDate(before.check_out)} -> ${prettyDate(after.check_in)}-${prettyDate(after.check_out)}, ${room}.`, "owner-alert");
}

export async function notifyCancel(b: Booking) {
  const p = properties.byId(b.property_id)!;
  await sendGuestText(b.guest_phone, phrase(smsLanguage(b, p), "sms.cancelled", vars(b, p)), p.id, "guest-cancel");
  if (p.owner_phone)
    await notifyOwner(p, `Simu Desk: ${b.ref} (${b.guest_name}, ${prettyDate(b.check_in)}) CANCELLED by guest.`, "owner-alert");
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
  // A Simulator test call keeps its summary for the Simulator page; the owner isn't texted.
  if (call.is_test) return void calls.setSummary(sessionId, summary);
  calls.setSummary(sessionId, summary);
  const spoke = calls.transcript(call).some((l) => l.role === "guest");
  if (p?.owner_phone && spoke) {
    const label = call.origin === "callback" ? "ring-back to" : "call from";
    await notifyOwner(p, `Simu Desk ${label} ${call.caller || "unknown number"}: ${summary}`.slice(0, 320), "owner-summary");
  }
}
