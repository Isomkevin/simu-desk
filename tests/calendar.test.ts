import { beforeEach, describe, expect, test } from "bun:test";
import { resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { properties, roomTypes } from "../src/repo";
import { checkAvailability, confirmBooking, createHold, occupancy } from "../src/booking";
import {
  buildIcs,
  calendarFeeds,
  calendarToken,
  conflicts,
  normalizeFeedUrl,
  parseIcs,
  propertyForToken,
  rotateCalendarToken,
  sourceName,
  syncFeed,
} from "../src/integrations/calendar";
import { app } from "../src/app";
import { addDays, today } from "../src/lib/util";

let pid: number;
const d = (n: number) => addDays(today(), n);
const compact = (s: string) => s.replace(/-/g, "");

beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711000000", ownerPhone: "0722000000" });
});

const lake = () => roomTypes.forProperty(pid).find((r) => r.name === "Lake View Cottage")!;

/** A Booking.com-style export: all-day events, folded lines, CRLF. */
const bookingCom = (events: { start: string; end: string; uid: string }[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//admin.booking.com//EN",
    ...events.flatMap((e) => [
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTART;VALUE=DATE:${compact(e.start)}`,
      `DTEND;VALUE=DATE:${compact(e.end)}`,
      "SUMMARY:CLOSED - Not avail",
      " able",
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");

const fakeFetch = (body: string, status = 200) =>
  (async () => new Response(body, { status, headers: { "Content-Type": "text/calendar" } })) as unknown as typeof fetch;

describe("iCal parsing", () => {
  test("reads all-day, UTC and floating events; skips cancelled ones", () => {
    const evs = parseIcs(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:a@airbnb.com",
        "DTSTART;VALUE=DATE:20270310",
        "DTEND;VALUE=DATE:20270313",
        "SUMMARY:Reserved",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:b",
        "DTSTART:20270320T220000Z", // 01:00 on the 21st in Nairobi
        "DTEND:20270322T070000Z",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:c",
        "DTSTART:20270401T140000",
        "DTEND:20270403T100000",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:d",
        "STATUS:CANCELLED",
        "DTSTART;VALUE=DATE:20270501",
        "DTEND;VALUE=DATE:20270502",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:e",
        "DTSTART;VALUE=DATE:20270601",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\n"),
    );
    expect(evs.map((e) => [e.uid, e.start, e.end])).toEqual([
      ["a@airbnb.com", "2027-03-10", "2027-03-13"],
      ["b", "2027-03-21", "2027-03-22"],
      ["c", "2027-04-01", "2027-04-03"],
      ["e", "2027-06-01", "2027-06-02"],
    ]);
    expect(evs[0]!.summary).toBe("Reserved");
  });

  test("unfolds long lines", () => {
    const evs = parseIcs(bookingCom([{ uid: "x", start: "2027-01-01", end: "2027-01-02" }]));
    expect(evs[0]!.summary).toBe("CLOSED - Not available");
  });

  test("feed links: webcal is accepted, junk is rejected, sources are named", () => {
    expect(normalizeFeedUrl("webcal://calendar.google.com/x.ics")).toBe("https://calendar.google.com/x.ics");
    expect(() => normalizeFeedUrl("not a link")).toThrow();
    expect(() => normalizeFeedUrl("ftp://x.com/a.ics")).toThrow();
    expect(sourceName("https://admin.booking.com/hotel/hoteladmin/ical.html?t=1")).toBe("Booking.com");
    expect(sourceName("https://www.airbnb.com/calendar/ical/1.ics?s=2")).toBe("Airbnb");
  });
});

describe("calendar import", () => {
  test("nights booked on Booking.com come off sale for phone callers", async () => {
    const room = lake(); // 2 cottages
    const feed = calendarFeeds.add(room.id, "", "https://admin.booking.com/hotel/hoteladmin/ical.html?t=abc");
    expect(feed.name).toBe("Booking.com");
    const ics = bookingCom([
      { uid: "r1", start: d(3), end: d(5) },
      { uid: "r2", start: d(4), end: d(6) },
      { uid: "old", start: d(-10), end: d(-8) }, // past: ignored
    ]);
    const r = await syncFeed(feed.id, fakeFetch(ics));
    expect(r).toMatchObject({ ok: true, events: 3, nights: 4 });

    // Night d(4): both cottages taken online → none left for the AI.
    expect(checkAvailability(pid, d(4), d(5)).find((x) => x.room_type_id === room.id)).toBeUndefined();
    // Night d(3): one left.
    expect(checkAvailability(pid, d(3), d(4)).find((x) => x.room_type_id === room.id)!.available_units).toBe(1);
    expect(occupancy(pid, d(3)).find((o) => o.room.id === room.id)).toMatchObject({ imported: 1, closed: 0, free: 1 });
    expect(() =>
      createHold({ propertyId: pid, roomTypeId: room.id, guestName: "Amina", guestPhone: "0712345678", checkIn: d(4), checkOut: d(5) }),
    ).toThrow();

    // A guest cancels on Booking.com: the next sync reopens the nights.
    await syncFeed(feed.id, fakeFetch(bookingCom([{ uid: "r1", start: d(3), end: d(5) }])));
    expect(checkAvailability(pid, d(5), d(6)).find((x) => x.room_type_id === room.id)!.available_units).toBe(2);
    expect(calendarFeeds.byId(feed.id)).toMatchObject({ last_status: "ok", events: 1, nights_blocked: 2 });

    // Removing the feed frees everything it blocked.
    calendarFeeds.remove(feed.id);
    expect(checkAvailability(pid, d(3), d(5)).find((x) => x.room_type_id === room.id)!.available_units).toBe(2);
  });

  test("a failed download keeps the last good blocks and records the error", async () => {
    const room = lake();
    const feed = calendarFeeds.add(room.id, "Airbnb", "https://www.airbnb.com/calendar/ical/1.ics");
    await syncFeed(feed.id, fakeFetch(bookingCom([{ uid: "r1", start: d(3), end: d(4) }])));
    const bad = await syncFeed(feed.id, fakeFetch("Service unavailable", 503));
    expect(bad.ok).toBe(false);
    expect(calendarFeeds.byId(feed.id)).toMatchObject({ last_status: "error", last_error: "HTTP 503" });
    expect(occupancy(pid, d(3)).find((o) => o.room.id === room.id)!.imported).toBe(1);
    const notIcs = await syncFeed(feed.id, fakeFetch("<html>login</html>"));
    expect(notIcs.error).toMatch(/not an iCal/);
  });

  test("flags nights sold both online and by phone", async () => {
    const room = lake();
    for (const name of ["Amina", "Brian"])
      confirmBooking(
        createHold({ propertyId: pid, roomTypeId: room.id, guestName: name, guestPhone: "0712345678", checkIn: d(7), checkOut: d(8) }).id,
      );
    const feed = calendarFeeds.add(room.id, "Airbnb", "https://www.airbnb.com/calendar/ical/1.ics");
    await syncFeed(feed.id, fakeFetch(bookingCom([{ uid: "x", start: d(7), end: d(8) }])));
    const c = conflicts(pid);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ date: d(7), taken: 3, units: 2, sources: "Airbnb" });
  });
});

describe("calendar export", () => {
  test("lists sold-out nights as blocked ranges", () => {
    const room = lake(); // 2 cottages
    for (const name of ["Amina", "Brian"])
      confirmBooking(
        createHold({ propertyId: pid, roomTypeId: room.id, guestName: name, guestPhone: "0712345678", checkIn: d(2), checkOut: d(4) }).id,
      );
    // Only one unit on d(10): not sold out, so not exported.
    confirmBooking(createHold({ propertyId: pid, roomTypeId: room.id, guestName: "C", guestPhone: "0712345678", checkIn: d(10), checkOut: d(11) }).id);
    const ics = buildIcs(properties.byId(pid)!, room);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain(`DTSTART;VALUE=DATE:${compact(d(2))}\r\nDTEND;VALUE=DATE:${compact(d(4))}`);
    expect(ics).not.toContain(compact(d(10)));
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    // What we export, a channel can import back unchanged.
    expect(parseIcs(ics).map((e) => [e.start, e.end])).toEqual([[d(2), d(4)]]);
  });

  test("private link serves the file; wrong or rotated tokens get 404", async () => {
    const room = lake();
    const token = calendarToken(pid);
    expect(calendarToken(pid)).toBe(token);
    expect(propertyForToken(token)!.id).toBe(pid);
    const ok = await app.fetch(new Request(`http://x/calendar/${token}/${room.id}.ics`));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toContain("text/calendar");
    expect(await ok.text()).toContain("BEGIN:VCALENDAR");
    expect((await app.fetch(new Request(`http://x/calendar/${"0".repeat(32)}/${room.id}.ics`))).status).toBe(404);
    const fresh = rotateCalendarToken(pid);
    expect(fresh).not.toBe(token);
    expect((await app.fetch(new Request(`http://x/calendar/${token}/${room.id}.ics`))).status).toBe(404);
  });
});
