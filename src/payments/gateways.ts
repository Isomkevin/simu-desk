// Payment gateways a Rwandan lodge can connect instead of separate MTN MoMo and Airtel Money accounts: one sign-up,
// one set of keys, both networks. The money lands in the lodge's own merchant account with the gateway.
//
//  • Paypack (payments.paypack.rw): "cashin" sends an MTN MoMo or Airtel Money payment request to the guest's phone.
//  • IremboPay (irembopay.com): Simu Desk makes an invoice for the deposit. Rwandan MTN/Airtel numbers get a payment
//    request on their phone; anyone else (a foreign guest) gets the invoice's payment link and pays by card,
//    mobile money or bank.
//
// As with the operators, callbacks are only a nudge: Simu Desk asks the gateway for the payment's status itself.
import { connections, type ConnectionWithSecrets } from "../connections";
import type { Property } from "../db";
import { log } from "../lib/util";
import type { CollectRequest, CollectStatus, MoneyKind } from "./mobilemoney";

export type GatewayKind = "paypack" | "irembopay";
export const GATEWAY_KINDS: GatewayKind[] = ["irembopay", "paypack"];
export const GATEWAY_NAME: Record<GatewayKind, string> = { paypack: "Paypack", irembopay: "IremboPay" };

export interface GatewayResult {
  ok: boolean;
  checkoutId: string;
  message: string;
  /** IremboPay: the invoice's payment page (card, mobile money or bank). */
  link?: string;
  demo?: boolean;
}

async function readJson(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text.slice(0, 200) };
  }
}
const describe = (res: Response, j: any) =>
  String(j?.message ?? j?.error ?? j?.errors?.[0]?.message ?? j?.raw ?? "").trim() || `HTTP ${res.status}`;

const demo = () => process.env.MOBILE_MONEY_MODE === "demo";

// ── Paypack ──────────────────────────────────────────────────────────────────────────────────────────────────

/** PAYPACK_BASE_URL / IREMBOPAY_BASE_URL point the gateways elsewhere (tests, a proxy). */
const paypackBase = () => (process.env.PAYPACK_BASE_URL || "https://payments.paypack.rw/api").replace(/\/+$/, "");
const paypackTokens = new Map<string, { value: string; expires: number }>();

async function paypackToken(c: ConnectionWithSecrets): Promise<string> {
  const id = c.settings.clientId?.trim() ?? "";
  const key = `${c.propertyId}:${id}`;
  const t = paypackTokens.get(key);
  if (t && t.expires > Date.now() + 30_000) return t.value;
  const res = await fetch(`${paypackBase()}/auth/agents/authorize`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: id, client_secret: c.secrets.clientSecret ?? "" }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = await readJson(res);
  if (!res.ok || !j.access) throw new Error(`Paypack sign-in failed: ${describe(res, j)}`);
  // Access tokens last about 15 minutes; `expires` is a unix time when given.
  const exp = Number(j.expires);
  const expires = exp > 1e12 ? exp : exp > 1e9 ? exp * 1000 : Date.now() + 14 * 60_000;
  paypackTokens.set(key, { value: j.access, expires });
  return j.access;
}

/** Paypack wants the local format: 078xxxxxxx. */
export const paypackNumber = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.startsWith("250") ? `0${d.slice(3)}` : d;
};

const paypackHeaders = async (c: ConnectionWithSecrets) => ({
  Accept: "application/json",
  "Content-Type": "application/json",
  Authorization: `Bearer ${await paypackToken(c)}`,
  "X-Webhook-Mode": c.settings.mode === "development" ? "development" : "production",
});

