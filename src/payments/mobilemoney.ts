// MTN MoMo and Airtel Money deposit collection, on the lodge's own merchant accounts (set up under Connections).
//
// Both work the same way: Simu Desk asks the operator to send the guest a payment request, the guest approves it
// on their phone with their PIN, and the operator reports the outcome. Operator callbacks are only a nudge:
// whatever they say, Simu Desk asks the operator for the transaction status itself before marking a deposit paid,
// and it polls in case a callback never arrives.
import { webhookUrl } from "../config";
import { connections, type ConnectionKind, type ConnectionWithSecrets } from "../connections";
import type { Property } from "../db";
import { market } from "../lang/languages";
import { log } from "../lib/util";
import { GATEWAY_NAME, type GatewayKind } from "./gateways";

export type MoneyKind = Extract<ConnectionKind, "mtn_momo" | "airtel_money">;
export const MONEY_KINDS: MoneyKind[] = ["mtn_momo", "airtel_money"];
export const MONEY_NAME: Record<MoneyKind, string> = { mtn_momo: "MTN MoMo", airtel_money: "Airtel Money" };
export const CHECKOUT_PREFIX: Record<MoneyKind, string> = { mtn_momo: "momo:", airtel_money: "airtel:" };

/** Mobile network prefixes (after the country code) by operator. */
const PREFIXES: Record<string, Record<MoneyKind, string[]>> = {
  RW: { mtn_momo: ["78", "79"], airtel_money: ["72", "73"] },
  UG: { mtn_momo: ["76", "77", "78", "39"], airtel_money: ["70", "74", "75"] },
  TZ: { mtn_momo: [], airtel_money: ["68", "69", "78"] },
};

/** Which mobile-money operator a guest's number belongs to, in the lodge's country. */
export function operatorOf(phone: string, country: string | undefined): MoneyKind | null {
  const m = market(country);
  const digits = phone.replace(/\D/g, "");
  if (!digits.startsWith(m.dial)) return null;
  const local = digits.slice(m.dial.length);
  const table = PREFIXES[m.code];
  if (!table) return null;
  for (const k of MONEY_KINDS) if (table[k].some((pre) => local.startsWith(pre))) return k;
  return null;
}

/** How a deposit is collected automatically: straight from an operator account, or through a payment gateway. */
export type Rail = MoneyKind | GatewayKind;
export const RAIL_NAME: Record<Rail, string> = { ...MONEY_NAME, ...GATEWAY_NAME };

/** The connected gateways a lodge can use, in order of preference. */
export function readyGateways(p: Pick<Property, "id" | "country">): GatewayKind[] {
  return market(p.country).gateways.filter((g) => connections.ready(p.id, g));
}

/**
 * The lodge's connected account that can collect from this guest, if any: its own MTN MoMo / Airtel Money account
 * for that network first, then a gateway. IremboPay also takes any other number, by sending a payment link the
 * guest pays by card, mobile money or bank (foreign guests).
 */
export function collectorFor(p: Pick<Property, "id" | "country">, phone: string): Rail | null {
  const k = operatorOf(phone, p.country);
  const m = market(p.country);
  if (k && m.connectable.includes(k) && connections.ready(p.id, k)) return k;
  for (const g of readyGateways(p)) {
    if (k) return g;
    if (g === "irembopay") return g;
  }
  return null;
}

/** Networks a lodge can collect on, directly or through a gateway, for wording ("MTN MoMo or Airtel Money"). */
export function connectedMoney(p: Pick<Property, "id" | "country">): MoneyKind[] {
  const m = market(p.country);
  const gateway = readyGateways(p).length > 0;
  return MONEY_KINDS.filter((k) => m.connectable.includes(k) && (gateway || connections.ready(p.id, k)));
}

export interface CollectRequest {
  phone: string; // E.164
  amount: number;
  reference: string; // booking ref, echoed back by MTN as externalId
  note: string;
}
export interface CollectResult {
  ok: boolean;
  /** Stored as the booking's checkout id: "momo:<uuid>" or "airtel:<id>". */
  checkoutId: string;
  message: string;
}
export type CollectState = "pending" | "paid" | "failed";
export interface CollectStatus {
  state: CollectState;
  receipt?: string;
  message: string;
}

// ── Access tokens, cached per connection ─────────────────────────────────────────────────────────────────────

