// Read-only queries the dashboard needs beyond the booking engine. Nothing here changes data.
import { hasGeminiKey } from "../ai/keys";
import { detectLanguage } from "../lang/detect";
import { languageName } from "../lang/languages";
import { db, nowIso, type Booking, type CallRecord, type Property, type RoomType } from "../db";
import { calls, faqs, roomTypes } from "../repo";
import { closedUnits, expireStaleHolds } from "../booking";
import { addDays, eachNight, today } from "../lib/util";
import { config } from "../config";
import { calendarFeeds, conflicts } from "../integrations/calendar";
import { connections } from "../connections";
import { connectedMoney, MONEY_NAME, readyGateways } from "../payments/mobilemoney";
import { GATEWAY_NAME } from "../payments/gateways";
import { serverMpesaFor } from "../payments/payee";
import { lodgeMarket } from "../lang/settings";
import { callbackRepo } from "../callbacks";
import { sipStatus } from "../voice/sip/ua";

const ACTIVE = `is_test = 0 AND (status = 'confirmed' OR (status = 'held' AND (hold_expires_at IS NULL OR hold_expires_at > $now)))`;

/** Bookings occupying a room type on one night. */
export function bookingsOnNight(roomTypeId: number, night: string): Booking[] {
  return db
    .query<Booking, any>(`SELECT * FROM bookings WHERE room_type_id = $rt AND check_in <= $night AND check_out > $night AND ${ACTIVE} ORDER BY check_in`)
    .all({ rt: roomTypeId, night, now: nowIso() });
}

function importedOn(roomTypeId: number, night: string): { n: number; sources: string } {
  return (
    db
      .query<{ n: number; sources: string }, any>(
        `SELECT COUNT(*) AS n, COALESCE(group_concat(DISTINCT f.name), '') AS sources FROM calendar_blocks b JOIN calendar_feeds f ON f.id = b.feed_id
         WHERE b.room_type_id = $rt AND b.date = $night`,
      )
      .get({ rt: roomTypeId, night }) ?? { n: 0, sources: "" }
  );
}

export interface NightCell {
  date: string;
  confirmed: number;
  held: number;
  closed: number;
  other: number;
  otherSources: string;
  free: number;
  total: number;
  over: boolean;
}

/** One room type on one night, split the way the owner thinks about it. */
export function nightCell(room: RoomType, date: string): NightCell {
  const bs = bookingsOnNight(room.id, date);
  const confirmed = bs.filter((b) => b.status === "confirmed").reduce((s, b) => s + b.units, 0);
  const held = bs.filter((b) => b.status === "held").reduce((s, b) => s + b.units, 0);
  const closed = closedUnits(room.id, date);
  const imp = importedOn(room.id, date);
  const taken = confirmed + held + closed + imp.n;
  return {
    date,
    confirmed,
    held,
    closed,
    other: imp.n,
    otherSources: imp.sources,
    free: Math.max(0, room.total_units - taken),
    total: room.total_units,
    over: taken > room.total_units,
  };
}

export function grid(propertyId: number, from: string, days: number) {
  expireStaleHolds();
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
  return roomTypes.forProperty(propertyId).map((room) => ({ room, cells: dates.map((d) => nightCell(room, d)) }));
}

export const departuresOn = (propertyId: number, date: string) =>
  db
    .query<Booking, [number, string]>("SELECT * FROM bookings WHERE property_id = ? AND check_out = ? AND status = 'confirmed' AND is_test = 0 ORDER BY id")
    .all(propertyId, date);

export const arrivals = (propertyId: number, date: string) =>
  db
    .query<Booking, [number, string]>("SELECT * FROM bookings WHERE property_id = ? AND check_in = ? AND status IN ('confirmed','held') AND is_test = 0 ORDER BY id")
    .all(propertyId, date);

export const inHouse = (propertyId: number, date: string) =>
  db
    .query<Booking, [number, string, string]>(
      "SELECT * FROM bookings WHERE property_id = ? AND check_in < ? AND check_out > ? AND status = 'confirmed' AND is_test = 0 ORDER BY check_out",
    )
    .all(propertyId, date, date);

