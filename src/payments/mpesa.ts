// M-Pesa deposit collection via Safaricom Daraja STK Push ("Lipa na M-Pesa Online"), into the lodge's own till or
// paybill. The keys come from the lodge's M-Pesa connection, or from the server's .env for the one lodge that owns
// this server (src/payments/payee.ts). MPESA_MODE=demo simulates a successful payment a few seconds later.
import { config, webhookUrl } from "../config";
import { connections, type ConnectionWithSecrets } from "../connections";
import type { Property } from "../db";
import { log, mpesaPhone } from "../lib/util";
import { serverMpesaFor } from "./payee";

export interface DarajaCfg {
  /** Where the keys came from, for logs and the Connections page. */
  source: "lodge" | "server";
  base: string;
  consumerKey: string;
  consumerSecret: string;
  /** BusinessShortCode: the paybill, or a till's store number. */
  shortcode: string;
  passkey: string;
  /** "CustomerBuyGoodsOnline" for a till (PartyB = till), "CustomerPayBillOnline" for a paybill. */
  type: "till" | "paybill";
  partyB: string;
}

const base = (env: string | undefined) => (env === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke");

export function darajaFromConnection(c: ConnectionWithSecrets): DarajaCfg {
  const type = c.settings.type === "paybill" ? "paybill" : "till";
  const shortcode = (c.settings.shortcode ?? "").trim();
  return {
    source: "lodge",
    base: base(c.settings.environment),
    consumerKey: c.secrets.consumerKey ?? "",
    consumerSecret: c.secrets.consumerSecret ?? "",
    shortcode,
    passkey: c.secrets.passkey ?? "",
    type,
    partyB: type === "till" ? (c.settings.till ?? "").trim() || shortcode : shortcode,
  };
}

const serverDaraja = (): DarajaCfg => ({
  source: "server",
  base: config.mpesa.baseUrl,
  consumerKey: config.mpesa.consumerKey,
  consumerSecret: config.mpesa.consumerSecret,
  shortcode: config.mpesa.shortcode,
  passkey: config.mpesa.passkey,
  type: "paybill",
  partyB: config.mpesa.shortcode,
});

/**
 * The M-Pesa account a lodge's deposits go to: its own connection first; the server's keys only for the lodge that
 * owns the server; "demo" when the server simulates payments; null when this lodge can't take M-Pesa automatically.
 */
export async function darajaFor(p: Pick<Property, "id">): Promise<DarajaCfg | "demo" | null> {
  if (connections.ready(p.id, "mpesa")) {
    const c = await connections.withSecrets(p.id, "mpesa");
    if (c) return darajaFromConnection(c);
  }
  const server = serverMpesaFor(p);
  return server === "live" ? serverDaraja() : server === "demo" ? "demo" : null;
}

/** Synchronous check used when choosing how to collect: can this lodge take M-Pesa automatically? */
export function mpesaAvailable(p: Pick<Property, "id">): boolean {
  return connections.ready(p.id, "mpesa") || serverMpesaFor(p) !== null;
}

const tokens = new Map<string, { value: string; expires: number }>();

async function accessToken(cfg: DarajaCfg): Promise<string> {
  const key = `${cfg.base}:${cfg.consumerKey}`;
  const t = tokens.get(key);
  if (t && t.expires > Date.now() + 30_000) return t.value;
  const auth = Buffer.from(`${cfg.consumerKey}:${cfg.consumerSecret}`).toString("base64");
  const res = await fetch(`${cfg.base}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Daraja sign-in failed: HTTP ${res.status}`);
  const json: any = await res.json();
  tokens.set(key, { value: json.access_token, expires: Date.now() + Number(json.expires_in ?? 3599) * 1000 });
  return json.access_token;
}

/** Check a lodge's saved M-Pesa keys by signing in to Daraja. */
export async function testDaraja(c: ConnectionWithSecrets): Promise<{ ok: boolean; message: string }> {
  const cfg = darajaFromConnection(c);
  if (!cfg.shortcode) return { ok: false, message: "Add the business short code." };
  tokens.delete(`${cfg.base}:${cfg.consumerKey}`);
  try {
    await accessToken(cfg);
    const where = cfg.type === "till" ? `till ${cfg.partyB}` : `paybill ${cfg.shortcode}`;
    return { ok: true, message: `Signed in to M-Pesa (${c.settings.environment === "production" ? "live" : "sandbox"}). Deposits go to ${where}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

function timestamp(d = new Date()): string {
  // Daraja expects EAT wall-clock time as yyyyMMddHHmmss.
  const eat = new Date(d.getTime() + 3 * 3600_000);
  return eat.toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

export interface StkResult {
  ok: boolean;
  checkoutRequestId: string;
  message: string;
  demo?: boolean;
}

export async function stkPush(
  cfg: DarajaCfg | "demo",
  opts: { phone: string; amount: number; reference: string; description: string },
): Promise<StkResult> {
  if (cfg === "demo") {
    return { ok: true, checkoutRequestId: `demo-${crypto.randomUUID()}`, message: "Demo mode: payment will be simulated.", demo: true };
  }
  const ts = timestamp();
  const password = Buffer.from(`${cfg.shortcode}${cfg.passkey}${ts}`).toString("base64");
  const body = {
    BusinessShortCode: cfg.shortcode,
    Password: password,
    Timestamp: ts,
    TransactionType: cfg.type === "till" ? "CustomerBuyGoodsOnline" : "CustomerPayBillOnline",
    Amount: Math.max(1, Math.round(opts.amount)),
    PartyA: mpesaPhone(opts.phone),
    PartyB: cfg.partyB,
    PhoneNumber: mpesaPhone(opts.phone),
    CallBackURL: webhookUrl("/payments/mpesa/callback"),
    AccountReference: opts.reference.slice(0, 12),
    TransactionDesc: opts.description.slice(0, 13),
  };
  try {
    const res = await fetch(`${cfg.base}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await accessToken(cfg)}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json.ResponseCode !== "0") {
      return { ok: false, checkoutRequestId: "", message: json.errorMessage ?? json.ResponseDescription ?? `HTTP ${res.status}` };
    }
    return { ok: true, checkoutRequestId: json.CheckoutRequestID, message: json.CustomerMessage ?? "Request sent" };
  } catch (err) {
    log.error("STK push failed", err);
    return { ok: false, checkoutRequestId: "", message: String(err) };
  }
}

export interface StkCallback {
  checkoutRequestId: string;
  success: boolean;
  resultDesc: string;
  receipt?: string;
  amount?: number;
  phone?: string;
  /** Which service collected it, for the receipt line ("M-Pesa", "MTN MoMo"…). Defaults to M-Pesa. */
  via?: string;
  /** The payment gateway it went through, for the owner ("Paypack", "IremboPay"). */
  gateway?: string;
}

export function parseStkCallback(payload: any): StkCallback | null {
  const cb = payload?.Body?.stkCallback;
  if (!cb?.CheckoutRequestID) return null;
  const items: { Name: string; Value?: unknown }[] = cb.CallbackMetadata?.Item ?? [];
  const get = (n: string) => items.find((i) => i.Name === n)?.Value;
  return {
    checkoutRequestId: cb.CheckoutRequestID,
    success: Number(cb.ResultCode) === 0,
    resultDesc: String(cb.ResultDesc ?? ""),
    receipt: get("MpesaReceiptNumber") as string | undefined,
    amount: get("Amount") as number | undefined,
    phone: get("PhoneNumber") ? String(get("PhoneNumber")) : undefined,
  };
}