async function paypackRequest(c: ConnectionWithSecrets, r: CollectRequest): Promise<GatewayResult> {
  const res = await fetch(`${paypackBase()}/transactions/cashin`, {
    method: "POST",
    headers: { ...(await paypackHeaders(c)), "Idempotency-Key": `${r.reference}${Date.now().toString(36)}`.replace(/[^A-Za-z0-9]/g, "").slice(0, 32) },
    body: JSON.stringify({ amount: Math.max(1, Math.round(r.amount)), number: paypackNumber(r.phone) }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await readJson(res);
  if (!res.ok || !j.ref) return { ok: false, checkoutId: "", message: describe(res, j) };
  return { ok: true, checkoutId: `paypack:${j.ref}`, message: "Request sent" };
}

function paypackState(status: unknown): CollectStatus["state"] {
  const s = String(status ?? "").toLowerCase();
  if (s.startsWith("success")) return "paid";
  if (s === "failed" || s === "failure" || s === "cancelled") return "failed";
  return "pending";
}

async function paypackStatus(c: ConnectionWithSecrets, ref: string): Promise<CollectStatus> {
  const headers = await paypackHeaders(c);
  const res = await fetch(`${paypackBase()}/transactions/find/${encodeURIComponent(ref)}`, { headers, signal: AbortSignal.timeout(15_000) });
  const j = await readJson(res);
  if (res.ok && paypackState(j.status) !== "pending") return { state: paypackState(j.status), receipt: ref.slice(0, 13), message: String(j.status) };
  // The processed event carries the final status when the transaction record still reads "pending".
  const ev = await fetch(`${paypackBase()}/events/transactions?ref=${encodeURIComponent(ref)}`, { headers, signal: AbortSignal.timeout(15_000) });
  const e = await readJson(ev);
  if (!ev.ok && !res.ok) throw new Error(`Paypack status check failed: ${describe(res, j)}`);
  const states = ((e.transactions ?? []) as any[]).map((t) => paypackState(t?.data?.status));
  const state = states.includes("paid") ? "paid" : states.includes("failed") ? "failed" : "pending";
  return { state, receipt: state === "paid" ? ref.slice(0, 13) : undefined, message: state === "failed" ? "the request was declined" : state };
}

// ── IremboPay ────────────────────────────────────────────────────────────────────────────────────────────────

export const irembopayBase = (c: ConnectionWithSecrets) =>
  (process.env.IREMBOPAY_BASE_URL || (c.settings.environment === "production" ? "https://api.irembopay.com" : "https://api.sandbox.irembopay.com")).replace(/\/+$/, "");

const irembopayHeaders = (c: ConnectionWithSecrets) => ({
  "Content-Type": "application/json",
  Accept: "application/json",
  "irembopay-secretKey": c.secrets.secretKey ?? "",
  "X-API-Version": "3",
});

/** IremboPay's mobile money push takes the full 12-digit number: 2507xxxxxxxx. */
const irembopayNumber = (phone: string) => phone.replace(/\D/g, "");

/** Invoice languages IremboPay's payment page offers. */
const irembopayLanguage = (lang: string) => (lang === "fr" ? "FR" : lang === "rw" ? "RW" : "EN");

async function irembopayRequest(
  c: ConnectionWithSecrets,
  r: CollectRequest & { network: MoneyKind | null; guestName?: string; lang?: string },
): Promise<GatewayResult> {
  const transactionId = `${r.reference.replace(/[^A-Za-z0-9-]/g, "")}-${Date.now().toString(36)}`.toUpperCase();
  const res = await fetch(`${irembopayBase(c)}/payments/invoices`, {
    method: "POST",
    headers: irembopayHeaders(c),
    body: JSON.stringify({
      transactionId,
      paymentAccountIdentifier: c.settings.accountIdentifier?.trim(),
      paymentItems: [{ code: c.settings.productCode?.trim(), quantity: 1, unitAmount: Math.max(1, Math.round(r.amount)) }],
      description: r.note.slice(0, 120),
      expiryAt: new Date(Date.now() + 48 * 3600_000).toISOString(),
      language: irembopayLanguage(r.lang ?? "en"),
      customer: { name: r.guestName || undefined, phoneNumber: r.phone.replace(/\D/g, "") || undefined },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await readJson(res);
  const inv = j?.data ?? {};
  if (!res.ok || !inv.invoiceNumber) return { ok: false, checkoutId: "", message: describe(res, j) };
  const link = inv.paymentLinkUrl ? String(inv.paymentLinkUrl) : undefined;
  if (!r.network) return { ok: true, checkoutId: `irembolink:${inv.invoiceNumber}`, message: "Payment link made", link };
  const push = await fetch(`${irembopayBase(c)}/payments/transactions/initiate`, {
    method: "POST",
    headers: irembopayHeaders(c),
    body: JSON.stringify({
      accountIdentifier: irembopayNumber(r.phone),
      paymentProvider: r.network === "mtn_momo" ? "MTN" : "AIRTEL",
      invoiceNumber: inv.invoiceNumber,
      transactionReference: transactionId,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const pj = await readJson(push);
  // The invoice exists either way: if the phone request didn't go out, the guest can still pay with the link.
  if (!push.ok || pj?.success === false) {
    log.warn(`IremboPay push for ${r.reference} failed (${describe(push, pj)}); sending the payment link instead`);
    return { ok: true, checkoutId: `irembolink:${inv.invoiceNumber}`, message: describe(push, pj), link };
  }
  return { ok: true, checkoutId: `irembo:${inv.invoiceNumber}`, message: "Request sent", link };
}

async function irembopayStatus(c: ConnectionWithSecrets, invoice: string): Promise<CollectStatus> {
  const res = await fetch(`${irembopayBase(c)}/payments/invoices/${encodeURIComponent(invoice)}`, { headers: irembopayHeaders(c), signal: AbortSignal.timeout(15_000) });
  const j = await readJson(res);
  if (!res.ok) throw new Error(`IremboPay status check failed: ${describe(res, j)}`);
  const d = j?.data ?? {};
  if (String(d.paymentStatus).toUpperCase() === "PAID") return { state: "paid", receipt: String(d.paymentReference ?? invoice).slice(0, 20), message: "Paid" };
  // Unpaid invoices stay NEW; a declined phone request isn't reported, so "no answer" is decided by the caller's timeout.
  return { state: "pending", message: "Waiting for the guest" };
}

/** Is this an IremboPay HMAC signature ("t=<timestamp>,s=<hex>") over "<timestamp>#<body>"? */
export async function irembopaySignatureOk(secret: string, header: string, body: string): Promise<boolean> {
  const t = /t=([^,\s]+)/.exec(header)?.[1];
  const s = /s=([^,\s]+)/.exec(header)?.[1];
  if (!t || !s || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}#${body}`))).toString("hex");
  return mac === s.toLowerCase();
}

// ── Entry points ─────────────────────────────────────────────────────────────────────────────────────────────

export const GATEWAY_PREFIXES = ["paypack:", "irembo:", "irembolink:"];

export function gatewayOfCheckout(checkoutId: string | null | undefined): GatewayKind | null {
  if (!checkoutId) return null;
  if (checkoutId.startsWith("paypack:")) return "paypack";
  if (checkoutId.startsWith("irembo:") || checkoutId.startsWith("irembolink:")) return "irembopay";
  return null;
}

/** A link-only IremboPay invoice: the guest pays when they get to it, so there's no "no answer" timeout. */
export const isLinkCheckout = (checkoutId: string) => checkoutId.startsWith("irembolink:");

export async function requestViaGateway(
  kind: GatewayKind,
  p: Pick<Property, "id">,
  r: CollectRequest & { network: MoneyKind | null; guestName?: string; lang?: string },
): Promise<GatewayResult> {
  if (demo()) {
    const id = `demo-${crypto.randomUUID()}`;
    if (kind === "irembopay" && !r.network) return { ok: true, checkoutId: `irembolink:${id}`, message: "Demo mode", link: `https://pay.example/irembo/${id.slice(5, 13)}`, demo: true };
    return { ok: true, checkoutId: `${kind === "paypack" ? "paypack" : "irembo"}:${id}`, message: "Demo mode", demo: true };
  }
  const c = await connections.withSecrets(p.id, kind);
  if (!c) return { ok: false, checkoutId: "", message: `${GATEWAY_NAME[kind]} is not connected.` };
  try {
    return kind === "paypack" ? await paypackRequest(c, r) : await irembopayRequest(c, r);
  } catch (e) {
    log.error(`${GATEWAY_NAME[kind]} request failed`, e);
    return { ok: false, checkoutId: "", message: e instanceof Error ? e.message : String(e) };
  }
}

export async function gatewayStatus(p: Pick<Property, "id">, checkoutId: string): Promise<CollectStatus> {
  const kind = gatewayOfCheckout(checkoutId);
  if (!kind) throw new Error("Not a gateway checkout");
  const id = checkoutId.slice(checkoutId.indexOf(":") + 1);
  if (id.startsWith("demo-")) return { state: "paid", receipt: `DEMO${id.slice(5, 11).toUpperCase()}`, message: "Demo payment" };
  const c = await connections.withSecrets(p.id, kind);
  if (!c) throw new Error(`${GATEWAY_NAME[kind]} is no longer connected`);
  return kind === "paypack" ? paypackStatus(c, id) : irembopayStatus(c, id);
}

/** Check saved keys: Paypack by signing in, IremboPay by asking for an invoice that can't exist. */
export async function testGateway(kind: GatewayKind, p: Pick<Property, "id">): Promise<{ ok: boolean; message: string }> {
  const c = await connections.withSecrets(p.id, kind);
  if (!c) return { ok: false, message: "Not saved yet." };
  try {
    if (kind === "paypack") {
      paypackTokens.delete(`${p.id}:${c.settings.clientId?.trim() ?? ""}`);
      await paypackToken(c);
      return { ok: true, message: `Signed in to Paypack (${c.settings.mode === "development" ? "development" : "live"}). MTN MoMo and Airtel Money deposits go to your Paypack account.` };
    }
    const res = await fetch(`${irembopayBase(c)}/payments/invoices/SIMU-DESK-KEY-CHECK`, { headers: irembopayHeaders(c), signal: AbortSignal.timeout(15_000) });
    if (res.status === 401 || res.status === 403) return { ok: false, message: "IremboPay didn't accept the secret key." };
    if (res.status >= 500) return { ok: false, message: `IremboPay answered HTTP ${res.status}. Try again later.` };
    return {
      ok: true,
      message: `IremboPay accepted the key (${c.settings.environment === "production" ? "live" : "sandbox"}). Deposits go to payment account ${c.settings.accountIdentifier ?? ""}.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
