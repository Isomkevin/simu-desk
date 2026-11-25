// Calendar sync (iCal / .ics) with Booking.com, Airbnb, Google Calendar and most booking tools.
//
// Import: each room type can follow any number of external calendar links. Every few minutes Simu Desk
// downloads them and takes the booked nights off sale, so the AI never sells a room that was already
// sold online. Each external event takes one unit of that room type off sale for each night it covers.
//
// Export: every room type has a private calendar link listing the nights it is sold out in Simu Desk
// (phone bookings, owner closures, other channels). Paste it into Booking.com/Airbnb so phone bookings
// close those nights there too.
import { db, nowIso, type Property, type RoomType } from "../db";
import { properties, roomTypes } from "../repo";
import { config } from "../config";
import { occupancyForRoom } from "../booking";
import { addDays, eachNight, isIsoDate, log, today } from "../lib/util";

export interface CalendarFeed {
  id: number;
  property_id: number;
  room_type_id: number;
  name: string;
  url: string;
  last_synced_at: string | null;
  last_status: string;
  last_error: string;
  events: number;
  nights_blocked: number;
  created_at: string;
}

export interface IcsEvent {
  uid: string;
  summary: string;
  start: string; // first night, YYYY-MM-DD
  end: string; // check-out day (exclusive), YYYY-MM-DD
}

/** How far ahead imported and exported calendars reach. */
const HORIZON_DAYS = 548;

// ── Parsing ────────────────────────────────────────────────────────────────

/** Turns an iCal DATE or DATE-TIME value into a YYYY-MM-DD date in the lodge's timezone. */
function icsDate(value: string, params: string): string | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(v);
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss, z] = m;
  const date = `${y}-${mo}-${d}`;
  if (!hh || !z) return isIsoDate(date) ? date : null; // all-day or floating/local time: the date is as written
  // UTC time: convert to the lodge's local date (a 21:00Z start is already the next day in Nairobi).
  const t = new Date(`${date}T${hh}:${mi}:${ss ?? "00"}Z`);
  void params;
  return today(config.timezone, t);
}

/** Parses an iCalendar file into booked stays. Cancelled events and events without dates are skipped. */
export function parseIcs(text: string): IcsEvent[] {
  // Unfold continuation lines (RFC 5545 §3.1).
  const lines = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: IcsEvent[] = [];
  let cur: Record<string, { value: string; params: string }> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      cur = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (cur) {
        const ev = toEvent(cur, events.length);
        if (ev) events.push(ev);
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const [name, ...params] = head.split(";");
    cur[name!.toUpperCase()] = { value: line.slice(colon + 1), params: params.join(";") };
  }
  return events;
}

function toEvent(p: Record<string, { value: string; params: string }>, index: number): IcsEvent | null {
  if (p.STATUS?.value.trim().toUpperCase() === "CANCELLED") return null;
  if (!p.DTSTART) return null;
  const start = icsDate(p.DTSTART.value, p.DTSTART.params);
  if (!start) return null;
  let end = p.DTEND ? icsDate(p.DTEND.value, p.DTEND.params) : null;
  if (!end && p.DURATION) {
    const days = /P(?:(\d+)W)?(?:(\d+)D)?/.exec(p.DURATION.value);
    const n = days ? Number(days[1] ?? 0) * 7 + Number(days[2] ?? 0) : 0;
    if (n > 0) end = addDays(start, n);
  }
  if (!end || end <= start) end = addDays(start, 1); // same-day or open-ended event: block that night
  return {
    uid: p.UID?.value.trim() || `event-${index}-${start}`,
    summary: unescapeText(p.SUMMARY?.value ?? "").slice(0, 120),
    start,
    end,
  };
}

const unescapeText = (s: string) => s.replace(/\\n/gi, " ").replace(/\\([,;\\])/g, "$1").trim();
const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

// ── Feeds (import) ─────────────────────────────────────────────────────────