const tokens = new Map<string, { value: string; expires: number }>();
async function cachedToken(key: string, get: () => Promise<{ token: string; ttl: number }>): Promise<string> {
  const t = tokens.get(key);
  if (t && t.expires > Date.now() + 30_000) return t.value;
  const fresh = await get();
  tokens.set(key, { value: fresh.token, expires: Date.now() + fresh.ttl * 1000 });
  return fresh.token;
}
/** Forget cached tokens for a lodge (after its keys change). */
export function forgetTokens(propertyId: number) {
  for (const k of tokens.keys()) if (k.startsWith(`${propertyId}:`)) tokens.delete(k);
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
  String(j?.message ?? j?.error_description ?? j?.error ?? j?.status?.message ?? j?.raw ?? "").trim() || `HTTP ${res.status}`;

// ── MTN MoMo (Collection API) ────────────────────────────────────────────────────────────────────────────────

interface MomoCfg {
  base: string;
  target: string;
  currency: string;
  apiUser: string;
  apiKey: string;
  subKey: string;
  sandbox: boolean;
}

export function momoConfig(c: ConnectionWithSecrets, country: string | undefined): MomoCfg {
  const sandbox = (c.settings.environment ?? "sandbox") !== "production";
  const m = market(country);
  const defaultBase = sandbox
    ? m.code === "RW"
      ? "https://sandbox.momodeveloper.mtn.co.rw"
      : "https://sandbox.momodeveloper.mtn.com"
    : m.code === "RW"
      ? "https://proxy.momoapi.mtn.co.rw"
      : "https://proxy.momoapi.mtn.com";
  const defaultTarget = sandbox ? "sandbox" : m.code === "RW" ? "mtnrwanda" : m.code === "UG" ? "mtnuganda" : "";
  return {
    base: (c.settings.baseUrl?.trim() || defaultBase).replace(/\/+$/, ""),
    target: sandbox ? "sandbox" : c.settings.targetEnvironment?.trim() || defaultTarget,
    // MTN's sandbox only takes euros.
    currency: sandbox ? "EUR" : c.settings.currency?.trim() || m.currency,
    apiUser: c.settings.apiUser?.trim() ?? "",
    apiKey: c.secrets.apiKey ?? "",
    subKey: c.secrets.subscriptionKey ?? "",
    sandbox,
  };
}

async function momoToken(c: ConnectionWithSecrets, cfg: MomoCfg): Promise<string> {
  return cachedToken(`${c.propertyId}:momo:${cfg.base}:${cfg.apiUser}`, async () => {
    const res = await fetch(`${cfg.base}/collection/token/`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.apiUser}:${cfg.apiKey}`).toString("base64")}`,
        "Ocp-Apim-Subscription-Key": cfg.subKey,
      },
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (!res.ok || !j.access_token) throw new Error(`MTN MoMo sign-in failed: ${describe(res, j)}`);
    return { token: j.access_token, ttl: Number(j.expires_in ?? 3600) };
  });
}

/** Callback links can only go to a public https address MTN will accept; otherwise rely on polling. */
function callbackFor(path: string): string | null {
  const url = webhookUrl(path);
  return /^https:\/\//.test(url) && !/localhost|127\.0\.0\.1/.test(url) ? url : null;
}

