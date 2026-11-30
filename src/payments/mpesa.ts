// M-Pesa deposit collection via Safaricom Daraja STK Push ("Lipa na M-Pesa Online").
// MPESA_MODE=demo simulates a successful payment a few seconds later, clearly labelled as demo_paid.
import { config, webhookUrl } from "../config";
import { log, mpesaPhone } from "../lib/util";

let token: { value: string; expires: number } | null = null;

async function accessToken(): Promise<string> {
  if (token && token.expires > Date.now() + 30_000) return token.value;
  const auth = Buffer.from(`${config.mpesa.consumerKey}:${config.mpesa.consumerSecret}`).toString("base64");
  const res = await fetch(`${config.mpesa.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${auth}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Daraja auth failed: HTTP ${res.status}`);
  const json: any = await res.json();
  token = { value: json.access_token, expires: Date.now() + Number(json.expires_in ?? 3599) * 1000 };
  return token.value;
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

export async function stkPush(opts: { phone: string; amount: number; reference: string; description: string }): Promise<StkResult> {
  if (config.mpesa.mode !== "daraja") {
    return { ok: true, checkoutRequestId: `demo-${crypto.randomUUID()}`, message: "Demo mode: payment will be simulated.", demo: true };
  }
  const ts = timestamp();
  const password = Buffer.from(`${config.mpesa.shortcode}${config.mpesa.passkey}${ts}`).toString("base64");
  const body = {
    BusinessShortCode: config.mpesa.shortcode,
    Password: password,
    Timestamp: ts,
    TransactionType: "CustomerPayBillOnline",
    Amount: Math.max(1, Math.round(opts.amount)),
    PartyA: mpesaPhone(opts.phone),
    PartyB: config.mpesa.shortcode,
    PhoneNumber: mpesaPhone(opts.phone),
    CallBackURL: webhookUrl("/payments/mpesa/callback"),
    AccountReference: opts.reference.slice(0, 12),
    TransactionDesc: opts.description.slice(0, 13),
  };
  try {
    const res = await fetch(`${config.mpesa.baseUrl}/mpesa/stkpush/v1/processrequest`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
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
