// The desk phone's "Call a guest" list: the people staff are most likely to ring, in that order:
// arriving today, staying now, arriving in the next week, then whoever called recently. One row per phone number.
import { db } from "../db";
import { today } from "../lib/util";

export interface GuestToCall {
  name: string;
  phone: string;
  /** Why they're on the list, for the row's second line: "Arrives today · Lake View", "Called 2h ago" */
  why: string;
  kind: "arriving" | "in_house" | "upcoming" | "recent";
  ref?: string;
}

const fmt = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function ago(sqliteUtc: string, now = Date.now()) {
  const t = Date.parse(sqliteUtc.includes("T") ? sqliteUtc : `${sqliteUtc.replace(" ", "T")}Z`);
  const m = Math.max(0, Math.round((now - t) / 60_000));
  if (m < 60) return `${Math.max(1, m)} min ago`;
  if (m < 24 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

export function guestsToCall(propertyId: number, limit = 8, day = today()): GuestToCall[] {
  const week = new Date(Date.parse(`${day}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
  const rows = db
    .query<{ guest_name: string; guest_phone: string; check_in: string; check_out: string; ref: string; room: string; status: string }, any>(
      `SELECT b.guest_name, b.guest_phone, b.check_in, b.check_out, b.ref, b.status, r.name AS room
         FROM bookings b JOIN room_types r ON r.id = b.room_type_id
        WHERE b.property_id = $pid AND b.is_test = 0 AND b.status IN ('confirmed','held') AND b.check_out >= $day AND b.check_in <= $week
        ORDER BY CASE WHEN b.check_in = $day THEN 0 WHEN b.check_in < $day THEN 1 ELSE 2 END, b.check_in, b.id DESC
        LIMIT 40`,
    )
    .all({ pid: propertyId, day, week });
  const out: GuestToCall[] = [];
  const seen = new Set<string>();
  for (const b of rows) {
    if (!b.guest_phone || seen.has(b.guest_phone)) continue;
    seen.add(b.guest_phone);
    const held = b.status === "held" ? " · on hold" : "";
    if (b.check_in === day) out.push({ name: b.guest_name, phone: b.guest_phone, why: `Arrives today · ${b.room}${held}`, kind: "arriving", ref: b.ref });
    else if (b.check_in < day)
      out.push({ name: b.guest_name, phone: b.guest_phone, why: b.check_out === day ? `Leaves today · ${b.room}` : `Staying now · ${b.room} · leaves ${fmt(b.check_out)}`, kind: "in_house", ref: b.ref });
    else out.push({ name: b.guest_name, phone: b.guest_phone, why: `Arrives ${fmt(b.check_in)} · ${b.room}${held}`, kind: "upcoming", ref: b.ref });
  }
  const recent = db
    .query<{ caller: string; at: string; name: string | null }, any>(
      `SELECT c.caller, MAX(c.started_at) AS at,
              (SELECT b.guest_name FROM bookings b WHERE b.property_id = $pid AND b.guest_phone = c.caller ORDER BY b.id DESC LIMIT 1) AS name
         FROM calls c WHERE c.property_id = $pid AND c.is_test = 0 AND c.caller != '' GROUP BY c.caller ORDER BY at DESC LIMIT 20`,
    )
    .all({ pid: propertyId });
  for (const r of recent) {
    if (out.length >= limit) break;
    if (seen.has(r.caller)) continue;
    seen.add(r.caller);
    out.push({ name: r.name || "Recent caller", phone: r.caller, why: `Called ${ago(r.at)}`, kind: "recent" });
  }
  return out.slice(0, limit);
}
