// Owner alerts (new booking, deposit paid, call back this guest, call summaries…): by SMS, or as a free phone
// notification on the installed dashboard app with SMS as the safety net. Per lodge, in Settings → Phone alerts.
//   sms  (default) — every alert is an SMS, exactly as before.
//   app  — a notification to each device the owner turned on; if none of them accepts it, the SMS goes out instead.
//   both — notification and SMS.
// Every alert is logged in `messages` (channel "push" when it went only as a notification) so the dashboard shows it.
import { inTest } from "../lib/testscope";
import { ownerLang, ownerText } from "../i18n/owner";
import { tr } from "../i18n/catalog";
import { db, nowIso, type MessageRecord, type Property } from "../db";
import { sendSms } from "../channels/sms";
import { log, normalizePhone } from "../lib/util";
import { sendPush, type PushSubscriptionKeys } from "./webpush";

export type OwnerAlertMode = "sms" | "app" | "both";
export const ownerAlertMode = (p: Pick<Property, "owner_alerts">): OwnerAlertMode => (p.owner_alerts === "app" || p.owner_alerts === "both" ? p.owner_alerts : "sms");

export interface PushSubscriptionRow extends PushSubscriptionKeys {
  id: number;
  property_id: number;
  device: string;
  created_at: string;
  last_ok_at: string | null;
  failures: number;
}

export const pushSubscriptions = {
  forProperty: (propertyId: number) => db.query<PushSubscriptionRow, [number]>("SELECT * FROM push_subscriptions WHERE property_id = ? ORDER BY id").all(propertyId),
  count: (propertyId: number) => db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM push_subscriptions WHERE property_id = ?").get(propertyId)?.n ?? 0,
  save(propertyId: number, sub: PushSubscriptionKeys, device = "") {
    db.query(
      `INSERT INTO push_subscriptions (property_id, endpoint, p256dh, auth, device, created_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET property_id = excluded.property_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device, failures = 0`,
    ).run(propertyId, sub.endpoint, sub.p256dh, sub.auth, device.slice(0, 80), nowIso());
  },
  remove: (propertyId: number, endpoint: string) => db.query("DELETE FROM push_subscriptions WHERE property_id = ? AND endpoint = ?").run(propertyId, endpoint).changes > 0,
};

/** Push one notification to every device of this lodge. Returns how many devices accepted it. */
export async function pushToOwner(p: Pick<Property, "id" | "slug">, n: { title: string; body: string; tag?: string; url?: string }): Promise<number> {
  const subs = pushSubscriptions.forProperty(p.id);
  if (!subs.length) return 0;
  const data = { title: n.title, body: n.body.slice(0, 1000), tag: n.tag ?? "", url: n.url ?? `/dashboard?p=${encodeURIComponent(p.slug)}` };
  const results = await Promise.all(subs.map((s) => sendPush(s, data, { urgency: "high" }).then((r) => [s, r] as const)));
  let sent = 0;
  for (const [s, r] of results) {
    if (r === "sent") {
      sent++;
      db.query("UPDATE push_subscriptions SET last_ok_at = ?, failures = 0 WHERE id = ?").run(nowIso(), s.id);
    } else if (r === "gone") {
      log.info(`web push: a device for lodge ${p.id} unsubscribed; removing it`);
      db.query("DELETE FROM push_subscriptions WHERE id = ?").run(s.id);
    } else {
      // Keep it through short outages; drop a device that has failed many times in a row.
      db.query("UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?").run(s.id);
      db.query("DELETE FROM push_subscriptions WHERE id = ? AND failures >= 20").run(s.id);
    }
  }
  return sent;
}

const TITLES: Record<string, string> = { "owner-summary": "Call summary", "owner-alert": "Simu Desk" };

/** Tell the owner something. Same call shape and result as sendSms(owner_phone, …) for the owner kinds. */
export async function notifyOwner(p: Pick<Property, "id" | "slug" | "owner_phone" | "owner_alerts">, english: string, kind: "owner-alert" | "owner-summary" = "owner-alert"): Promise<MessageRecord> {
  // A Simulator test call: nothing reaches the owner. The alert is kept with the test so the Simulator can show it.
  if (inTest()) {
    const r = db
      .query("INSERT INTO messages (property_id, to_phone, body, kind, status, created_at, is_test) VALUES (?, ?, ?, ?, 'test', ?, 1)")
      .run(p.id, normalizePhone(p.owner_phone), english, kind, nowIso());
    return db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE id = ?").get(Number(r.lastInsertRowid))!;
  }
  const mode = ownerAlertMode(p);
  // Written in English; sent in the lodge's own language (Settings → Language).
  const lang = ownerLang(p);
  const message = ownerText(lang, english);
  if (mode === "sms") return sendSms(p.owner_phone, message, p.id, kind);
  const body = message.replace(/^Simu Desk:\s*/, "");
  const push = pushToOwner(p, { title: tr(lang, TITLES[kind] ?? "Simu Desk"), body, tag: kind === "owner-summary" ? "" : undefined }).catch((e) => {
    log.warn("owner notification failed", e);
    return 0;
  });
  if (mode === "both") {
    const [sms] = await Promise.all([sendSms(p.owner_phone, message, p.id, kind), push]);
    return sms;
  }
  const sent = await push;
  if (sent > 0) {
    const r = db
      .query("INSERT INTO messages (property_id, to_phone, body, kind, status, channel, created_at) VALUES (?, ?, ?, ?, 'sent', 'push', ?)")
      .run(p.id, normalizePhone(p.owner_phone), message, kind, nowIso());
    return db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE id = ?").get(Number(r.lastInsertRowid))!;
  }
  // No device took it (none turned on, offline for long, or the push service refused): the SMS still goes.
  return sendSms(p.owner_phone, message, p.id, kind);
}
