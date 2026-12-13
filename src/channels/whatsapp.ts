// WhatsApp Business (Meta Cloud API) for a lodge's own WhatsApp number: switching on calling over SIP, reading the
// SIP password Meta generates, and sending guests their booking texts on WhatsApp after a WhatsApp call.
import { inTest } from "../lib/testscope";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { connections, type ConnectionWithSecrets } from "../connections";
import { db, nowIso, type MessageRecord } from "../db";
import { log, normalizePhone } from "../lib/util";
import { calls } from "../repo";
import { whatsappSipStatus } from "../voice/whatsapp/state";

export class GraphError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: number,
  ) {
    super(message);
  }
}

export async function graph(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<any> {
  const res = await fetch(`${config.whatsapp.graphBase}/${path.replace(/^\/+/, "")}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let j: any = {};
  try {
    j = text ? JSON.parse(text) : {};
  } catch {
    j = { raw: text.slice(0, 200) };
  }
  if (!res.ok || j.error) {
    const e = j.error ?? {};
    throw new GraphError(String(e.error_user_msg ?? e.message ?? j.raw ?? `HTTP ${res.status}`), res.status, e.code);
  }
  return j;
}

/** Where Meta should send calls for this server: the public host name and the TLS port. */
export function sipTarget(): { hostname: string; port: number } {
  let host = config.whatsapp.sipHost;
  if (!host) {
    try {
      host = new URL(config.publicBaseUrl).hostname;
    } catch {
      host = "";
    }
  }
  return { hostname: host, port: config.whatsapp.sipPort };
}

const sameNumber = (a: string, b: string) => !!a && !!b && normalizePhone(a, "") === normalizePhone(b, "");

/**
 * Connect a lodge's WhatsApp number: check the token and number, switch on calling with SIP pointing at this
 * server (SDES SRTP), then read back the SIP password Meta generated for it. Saves the outcome on the connection.
 */
export async function connectWhatsapp(propertyId: number): Promise<{ ok: boolean; message: string }> {
  const c = await connections.withSecrets(propertyId, "whatsapp");
  if (!c) return { ok: false, message: "Save the WhatsApp details first." };
  const fail = (message: string) => {
    connections.setStatus(propertyId, "whatsapp", "error", message);
    return { ok: false, message };
  };
  const token = c.secrets.accessToken ?? "";
  const id = c.settings.phoneNumberId?.trim() ?? "";
  const target = sipTarget();
  const sip = whatsappSipStatus();
  if (!target.hostname || /^(localhost|127\.|\d+\.\d+\.\d+\.\d+$)/.test(target.hostname))
    return fail("WhatsApp needs a public web address with a domain name (PUBLIC_BASE_URL or WHATSAPP_SIP_HOST) to reach this server.");
  if (!sip.listening) return fail(sip.lastError || "The WhatsApp call listener is not running on this server.");
  try {
    const info = await graph(token, `${id}?fields=display_phone_number,verified_name,quality_rating`);
    if (c.settings.number && info.display_phone_number && !sameNumber(c.settings.number, info.display_phone_number))
      return fail(`That phone number ID belongs to ${info.display_phone_number}, not ${c.settings.number}.`);
    if (!c.settings.number && info.display_phone_number) connections.setSetting(propertyId, "whatsapp", "number", normalizePhone(info.display_phone_number, ""));
    await graph(token, `${id}/settings`, {
      method: "POST",
      body: {
        calling: {
          status: "ENABLED",
          call_icon_visibility: "DEFAULT",
          srtp_key_exchange_protocol: "SDES",
          sip: { status: "ENABLED", servers: [{ hostname: target.hostname, port: target.port }] },
        },
      },
    });
    const settings = await graph(token, `${id}/settings?include_sip_credentials=true`);
    const servers: any[] = settings?.calling?.sip?.servers ?? [];
    const mine = servers.find((s) => s.hostname === target.hostname) ?? servers[0];
    const password = String(mine?.sip_user_password ?? "");
    if (!password) return fail("Meta switched calling on but did not return a SIP password. Try again in a minute.");
    await connections.setSecret(propertyId, "whatsapp", "sipPassword", password);
    connections.setSetting(propertyId, "whatsapp", "sipHost", target.hostname);
    connections.setSetting(propertyId, "whatsapp", "sipPort", String(target.port));
    if (info.verified_name) connections.setSetting(propertyId, "whatsapp", "verifiedName", String(info.verified_name));
    connections.setStatus(propertyId, "whatsapp", "ok");
    return { ok: true, message: `WhatsApp calls to ${info.display_phone_number ?? c.settings.number} now come to Simu Desk.` };
  } catch (e) {
    const err = e as GraphError;
    const hint =
      err.code === 190
        ? " The access token is wrong or expired."
        : /calling/i.test(err.message) && /not (available|eligible|enabled)/i.test(err.message)
          ? " Calling needs a verified business and a number on the Cloud API. Check WhatsApp Manager → Phone numbers → Call settings."
          : "";
    return fail(`Meta said: ${err.message}.${hint}`);
  }
}

/** Switch calling off on Meta's side (best effort, before removing the connection). */
export async function disconnectWhatsapp(propertyId: number): Promise<void> {
  const c = await connections.withSecrets(propertyId, "whatsapp");
  if (!c?.secrets.accessToken || !c.settings.phoneNumberId) return;
  await graph(c.secrets.accessToken, `${c.settings.phoneNumberId}/settings`, {
    method: "POST",
    body: { calling: { status: "DISABLED", sip: { status: "DISABLED" } } },
  }).catch((e) => log.warn(`WhatsApp disconnect: ${(e as Error).message}`));
}

/** The lodge whose WhatsApp number this is, if it is connected (calls to numbers that aren't are refused). */
export async function lodgeForWhatsappNumber(number: string): Promise<ConnectionWithSecrets | null> {
  for (const c of connections.all("whatsapp")) {
    if (c.status === "ok" && sameNumber(c.settings.number ?? "", number)) return connections.withSecrets(c.propertyId, "whatsapp");
  }
  return null;
}

/** WhatsApp is on for this lodge only once connecting succeeded; until then everything runs as if it weren't there. */
export const whatsappReady = (propertyId: number) => connections.ready(propertyId, "whatsapp");

/** "wa.me/call/250788100200": opens a WhatsApp call to the lodge. Null unless WhatsApp calling is connected. */
export function whatsappCallLink(propertyId: number, opts: { scheme?: boolean } = {}): string | null {
  if (!whatsappReady(propertyId)) return null;
  const digits = (connections.get(propertyId, "whatsapp")?.settings.number ?? "").replace(/\D/g, "");
  if (!digits) return null;
  return `${opts.scheme === false ? "" : "https://"}wa.me/call/${digits}`;
}

/** Guests who rang the lodge on WhatsApp in the last 24 hours get their texts there (the WhatsApp service window). */
export function prefersWhatsapp(propertyId: number, phone: string): boolean {
  if (!whatsappReady(propertyId)) return false;
  const last = calls.lastFrom(propertyId, phone);
  return !!last && last.provider === "whatsapp" && Date.now() - Date.parse(last.started_at) < 24 * 3600_000;
}

export interface ReplyButton {
  id: string;
  title: string;
}

/** Send a text on WhatsApp. Logged under Messages like an SMS; returns null when WhatsApp refused it. */
export async function sendWhatsappText(propertyId: number, to: string, body: string, kind: string, buttons: ReplyButton[] = []): Promise<MessageRecord | null> {
  const c = await connections.withSecrets(propertyId, "whatsapp");
  const phone = normalizePhone(to);
  if (c?.status !== "ok" || !c.secrets.accessToken || !c.settings.phoneNumberId || !phone) return null;
  const r = db
    .query("INSERT INTO messages (property_id, to_phone, body, kind, status, channel, created_at, is_test) VALUES (?, ?, ?, ?, 'queued', 'whatsapp', ?, ?)")
    .run(propertyId, phone, body, kind, nowIso(), inTest() ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  let status = "sent";
  let ref = "";
  try {
    const j = await graph(c.secrets.accessToken, `${c.settings.phoneNumberId}/messages`, {
      method: "POST",
      body: buttons.length
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: phone.replace(/^\+/, ""),
            type: "interactive",
            interactive: {
              type: "button",
              body: { text: body.slice(0, 1024) },
              action: { buttons: buttons.slice(0, 3).map((b) => ({ type: "reply", reply: { id: b.id.slice(0, 256), title: b.title.slice(0, 20) } })) },
            },
          }
        : { messaging_product: "whatsapp", recipient_type: "individual", to: phone.replace(/^\+/, ""), type: "text", text: { preview_url: false, body } },
    });
    ref = String(j?.messages?.[0]?.id ?? "");
  } catch (e) {
    status = `error: ${(e as Error).message}`.slice(0, 120);
    log.warn(`WhatsApp text to ${phone} failed: ${(e as Error).message}`);
  }
  db.query("UPDATE messages SET status = ?, provider_ref = ? WHERE id = ?").run(status, ref, id);
  return status === "sent" ? db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE id = ?").get(id)! : null;
}


// ── Webhook: guests' replies (payment buttons, a number to pay from) ──

/** The address and verify token the owner pastes into the Meta app's webhook settings. Made on first save. */
export async function ensureWebhookIds(propertyId: number): Promise<void> {
  const c = await connections.withSecrets(propertyId, "whatsapp");
  if (!c) return;
  if (!c.settings.webhookId) connections.setSetting(propertyId, "whatsapp", "webhookId", randomBytes(12).toString("hex"));
  if (!c.secrets.verifyToken) await connections.setSecret(propertyId, "whatsapp", "verifyToken", randomBytes(16).toString("hex"));
}

export function whatsappWebhookUrl(propertyId: number): string | null {
  const id = connections.get(propertyId, "whatsapp")?.settings.webhookId;
  // Meta signs every delivery with the app secret, so this link carries no key of its own.
  return id ? new URL(`/webhooks/whatsapp/${id}`, config.publicBaseUrl + "/").toString() : null;
}

/** Payment buttons work once Meta can reach the webhook (verified) and Simu Desk can check Meta's signature. */
export function whatsappButtonsReady(propertyId: number): boolean {
  if (!whatsappReady(propertyId)) return false;
  const c = connections.get(propertyId, "whatsapp");
  return c?.settings.appSecretSet === "1" && !!c.settings.webhookVerifiedAt;
}

export function connectionByWebhookId(id: string) {
  return connections.all("whatsapp").find((c) => c.settings.webhookId === id) ?? null;
}

/** X-Hub-Signature-256: "sha256=" + HMAC-SHA256(app secret, raw body). */
export function validSignature(appSecret: string, raw: string, header: string | undefined): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const want = Buffer.from(createHmac("sha256", appSecret).update(raw).digest("hex"));
  const got = Buffer.from(header.slice(7));
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface InboundWhatsapp {
  id: string;
  from: string; // E.164
  type: "button" | "text" | "other";
  buttonId?: string;
  text?: string;
}

/** Pull guests' messages out of a webhook payload addressed to this lodge's phone number ID. */
export function inboundMessages(payload: any, phoneNumberId: string): InboundWhatsapp[] {
  const out: InboundWhatsapp[] = [];
  for (const e of payload?.entry ?? [])
    for (const ch of e?.changes ?? []) {
      const v = ch?.value;
      if (ch?.field !== "messages" || String(v?.metadata?.phone_number_id ?? "") !== phoneNumberId) continue;
      for (const m of v?.messages ?? []) {
        const from = normalizePhone(`+${String(m.from ?? "").replace(/\D/g, "")}`);
        if (!from || !m.id) continue;
        if (m.type === "interactive" && m.interactive?.type === "button_reply") out.push({ id: m.id, from, type: "button", buttonId: String(m.interactive.button_reply?.id ?? "") });
        else if (m.type === "button") out.push({ id: m.id, from, type: "button", buttonId: String(m.button?.payload ?? "") });
        else if (m.type === "text") out.push({ id: m.id, from, type: "text", text: String(m.text?.body ?? "") });
        else out.push({ id: m.id, from, type: "other" });
      }
    }
  return out;
}