async function momoRequest(c: ConnectionWithSecrets, country: string | undefined, r: CollectRequest): Promise<CollectResult> {
  const cfg = momoConfig(c, country);
  const ref = crypto.randomUUID();
  const body = {
    amount: String(Math.max(1, Math.round(r.amount))),
    currency: cfg.currency,
    externalId: r.reference,
    payer: { partyIdType: "MSISDN", partyId: r.phone.replace(/\D/g, "") },
    payerMessage: r.note.slice(0, 160),
    payeeNote: r.reference,
  };
  const send = async (withCallback: boolean) => {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${await momoToken(c, cfg)}`,
      "X-Reference-Id": ref,
      "X-Target-Environment": cfg.target,
      "Ocp-Apim-Subscription-Key": cfg.subKey,
      "Content-Type": "application/json",
    };
    const cb = withCallback ? callbackFor("/payments/momo/callback") : null;
    if (cb) headers["X-Callback-Url"] = cb;
    return fetch(`${cfg.base}/collection/v1_0/requesttopay`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  };
  let res = await send(true);
  let j: any = {};
  if (res.status !== 202) {
    j = await readJson(res);
    // MTN refuses callback hosts that weren't registered with the API user. Polling still works without one.
    if (/callback/i.test(JSON.stringify(j))) {
      res = await send(false);
      if (res.status !== 202) j = await readJson(res);
    }
  }
  if (res.status !== 202) return { ok: false, checkoutId: "", message: describe(res, j) };
  return { ok: true, checkoutId: CHECKOUT_PREFIX.mtn_momo + ref, message: "Request sent" };
}

async function momoStatus(c: ConnectionWithSecrets, country: string | undefined, ref: string): Promise<CollectStatus> {
  const cfg = momoConfig(c, country);
  const res = await fetch(`${cfg.base}/collection/v1_0/requesttopay/${encodeURIComponent(ref)}`, {
    headers: { Authorization: `Bearer ${await momoToken(c, cfg)}`, "X-Target-Environment": cfg.target, "Ocp-Apim-Subscription-Key": cfg.subKey },
    signal: AbortSignal.timeout(15_000),
  });
  const j = await readJson(res);
  if (!res.ok) throw new Error(`MTN MoMo status check failed: ${describe(res, j)}`);
  const s = String(j.status ?? "").toUpperCase();
  if (s === "SUCCESSFUL") return { state: "paid", receipt: j.financialTransactionId ? String(j.financialTransactionId) : undefined, message: "Paid" };
  if (s === "FAILED" || s === "REJECTED" || s === "TIMEOUT" || s === "EXPIRED")
    return { state: "failed", message: humanReason(String(j.reason?.message ?? j.reason?.code ?? j.reason ?? s)) };
  return { state: "pending", message: "Waiting for the guest" };
}

// ── Airtel Money (Collection API) ────────────────────────────────────────────────────────────────────────────

interface AirtelCfg {
  base: string;
  country: string;
  currency: string;
  clientId: string;
  clientSecret: string;
  dial: string;
}

export function airtelConfig(c: ConnectionWithSecrets, country: string | undefined): AirtelCfg {
  const m = market(country);
  return {
    base: (
      c.settings.baseUrl?.trim() || ((c.settings.environment ?? "uat") === "production" ? "https://openapi.airtel.africa" : "https://openapiuat.airtel.africa")
    ).replace(/\/+$/, ""),
    country: (c.settings.country?.trim() || m.code).toUpperCase(),
    currency: (c.settings.currency?.trim() || m.currency).toUpperCase(),
    clientId: c.settings.clientId?.trim() ?? "",
    clientSecret: c.secrets.clientSecret ?? "",
    dial: m.dial,
  };
}

async function airtelToken(c: ConnectionWithSecrets, cfg: AirtelCfg): Promise<string> {
  return cachedToken(`${c.propertyId}:airtel:${cfg.base}:${cfg.clientId}`, async () => {
    const res = await fetch(`${cfg.base}/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "*/*" },
      body: JSON.stringify({ client_id: cfg.clientId, client_secret: cfg.clientSecret, grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = await readJson(res);
    if (!res.ok || !j.access_token) throw new Error(`Airtel Money sign-in failed: ${describe(res, j)}`);
    return { token: j.access_token, ttl: Number(j.expires_in ?? 180) };
  });
}

const airtelHeaders = async (c: ConnectionWithSecrets, cfg: AirtelCfg) => ({
  Authorization: `Bearer ${await airtelToken(c, cfg)}`,
  "X-Country": cfg.country,
  "X-Currency": cfg.currency,
  "Content-Type": "application/json",
  Accept: "*/*",
});