export function allBookings(propertyId: number, scope: "upcoming" | "past" | "all"): Booking[] {
  expireStaleHolds();
  const t = today();
  const where = scope === "upcoming" ? "AND check_out >= $t" : scope === "past" ? "AND check_out < $t" : "";
  const order = scope === "past" ? "check_in DESC" : "CASE status WHEN 'held' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, check_in, id DESC";
  return db.query<Booking, any>(`SELECT * FROM bookings WHERE property_id = $pid AND is_test = 0 ${where} ORDER BY ${order} LIMIT 500`).all({ pid: propertyId, t });
}

export const bookingCalls = (bookingId: number) =>
  db.query<CallRecord, [number, number]>("SELECT * FROM calls WHERE booking_id = ? OR id = (SELECT call_id FROM bookings WHERE id = ?) ORDER BY id").all(bookingId, bookingId);

export const messagesForPhone = (propertyId: number, phone: string, limit = 20) =>
  db
    .query<{ id: number; body: string; kind: string; status: string; created_at: string }, [number, string, number]>(
      "SELECT id, body, kind, status, created_at FROM messages WHERE property_id = ? AND to_phone = ? AND is_test = 0 ORDER BY id DESC LIMIT ?",
    )
    .all(propertyId, phone, limit);

export const allMessages = (propertyId: number, limit = 300) =>
  db
    .query<{ id: number; to_phone: string; body: string; kind: string; status: string; provider_ref: string; channel?: string; created_at: string }, [number, number]>(
      "SELECT * FROM messages WHERE property_id = ? AND is_test = 0 ORDER BY id DESC LIMIT ?",
    )
    .all(propertyId, limit);

export const bookingForCall = (call: CallRecord) =>
  call.booking_id ? (db.query<Booking, [number]>("SELECT * FROM bookings WHERE id = ?").get(call.booking_id) ?? null) : null;

export const bookingsCount = (roomTypeId: number) =>
  db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM bookings WHERE room_type_id = ?").get(roomTypeId)?.n ?? 0;

