// Africa's Talking SMS. Every message is logged to the `messages` table so the dashboard shows what went out.
import { inTest } from "../lib/testscope";
import { config } from "../config";
import { db, nowIso, type MessageRecord } from "../db";
import { log, normalizePhone } from "../lib/util";
import { meterSms, setAlertSender } from "../governance";
import { ownerLang, ownerText } from "../i18n/owner";
import { properties } from "../repo";
import { burnBus } from "../burn/bus";

const smsUrl = () =>
  config.at.smsUrl ||
  (config.at.sandbox ? "https://api.sandbox.africastalking.com/version1/messaging" : "https://api.africastalking.com/version1/messaging");

setAlertSender((to, body, propertyId) => {
  const p = propertyId ? properties.byId(propertyId) : null;
  return sendSms(to, p ? ownerText(ownerLang(p), body) : body, propertyId, "budget-alert");
});

export async function sendSms(to: string, message: string, propertyId: number | null = null, kind = "sms"): Promise<MessageRecord> {
  const phone = normalizePhone(to);
  const r = db
    .query("INSERT INTO messages (property_id, to_phone, body, kind, status, created_at, is_test) VALUES (?, ?, ?, ?, 'queued', ?, ?)")
    .run(propertyId, phone, message, kind, nowIso(), inTest() || burnBus.isEmulator(phone) ? 1 : 0);
  const id = Number(r.lastInsertRowid);
  let status = "dry-run";
  let ref = "";
  if (!phone) status = "no-recipient";
  else if (inTest() && !burnBus.isEmulator(phone)) {
    // A Simulator test whose on-screen phone has gone (a deposit landing after hang-up): never the network.
    status = "test";
  } else if (burnBus.isEmulator(phone)) {
    // A Burn the Chat demo call: the message goes to the on-screen phone, not the network.
    status = "emulator";
    burnBus.emit({ type: "sms", to: phone, body: message, kind });
  } else if (config.at.apiKey) {
    try {
      const body = new URLSearchParams({ username: config.at.username, to: phone, message });
      if (config.at.smsSenderId) body.set("from", config.at.smsSenderId);
      const res = await fetch(smsUrl(), {
        method: "POST",
        headers: { apiKey: config.at.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      const json: any = await res.json().catch(() => ({}));
      const recipient = json?.SMSMessageData?.Recipients?.[0];
      status = recipient?.status ?? (res.ok ? "sent" : `error ${res.status}`);
      ref = recipient?.messageId ?? json?.SMSMessageData?.Message ?? "";
    } catch (err) {
      status = "error";
      log.error("SMS send failed", err);
    }
  } else {
    log.info(`SMS (dry-run, no AT_API_KEY) to ${phone}: ${message}`);
  }
  db.query("UPDATE messages SET status = ?, provider_ref = ? WHERE id = ?").run(status, String(ref), id);
  // A live desk watching this caller's phone call shows the text too.
  if (phone && status !== "emulator" && status !== "test" && !/^error/.test(status)) burnBus.emit({ type: "sms", to: phone, body: message, kind, network: true });
  if (status !== "no-recipient" && status !== "test" && !/^error/.test(status)) meterSms(propertyId, message, kind);
  return db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE id = ?").get(id)!;
}

export const recentMessages = (propertyId: number, limit = 30) =>
  db
    .query<MessageRecord, [number, number]>("SELECT * FROM messages WHERE property_id = ? AND is_test = 0 ORDER BY id DESC LIMIT ?")
    .all(propertyId, limit);