export const calendarFeeds = {
  forProperty: (propertyId: number) =>
    db.query<CalendarFeed, [number]>("SELECT * FROM calendar_feeds WHERE property_id = ? ORDER BY room_type_id, id").all(propertyId),
  byId: (id: number) => db.query<CalendarFeed, [number]>("SELECT * FROM calendar_feeds WHERE id = ?").get(id) ?? null,
  all: () => db.query<CalendarFeed, []>("SELECT * FROM calendar_feeds ORDER BY id").all(),
  add(roomTypeId: number, name: string, url: string): CalendarFeed {
    const room = roomTypes.byId(roomTypeId);
    if (!room) throw new Error("Room type not found.");
    const clean = normalizeFeedUrl(url);
    const r = db
      .query("INSERT INTO calendar_feeds (property_id, room_type_id, name, url) VALUES (?, ?, ?, ?)")
      .run(room.property_id, room.id, name.trim().slice(0, 60) || sourceName(clean), clean);
    return calendarFeeds.byId(Number(r.lastInsertRowid))!;
  },
  remove(id: number) {
    db.query("DELETE FROM calendar_feeds WHERE id = ?").run(id); // blocks go with it (ON DELETE CASCADE)
  },
};

export function normalizeFeedUrl(raw: string): string {
  const s = raw.trim().replace(/^webcal:\/\//i, "https://");
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error("That doesn't look like a calendar link. Paste the full https://… address.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Calendar links must start with https://");
  return u.toString();
}

/** Guesses a friendly name for a calendar link from its host. */
export function sourceName(url: string): string {
  const host = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "";
    }
  })();
  if (/booking\.com$/.test(host)) return "Booking.com";
  if (/airbnb\./.test(host)) return "Airbnb";
  if (/google\.com$/.test(host)) return "Google Calendar";
  if (/expedia|vrbo|homeaway/.test(host)) return "Expedia/Vrbo";
  if (/tripadvisor/.test(host)) return "Tripadvisor";
  return host.replace(/^www\./, "") || "Calendar";
}

export interface SyncResult {
  feedId: number;
  ok: boolean;
  events: number;
  nights: number;
  error?: string;
}

