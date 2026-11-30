// WhatsApp Business (Meta Cloud API) for a lodge's own WhatsApp number: switching on calling over SIP, reading the
// SIP password Meta generates, and sending guests their booking texts on WhatsApp after a WhatsApp call.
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

/** The lodge whose WhatsApp number this is (the business number Meta puts in the INVITE). */
export async function lodgeForWhatsappNumber(number: string): Promise<ConnectionWithSecrets | null> {
  for (const c of connections.all("whatsapp")) {
    if (sameNumber(c.settings.number ?? "", number)) return connections.withSecrets(c.propertyId, "whatsapp");
  }
  return null;
}

/** Guests who rang the lodge on WhatsApp in the last 24 hours get their texts there (the WhatsApp service window). */
export function prefersWhatsapp(propertyId: number, phone: string): boolean {
  if (!connections.active(propertyId, "whatsapp")) return false;
  const last = calls.lastFrom(propertyId, phone);
  return !!last && last.provider === "whatsapp" && Date.now() - Date.parse(last.started_at) < 24 * 3600_000;
}

/** Send a text on WhatsApp. Logged under Messages like an SMS; returns null when WhatsApp refused it. */
export async function sendWhatsappText(propertyId: number, to: string, body: string, kind: string): Promise<MessageRecord | null> {
  const c = await connections.withSecrets(propertyId, "whatsapp");
  const phone = normalizePhone(to);
  if (!c?.secrets.accessToken || !c.settings.phoneNumberId || !phone) return null;
  const r = db
    .query("INSERT INTO messages (property_id, to_phone, body, kind, status, channel, created_at) VALUES (?, ?, ?, ?, 'queued', 'whatsapp', ?)")
    .run(propertyId, phone, body, kind, nowIso());
  const id = Number(r.lastInsertRowid);
  let status = "sent";
  let ref = "";
  try {
    const j = await graph(c.secrets.accessToken, `${c.settings.phoneNumberId}/messages`, {
      method: "POST",
      body: { messaging_product: "whatsapp", recipient_type: "individual", to: phone.replace(/^\+/, ""), type: "text", text: { preview_url: false, body } },
    });
    ref = String(j?.messages?.[0]?.id ?? "");
  } catch (e) {
    status = `error: ${(e as Error).message}`.slice(0, 120);
    log.warn(`WhatsApp text to ${phone} failed: ${(e as Error).message}`);
  }
  db.query("UPDATE messages SET status = ?, provider_ref = ? WHERE id = ?").run(status, ref, id);
  return status === "sent" ? db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE id = ?").get(id)! : null;
}