// ── Call interpretation (presentation only) ──
/** Languages heard from the guest: recorded by the call's language manager, else detected from the transcript. */
export function callLanguage(call: CallRecord): string {
  const recorded = (call.languages ?? "").split(",").filter(Boolean);
  if (recorded.length) return recorded.slice(0, 2).map(languageName).join(" & ");
  const counts = new Map<string, number>();
  for (const l of calls.transcript(call)) {
    if (l.role !== "guest" || l.text.startsWith("(")) continue;
    const d = detectLanguage(l.text);
    if (d.lang !== "und") counts.set(d.lang, (counts.get(d.lang) ?? 0) + 1);
    if (d.secondary) counts.set(d.secondary, (counts.get(d.secondary) ?? 0) + 0.5);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  return ranked.slice(0, 2).map(languageName).join(" & ");
}

/** Whether the summary says the owner should do something. */
export const needsFollowUp = (summary: string) =>
  !!summary && !/no follow[- ]?up/i.test(summary) && /(call(ing)? (them |the guest |him |her )?back|callback|follow[- ]?up|owner (must|should|to)|needs? (the owner|you)|asked for the owner|wants to speak|transfer)/i.test(summary);

export type CallOutcome = "live" | "booked" | "missed" | "follow" | "answered" | "silent";
export function callOutcome(call: CallRecord): CallOutcome {
  if (call.status === "active") return "live";
  if (call.booking_id) return "booked";
  if (!calls.guestSpoke(call)) return "silent";
  if (needsFollowUp(call.summary)) return "follow";
  return "answered";
}

// ── Readiness (go-live checklist and the knowledge meter) ──
export interface Check {
  key: string;
  done: boolean;
  title: string;
  detail: string;
  href?: string;
  action?: string;
  optional?: boolean;
}

export function knowledgeChecks(p: Property): Check[] {
  const rooms = roomTypes.forProperty(p.id);
  const qa = faqs.forProperty(p.id);
  return [
    { key: "about", done: p.description.trim().length >= 40, title: "Describe the lodge", detail: "A few sentences the receptionist uses when a guest asks what the place is like." },
    { key: "directions", done: p.directions.trim().length >= 20, title: "Directions", detail: `How guests find you. Also sent in every booking confirmation SMS${p.map_link ? ", with your map pin" : ". Add a map pin too"}.` },
    { key: "times", done: !!p.checkin_time && !!p.checkout_time, title: "Check-in and check-out times", detail: `Check-in from ${p.checkin_time || "?"}, check-out by ${p.checkout_time || "?"}.` },
    { key: "rooms", done: rooms.length > 0 && rooms.every((r) => r.description.trim().length >= 10), title: "Room descriptions", detail: rooms.length ? `${rooms.filter((r) => r.description.trim().length >= 10).length} of ${rooms.length} room types described.` : "No room types yet." },
    { key: "faqs", done: qa.length >= 3, title: "Common guest questions", detail: `${qa.length} answered. Meals, parking, pets, Wi-Fi and payment are the usual ones.` },
  ];
}

export function goLiveChecks(p: Property): Check[] {
  const rooms = roomTypes.forProperty(p.id);
  const sip = sipStatus();
  const realCalls = db
    .query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND provider != 'web-console' AND is_test = 0")
    .get(p.id)!.n;
  const consoleChats = db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND provider = 'web-console'").get(p.id)!.n;
  const simCalls = db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND is_test = 1").get(p.id)!.n;
  const k = knowledgeChecks(p);
  const kDone = k.filter((x) => x.done).length;
  return [
    { key: "lodge", done: !!p.name && !!p.location, title: "Lodge details", detail: p.location ? `${p.name}, ${p.location}.` : "Add where the lodge is so the receptionist can tell callers.", href: "/dashboard/settings", action: "Edit lodge details" },
    { key: "rooms", done: rooms.length > 0, title: "Rooms and nightly rates", detail: rooms.length ? `${rooms.length} room type${rooms.length === 1 ? "" : "s"}, ${rooms.reduce((s, r) => s + r.total_units, 0)} rooms in total.` : "Add at least one room type with a price.", href: "/dashboard/rooms", action: "Add rooms" },
    { key: "knowledge", done: kDone === k.length, title: "What the receptionist knows", detail: `${kDone} of ${k.length} essentials filled in.`, href: "/dashboard/knowledge", action: "Fill in the gaps" },
    { key: "owner", done: !!p.owner_phone, title: "Your phone number", detail: p.owner_phone ? `Booking alerts, call summaries and the USSD menu go to ${p.owner_phone}.` : "Needed for booking alerts, call summaries and the USSD menu.", href: "/dashboard/settings", action: "Add your number" },
    {
      key: "try",
      done: simCalls > 0 || consoleChats > 0 || realCalls > 0,
      title: "Test your receptionist",
      detail: simCalls
        ? `${simCalls} test call${simCalls === 1 ? "" : "s"} in the Simulator. They stay out of your bookings, texts and stats.`
        : "Call it from the on-screen phone in the Simulator before you connect a number: book a room, ask a question, try another language. Test calls stay out of your records.",
      href: "/dashboard/simulator",
      action: "Open the Simulator",
    },
    { key: "number", done: !!p.at_number, title: "Simu Desk phone number", detail: p.at_number ? `Guests call ${p.at_number}.` : "The Africa's Talking number guests will call.", href: "/dashboard/receptionist", action: "Add the number" },
    { key: "at", done: !!config.at.apiKey, title: "Africa's Talking account", detail: config.at.apiKey ? `Connected as ${config.at.username}. Calls, SMS and USSD are live.` : "Add AT_USERNAME and AT_API_KEY to the server settings. Until then, text messages are only logged here.", href: "/dashboard/integrations", action: "See how" },
    { key: "ai", done: hasGeminiKey(), title: "Gemini AI key", detail: hasGeminiKey() ? "The receptionist's voice and understanding are switched on." : "Add GEMINI_API_KEY to the server settings so the receptionist can understand callers.", href: "/dashboard/integrations", action: "See how" },
    { key: "callback", done: realCalls > 0, title: "Point your number at Simu Desk and call it once", detail: realCalls ? `${realCalls} call${realCalls === 1 ? "" : "s"} received so far. The voice link is working.` : "Paste the voice link into Africa's Talking, then call your real number once from your own phone: real texts, M-Pesa prompts and phone-line sound can only be checked on a real call.", href: "/dashboard/settings#links", action: "Get the links" },
    ...(lodgeMarket(p).autoDeposit === "mpesa"
      ? [
          {
            key: "mpesa",
            done: connections.ready(p.id, "mpesa") || serverMpesaFor(p) === "live",
            title: "M-Pesa deposits",
            detail: connections.ready(p.id, "mpesa")
              ? "Your till or paybill is connected. Deposits go straight to it."
              : serverMpesaFor(p) === "live"
                ? `Live Daraja (${config.mpesa.environment}) on this server's account, which belongs to your business.`
                : serverMpesaFor(p) === "demo"
                  ? "Demo mode: deposits are simulated. Connect your own till or paybill to collect real money."
                  : "Optional. Connect your own till or paybill so deposits are requested automatically. Until then you collect them yourself.",
            href: "/dashboard/integrations#lodge-connections",
            action: "Connect M-Pesa",
            optional: true,
          },
        ]
      : lodgeMarket(p).connectable.length
        ? [
            {
              key: "mpesa",
              done: connectedMoney(p).length > 0,
              title: "Mobile-money deposits",
              detail: connectedMoney(p).length
                ? `${readyGateways(p).length ? `${readyGateways(p).map((g) => GATEWAY_NAME[g]).join(" and ")} connected. ` : `${connectedMoney(p).map((k) => MONEY_NAME[k]).join(" and ")} connected. `}Guests get a payment request on their phone${readyGateways(p).includes("irembopay") ? ", or a payment link if they can't" : ""}.`
                : `Optional. Connect your ${lodgeMarket(p).connectable.map((k) => MONEY_NAME[k]).join(" or ")} merchant account${lodgeMarket(p).gateways.length ? `, or ${lodgeMarket(p).gateways.map((g) => GATEWAY_NAME[g]).join(" or ")}` : ""}, so deposits are requested automatically.`,
              href: "/dashboard/integrations#lodge-connections",
              action: "Connect",
              optional: true,
            },
          ]
        : []),
    {
      key: "whatsapp",
      done: connections.get(p.id, "whatsapp")?.status === "ok",
      title: "WhatsApp calls",
      detail: connections.get(p.id, "whatsapp")?.status === "ok" ? "Guests can call the receptionist from your WhatsApp chat." : "Optional. Let guests call the receptionist from WhatsApp, for free.",
      href: "/dashboard/integrations#lodge-connections",
      action: "Set up",
      optional: true,
    },
    { key: "voice", done: !!sip?.registered, title: "Realtime voice", detail: sip?.registered ? `Natural back-and-forth conversation through ${sip.address}.` : "Optional. With the Africa's Talking SIP login the receptionist talks naturally instead of turn by turn.", href: "/dashboard/receptionist", action: "Learn more", optional: true },
    { key: "missed", done: !!p.forwarding_enabled, title: "Catch missed calls on your own phone", detail: p.forwarding_enabled ? "Calls you don't answer go to the receptionist." : "Optional. Forward calls you can't answer to Simu Desk with a few dial codes.", href: "/dashboard/receptionist#missed", action: "Set it up", optional: true },
    { key: "channels", done: calendarFeeds.forProperty(p.id).length > 0, title: "Sync Booking.com or Airbnb", detail: "Optional. Keeps every channel in step so no night is sold twice.", href: "/dashboard/integrations", action: "Connect a calendar", optional: true },
  ];
}

export interface Attention {
  tone: "warn" | "bad" | "info";
  icon: string;
  title: string;
  text: string;
  actions: string;
}

export { conflicts, callbackRepo, calendarFeeds };
export const feedErrors = (propertyId: number) => calendarFeeds.forProperty(propertyId).filter((f) => f.last_status === "error");
export const heldBookings = (propertyId: number) =>
  db.query<Booking, any>(`SELECT * FROM bookings WHERE property_id = $pid AND is_test = 0 AND status = 'held' AND (hold_expires_at IS NULL OR hold_expires_at > $now) ORDER BY id`).all({ pid: propertyId, now: nowIso() });
export const failedDeposits = (propertyId: number) =>
  db.query<Booking, [number, string]>("SELECT * FROM bookings WHERE property_id = ? AND is_test = 0 AND status = 'confirmed' AND payment_status = 'failed' AND check_out >= ? ORDER BY check_in").all(propertyId, today());
export const nightsOf = eachNight;