/** Downloads one feed and replaces its blocked nights. A failed download keeps the previous blocks. */
export async function syncFeed(feedId: number, fetcher: typeof fetch = fetch): Promise<SyncResult> {
  const feed = calendarFeeds.byId(feedId);
  if (!feed) return { feedId, ok: false, events: 0, nights: 0, error: "feed not found" };
  try {
    const res = await fetcher(feed.url, {
      headers: { "User-Agent": "SimuDesk/1.0 (calendar sync)", Accept: "text/calendar, */*" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (!text.includes("BEGIN:VCALENDAR")) throw new Error("not an iCal file (no BEGIN:VCALENDAR)");
    const events = parseIcs(text);
    const from = today();
    const until = addDays(from, HORIZON_DAYS);
    let nights = 0;
    db.transaction(() => {
      db.query("DELETE FROM calendar_blocks WHERE feed_id = ?").run(feed.id);
      const ins = db.query(
        "INSERT OR IGNORE INTO calendar_blocks (feed_id, room_type_id, date, uid, summary) VALUES (?, ?, ?, ?, ?)",
      );
      for (const ev of events) {
        const a = ev.start < from ? from : ev.start;
        const b = ev.end > until ? until : ev.end;
        for (const night of a < b ? eachNight(a, b) : []) {
          const r = ins.run(feed.id, feed.room_type_id, night, ev.uid, ev.summary);
          nights += r.changes;
        }
      }
      db.query(
        "UPDATE calendar_feeds SET last_synced_at = ?, last_status = 'ok', last_error = '', events = ?, nights_blocked = ? WHERE id = ?",
      ).run(nowIso(), events.length, nights, feed.id);
    })();
    return { feedId: feed.id, ok: true, events: events.length, nights };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    db.query("UPDATE calendar_feeds SET last_synced_at = ?, last_status = 'error', last_error = ? WHERE id = ?").run(
      nowIso(),
      msg.slice(0, 300),
      feed.id,
    );
    log.warn(`calendar sync failed for "${feed.name}" (feed ${feed.id}): ${msg}`);
    return { feedId: feed.id, ok: false, events: 0, nights: 0, error: msg };
  }
}

export async function syncAllFeeds(propertyId?: number, fetcher: typeof fetch = fetch): Promise<SyncResult[]> {
  const feeds = propertyId ? calendarFeeds.forProperty(propertyId) : calendarFeeds.all();
  const out: SyncResult[] = [];
  for (const f of feeds) out.push(await syncFeed(f.id, fetcher));
  return out;
}

export function startCalendarSync(): ReturnType<typeof setInterval> | null {
  const minutes = config.calendar.syncMinutes;
  if (minutes <= 0) return null;
  const run = () => syncAllFeeds().catch((e) => log.error("calendar sync", e));
  setTimeout(run, 3_000);
  return setInterval(run, minutes * 60_000);
}

/** Imported nights for one room type, for the dashboard. */
export function importedNights(roomTypeId: number, from = today()) {
  return db
    .query<{ date: string; n: number; sources: string }, [number, string]>(
      `SELECT b.date, COUNT(*) AS n, group_concat(DISTINCT f.name) AS sources
       FROM calendar_blocks b JOIN calendar_feeds f ON f.id = b.feed_id
       WHERE b.room_type_id = ? AND b.date >= ? GROUP BY b.date ORDER BY b.date`,
    )
    .all(roomTypeId, from);
}

/**
 * Nights where the lodge is now oversold: more rooms taken (confirmed phone bookings + owner closures +
 * other channels) than it has. These need the owner's attention — usually a guest booked online and by
 * phone for the same night before the calendars synced.
 */
export function conflicts(propertyId: number, from = today()) {
  const out: { room: RoomType; date: string; taken: number; units: number; sources: string }[] = [];
  for (const room of roomTypes.forProperty(propertyId)) {
    for (const row of importedNights(room.id, from)) {
      const o = occupancyForRoom(room, row.date);
      const taken = o.booked + o.closed + o.imported;
      if (taken > room.total_units) out.push({ room, date: row.date, taken, units: room.total_units, sources: row.sources });
    }
  }
  return out;
}

// ── Export ─────────────────────────────────────────────────────────────────

/** The lodge's private token for its calendar links. Created on first use. */
export function calendarToken(propertyId: number): string {
  const row = db.query<{ ical_token: string }, [number]>("SELECT ical_token FROM properties WHERE id = ?").get(propertyId);
  if (row?.ical_token) return row.ical_token;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  db.query("UPDATE properties SET ical_token = ? WHERE id = ?").run(token, propertyId);
  return token;
}

export function rotateCalendarToken(propertyId: number): string {
  db.query("UPDATE properties SET ical_token = '' WHERE id = ?").run(propertyId);
  return calendarToken(propertyId);
}

export function propertyForToken(token: string): Property | null {
  if (!token || token.length < 16) return null;
  const row = db.query<{ id: number }, [string]>("SELECT id FROM properties WHERE ical_token = ?").get(token);
  return row ? properties.byId(row.id) : null;
}

export function exportUrl(propertyId: number, roomTypeId: number): string {
  return `${config.publicBaseUrl}/calendar/${calendarToken(propertyId)}/${roomTypeId}.ics`;
}

const stamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");
const compact = (date: string) => date.replace(/-/g, "");

/**
 * The room type's availability as an iCal file: one all-day event for each run of sold-out nights.
 * Booking.com/Airbnb read it and close those nights for that listing.
 */
export function buildIcs(property: Property, room: RoomType, from = today()): string {
  const until = addDays(from, HORIZON_DAYS);
  const runs: { start: string; end: string }[] = [];
  for (const night of eachNight(from, until)) {
    const o = occupancyForRoom(room, night);
    if (o.free > 0) continue;
    const last = runs[runs.length - 1];
    if (last && last.end === night) last.end = addDays(night, 1);
    else runs.push({ start: night, end: addDays(night, 1) });
  }
  const now = stamp(nowIso());
  const host = (() => {
    try {
      return new URL(config.publicBaseUrl).hostname;
    } catch {
      return "simu-desk";
    }
  })();
  const fold = (line: string) => {
    const out: string[] = [];
    for (let i = 0; i < line.length; i += 73) out.push((i ? " " : "") + line.slice(i, i + 73));
    return out.join("\r\n");
  };
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Simu Desk//Calendar sync//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    fold(`X-WR-CALNAME:${escapeText(`${property.name} – ${room.name}`)}`),
    ...runs.flatMap((r) => [
      "BEGIN:VEVENT",
      `UID:simudesk-${property.id}-${room.id}-${compact(r.start)}@${host}`,
      `DTSTAMP:${now}`,
      `DTSTART;VALUE=DATE:${compact(r.start)}`,
      `DTEND;VALUE=DATE:${compact(r.end)}`,
      "SUMMARY:Not available (Simu Desk)",
      "TRANSP:OPAQUE",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}