async function airtelRequest(c: ConnectionWithSecrets, country: string | undefined, r: CollectRequest): Promise<CollectResult> {
  const cfg = airtelConfig(c, country);
  // Airtel wants the number without its country code, and a transaction id unique to this merchant.
  const digits = r.phone.replace(/\D/g, "");
  const msisdn = digits.startsWith(cfg.dial) ? digits.slice(cfg.dial.length) : digits;
  const id = `${r.reference.replace(/[^A-Za-z0-9]/g, "")}${Date.now().toString(36)}`.toUpperCase().slice(0, 25);
  const res = await fetch(`${cfg.base}/merchant/v1/payments/`, {
    method: "POST",
    headers: await airtelHeaders(c, cfg),
    body: JSON.stringify({
      reference: r.reference.slice(0, 64),
      subscriber: { country: cfg.country, currency: cfg.currency, msisdn },
      transaction: { amount: Math.max(1, Math.round(r.amount)), country: cfg.country, currency: cfg.currency, id },
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const j = await readJson(res);
  const ok = res.ok && (j?.status?.success === true || String(j?.status?.code ?? "") === "200");
  if (!ok) return { ok: false, checkoutId: "", message: describe(res, j) };
  return { ok: true, checkoutId: CHECKOUT_PREFIX.airtel_money + id, message: String(j?.status?.message ?? "Request sent") };
}

async function airtelStatus(c: ConnectionWithSecrets, country: string | undefined, id: string): Promise<CollectStatus> {
  const cfg = airtelConfig(c, country);
  const res = await fetch(`${cfg.base}/standard/v1/payments/${encodeURIComponent(id)}`, { headers: await airtelHeaders(c, cfg), signal: AbortSignal.timeout(15_000) });
  const j = await readJson(res);
  if (!res.ok) throw new Error(`Airtel Money status check failed: ${describe(res, j)}`);
  const t = j?.data?.transaction ?? {};
  const s = String(t.status ?? "").toUpperCase();
  if (s === "TS") return { state: "paid", receipt: t.airtel_money_id ? String(t.airtel_money_id) : undefined, message: "Paid" };
  if (s === "TF" || s === "TE") return { state: "failed", message: humanReason(String(t.message ?? j?.status?.message ?? "declined")) };
  return { state: "pending", message: "Waiting for the guest" };
}

function humanReason(raw: string): string {
  const r = raw.replace(/_/g, " ").toLowerCase();
  if (/not.?enough|insufficient|balance/.test(r)) return "not enough balance";
  if (/reject|declin|cancel/.test(r)) return "the request was declined";
  if (/time.?out|expired|no response/.test(r)) return "the request timed out";
  if (/pin/.test(r)) return "wrong PIN";
  return r.slice(0, 60) || "declined";
}

// ── Public entry points ──────────────────────────────────────────────────────────────────────────────────────

/** Test mode (no network): used by tests and the showcase via MOBILE_MONEY_MODE=demo. */
const demo = () => process.env.MOBILE_MONEY_MODE === "demo";

export async function requestCollection(kind: MoneyKind, p: Pick<Property, "id" | "country">, r: CollectRequest): Promise<CollectResult & { demo?: boolean }> {
  if (demo()) return { ok: true, checkoutId: CHECKOUT_PREFIX[kind] + `demo-${crypto.randomUUID()}`, message: "Demo mode", demo: true };
  const c = await connections.withSecrets(p.id, kind);
  if (!c) return { ok: false, checkoutId: "", message: `${MONEY_NAME[kind]} is not connected.` };
  try {
    return kind === "mtn_momo" ? await momoRequest(c, p.country, r) : await airtelRequest(c, p.country, r);
  } catch (e) {
    log.error(`${MONEY_NAME[kind]} request failed`, e);
    return { ok: false, checkoutId: "", message: e instanceof Error ? e.message : String(e) };
  }
}

export function kindOfCheckout(checkoutId: string | null | undefined): MoneyKind | null {
  if (!checkoutId) return null;
  return MONEY_KINDS.find((k) => checkoutId.startsWith(CHECKOUT_PREFIX[k])) ?? null;
}

export async function collectionStatus(p: Pick<Property, "id" | "country">, checkoutId: string): Promise<CollectStatus> {
  const kind = kindOfCheckout(checkoutId);
  if (!kind) throw new Error("Not a mobile-money checkout");
  const id = checkoutId.slice(CHECKOUT_PREFIX[kind].length);
  if (id.startsWith("demo-")) return { state: "paid", receipt: `DEMO${id.slice(5, 11).toUpperCase()}`, message: "Demo payment" };
  const c = await connections.withSecrets(p.id, kind);
  if (!c) throw new Error(`${MONEY_NAME[kind]} is no longer connected`);
  return kind === "mtn_momo" ? momoStatus(c, p.country, id) : airtelStatus(c, p.country, id);
}

/** Check the saved keys by signing in. Returns a one-line description for the Connections page. */
export async function testMoney(kind: MoneyKind, p: Pick<Property, "id" | "country">): Promise<{ ok: boolean; message: string }> {
  const c = await connections.withSecrets(p.id, kind);
  if (!c) return { ok: false, message: "Not saved yet." };
  forgetTokens(p.id);
  try {
    if (kind === "mtn_momo") {
      const cfg = momoConfig(c, p.country);
      if (!cfg.target) return { ok: false, message: "Add the country code MTN gave you (for example mtnrwanda)." };
      await momoToken(c, cfg);
      return { ok: true, message: `Signed in to MTN MoMo (${cfg.sandbox ? "sandbox, EUR" : `${cfg.target}, ${cfg.currency}`}).` };
    }
    const cfg = airtelConfig(c, p.country);
    await airtelToken(c, cfg);
    return { ok: true, message: `Signed in to Airtel Money (${c.settings.environment === "production" ? "live" : "test"}, ${cfg.country} ${cfg.currency}).` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export const mobileMoneyPolling = {
  intervalMs: Number(process.env.MOBILE_MONEY_POLL_MS ?? 10_000),
  maxMs: Number(process.env.MOBILE_MONEY_POLL_MAX_MS ?? 5 * 60_000),
};
