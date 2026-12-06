// Guests' messages on WhatsApp. Deposit buttons ("Resend request", "Another number", "MTN MoMo"/"Airtel Money")
// and the number they then type are handled here, only for the guest's own booking at this lodge. Everything else
// they write goes to the receptionist (./whatsapp-chat.ts), which answers in the guest's language.
import { getBooking } from "../booking";
import { connections } from "../connections";
import type { Booking, Property } from "../db";
import { depositAppName, depositButtons, payMethodFor, requestDeposit, smsLanguage } from "../flows";
import { market } from "../lang/languages";
import { phrase } from "../lang/phrases";
import { log, money, normalizePhone } from "../lib/util";
import { connectedMoney, MONEY_NAME, type MoneyKind } from "../payments/mobilemoney";
import { properties } from "../repo";
import { sendWhatsappText, type InboundWhatsapp } from "./whatsapp";
import { handleWhatsappChat } from "./whatsapp-chat";

/** Guests asked for a number to pay from, waiting for their reply. Key: "<lodge>:<phone>". */
const awaitingNumber = new Map<string, { bookingId: number; kind: MoneyKind | null; until: number }>();
/** The number each booking's deposit was last requested from, for "Resend request". */
const lastPayer = new Map<number, { phone: string; at: number }>();
/** Meta retries deliveries; act on each message once. */
const seen = new Set<string>();

const fmt = (phone: string) => phone.replace(/^\+(\d{3})(\d{3})(\d{3})(\d+)$/, "+$1 $2 $3 $4");

async function reply(p: Property, b: Booking, key: Parameters<typeof phrase>[1], extra: Record<string, string> = {}, withButtons = false) {
  const lang = smsLanguage(b, p);
  const text = phrase(lang, key, { lodge: p.name, ref: b.ref, deposit: money(b.deposit, p.currency), ...extra });
  await sendWhatsappText(p.id, b.guest_phone, text, "payment", withButtons ? await depositButtons(b, p, lang) : []);
}

async function ask(p: Property, b: Booking, payer: string) {
  const method = payMethodFor(p, payer);
  const asked = await requestDeposit(b, payer);
  const after = getBooking(b.id)!;
  if (after.payment_status === "pending" && asked.linkOnly && asked.link) await reply(p, after, "sms.deposit_link", { pay_link: asked.link });
  else if (after.payment_status === "pending") {
    lastPayer.set(b.id, { phone: payer, at: Date.now() });
    await reply(p, after, "wa.request_sent", { money_app: depositAppName(method, p, payer), phone: fmt(payer) });
  }
  // A refused request already texted the owner; the guest gets the buttons back to try again.
  else await reply(p, after, "sms.deposit_failed", { money_app: depositAppName(method, p, payer), reason: "the request could not be sent" }, true);
}

export async function handleWhatsappInbound(propertyId: number, msgs: InboundWhatsapp[]): Promise<void> {
  const p = properties.byId(propertyId);
  if (!p || !connections.ready(propertyId, "whatsapp")) return;
  for (const m of msgs) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    if (seen.size > 2000) seen.delete(seen.values().next().value!);
    try {
      if (m.type === "button") await onButton(p, m);
      else if (m.type === "text") await onText(p, m);
    } catch (e) {
      log.error("WhatsApp reply", e);
    }
  }
}

async function onButton(p: Property, m: InboundWhatsapp) {
  const hit = /^dep:(resend|other|net):(?:(mtn_momo|airtel_money):)?(\d+)$/.exec(m.buttonId ?? "");
  if (!hit) return;
  const b = getBooking(Number(hit[3]));
  // Only the guest who made the booking, at this lodge, can act on it.
  if (!b || b.property_id !== p.id || b.guest_phone !== m.from || b.status !== "confirmed") return;
  if (b.payment_status === "paid" || b.payment_status === "demo_paid") return reply(p, b, "wa.already_paid");
  const action = hit[1];
  if (action === "resend") {
    const last = lastPayer.get(b.id);
    const payer = last?.phone ?? b.guest_phone;
    if (b.payment_status === "pending" && Date.now() - (last?.at ?? Date.parse(b.updated_at)) < 60_000)
      return reply(p, b, "wa.check_phone", { phone: fmt(payer) });
    if (payMethodFor(p, payer) === "manual") return askForNumber(p, b, null, m.from);
    return ask(p, b, payer);
  }
  return askForNumber(p, b, (hit[2] as MoneyKind | undefined) ?? null, m.from);
}

async function askForNumber(p: Property, b: Booking, kind: MoneyKind | null, from: string) {
  awaitingNumber.set(`${p.id}:${from}`, { bookingId: b.id, kind, until: Date.now() + 15 * 60_000 });
  const names = kind ? MONEY_NAME[kind] : connectedNames(p, b);
  await reply(p, b, "wa.ask_number", { money_app: names });
}

function connectedNames(p: Property, b: Booking): string {
  const m = payMethodFor(p, b.guest_phone);
  if (m === "mpesa") return "M-Pesa";
  return connectedMoney(p).map((k) => MONEY_NAME[k]).join(" / ") || "mobile money";
}

async function onText(p: Property, m: InboundWhatsapp) {
  const key = `${p.id}:${m.from}`;
  const wait = awaitingNumber.get(key);
  // Not the number they were asked for: a message for the receptionist, answered in the guest's language.
  if (!wait || wait.until < Date.now()) {
    awaitingNumber.delete(key);
    return handleWhatsappChat(p, m);
  }
  const b = getBooking(wait.bookingId);
  if (!b || b.payment_status === "paid" || b.payment_status === "demo_paid") return void awaitingNumber.delete(key);
  const digits = (m.text ?? "").replace(/[^\d+]/g, "");
  const payer = digits.length >= 9 && digits.length <= 15 ? normalizePhone(digits, market(p.country).dial) : "";
  const method = payer ? payMethodFor(p, payer) : "manual";
  if (method === "manual") return reply(p, b, "wa.bad_number", { money_app: wait.kind ? MONEY_NAME[wait.kind] : connectedNames(p, b) });
  awaitingNumber.delete(key);
  await ask(p, b, payer);
}

/** Tests. */
export function resetWhatsappInbound() {
  awaitingNumber.clear();
  lastPayer.clear();
  seen.clear();
}
