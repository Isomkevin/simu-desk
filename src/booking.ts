// Booking engine: availability, quotes, holds, confirmation, changes and owner closures.
// Pure database logic so the voice agent, USSD menu, dashboard and tests all share one source of truth.
import { inTest } from "./lib/testscope";
import { config } from "./config";
import { db, nowIso, type Booking, type PaymentStatus, type RoomType } from "./db";
import { properties, roomTypes } from "./repo";
import { market } from "./lang/languages";
import { bookingRef, eachNight, isIsoDate, nightsBetween, normalizePhone, today } from "./lib/util";

export class BookingError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Bookings that occupy inventory: confirmed ones plus unexpired holds. */
const OCCUPYING = `(is_test = 0 AND (status = 'confirmed' OR (status = 'held' AND (hold_expires_at IS NULL OR hold_expires_at > $now))))`;

export function expireStaleHolds(): number {
  const r = db
    .query(`UPDATE bookings SET status = 'expired', updated_at = $now WHERE status = 'held' AND hold_expires_at <= $now`)
    .run({ now: nowIso() });
  return r.changes;
}

function unitsBooked(roomTypeId: number, night: string, excludeBookingId?: number): number {
  const row = db
    .query<{ n: number }, any>(
      `SELECT COALESCE(SUM(units), 0) AS n FROM bookings
       WHERE room_type_id = $rt AND check_in <= $night AND check_out > $night AND ${OCCUPYING}
       AND ($exclude IS NULL OR id != $exclude)`,
    )
    .get({ rt: roomTypeId, night, now: nowIso(), exclude: excludeBookingId ?? null });
  return row?.n ?? 0;
}

/** Units taken by other channels (Booking.com, Airbnb…) through imported calendars. */
function unitsImported(roomTypeId: number, night: string): number {
  const row = db
    .query<{ n: number }, any>("SELECT COUNT(*) AS n FROM calendar_blocks WHERE room_type_id = $rt AND date = $night")
    .get({ rt: roomTypeId, night });
  return row?.n ?? 0;
}

function unitsClosed(roomTypeId: number, night: string): number {
  const row = db
    .query<{ n: number }, any>("SELECT units_closed AS n FROM inventory_blocks WHERE room_type_id = $rt AND date = $night")
    .get({ rt: roomTypeId, night });
  return row?.n ?? 0;
}

export interface NightAvailability {
  date: string;
  free: number;
}

export interface RoomAvailability {
  room_type_id: number;
  name: string;
  description: string;
  capacity: number;
  price_per_night: number;
  /** Units free on every night of the stay. */
  available_units: number;
  nights: number;
  total_for_one_unit: number;
}

export function validateDates(checkIn: string, checkOut: string) {
  if (!isIsoDate(checkIn) || !isIsoDate(checkOut)) throw new BookingError("bad_dates", "Dates must be YYYY-MM-DD.");
  if (checkOut <= checkIn) throw new BookingError("bad_dates", "Check-out must be after check-in.");
  if (checkIn < today()) throw new BookingError("past_dates", "Check-in date is in the past.");
  if (nightsBetween(checkIn, checkOut) > 60) throw new BookingError("too_long", "Stays longer than 60 nights need the owner.");
}

export function roomAvailability(room: RoomType, checkIn: string, checkOut: string, excludeBookingId?: number): RoomAvailability {
  const nights = eachNight(checkIn, checkOut);
  const perNight = nights.map(
    (night) => room.total_units - unitsBooked(room.id, night, excludeBookingId) - unitsClosed(room.id, night) - unitsImported(room.id, night),
  );
  return {
    room_type_id: room.id,
    name: room.name,
    description: room.description,
    capacity: room.capacity,
    price_per_night: room.price_per_night,
    available_units: Math.max(0, Math.min(...perNight)),
    nights: nights.length,
    total_for_one_unit: room.price_per_night * nights.length,
  };
}

export function checkAvailability(propertyId: number, checkIn: string, checkOut: string, guests = 1): RoomAvailability[] {
  validateDates(checkIn, checkOut);
  expireStaleHolds();
  return roomTypes
    .forProperty(propertyId)
    .map((r) => roomAvailability(r, checkIn, checkOut))
    .filter((r) => r.available_units > 0 && r.capacity * r.available_units >= guests);
}

export interface HoldInput {
  propertyId: number;
  roomTypeId: number;
  guestName: string;
  guestPhone: string;
  checkIn: string;
  checkOut: string;
  guests?: number;
  units?: number;
  notes?: string;
  source?: string;
  callId?: number | null;
  depositPercent?: number;
}

/** Places a short hold on inventory. The guest confirms (DTMF "1" or verbally) to turn it into a booking. */
export function createHold(input: HoldInput): Booking {
  validateDates(input.checkIn, input.checkOut);
  expireStaleHolds();
  const room = roomTypes.byId(input.roomTypeId);
  if (!room || room.property_id !== input.propertyId) throw new BookingError("no_room", "That room type does not exist here.");
  const units = Math.max(1, Math.floor(input.units ?? 1));
  const guests = Math.max(1, Math.floor(input.guests ?? 1));
  if (guests > room.capacity * units)
    throw new BookingError("over_capacity", `${room.name} sleeps ${room.capacity} per room; ${guests} guests need more rooms.`);
  // Local numbers ("0788…") take the lodge's country code.
  const phone = normalizePhone(input.guestPhone, market(properties.byId(input.propertyId)?.country).dial);
  if (!phone) throw new BookingError("no_phone", "A phone number is needed for the booking.");
  if (!input.guestName?.trim()) throw new BookingError("no_name", "A guest name is needed for the booking.");

  const tx = db.transaction(() => {
    const avail = roomAvailability(room, input.checkIn, input.checkOut);
    if (avail.available_units < units)
      throw new BookingError("unavailable", `${room.name} is not available for all of those nights.`);
    const nights = nightsBetween(input.checkIn, input.checkOut);
    const total = room.price_per_night * nights * units;
    const deposit = Math.round((total * (input.depositPercent ?? 30)) / 100);
    const holdExpires = new Date(Date.now() + config.holdMinutes * 60_000).toISOString();
    let ref = bookingRef();
    while (db.query("SELECT 1 FROM bookings WHERE ref = ?").get(ref)) ref = bookingRef();
    const r = db
      .query(
        `INSERT INTO bookings (ref, property_id, room_type_id, guest_name, guest_phone, check_in, check_out, units, guests,
          nights, total, deposit, status, source, call_id, notes, hold_expires_at, created_at, updated_at, is_test)
         VALUES ($ref, $pid, $rt, $name, $phone, $in, $out, $units, $guests, $nights, $total, $deposit, 'held',
          $source, $call, $notes, $exp, $now, $now, $test)`,
      )
      .run({
        ref,
        pid: input.propertyId,
        rt: room.id,
        name: input.guestName.trim(),
        phone,
        in: input.checkIn,
        out: input.checkOut,
        units,
        guests,
        nights,
        total,
        deposit,
        source: input.source ?? "phone",
        call: input.callId ?? null,
        notes: input.notes ?? "",
        exp: holdExpires,
        now: nowIso(),
        test: inTest() || (input.callId ? !!db.query<{ t: number }, [number]>("SELECT is_test AS t FROM calls WHERE id = ?").get(input.callId)?.t : false) ? 1 : 0,
      });
    return getBooking(Number(r.lastInsertRowid))!;
  });
  return tx();
}

export function getBooking(id: number): Booking | null {
  return db.query<Booking, [number]>("SELECT * FROM bookings WHERE id = ?").get(id) ?? null;
}

export function getBookingByRef(ref: string): Booking | null {
  const clean = ref.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const normalized = clean.startsWith("SD") ? `SD-${clean.slice(2)}` : `SD-${clean}`;
  return db.query<Booking, [string]>("SELECT * FROM bookings WHERE ref = ?").get(normalized) ?? null;
}

export function bookingsForPhone(propertyId: number, phone: string): Booking[] {
  return db
    .query<Booking, [number, string, string, number]>(
      `SELECT * FROM bookings WHERE property_id = ? AND guest_phone = ? AND status IN ('confirmed','held') AND check_out >= ?
       AND is_test = ? ORDER BY check_in`,
    )
    // A test call finds its own test bookings; a real caller only real ones.
    .all(propertyId, normalizePhone(phone), today(), inTest() ? 1 : 0);
}

export function confirmBooking(id: number): Booking {
  expireStaleHolds();
  const b = getBooking(id);
  if (!b) throw new BookingError("not_found", "Booking not found.");
  if (b.status === "confirmed") return b;
  if (b.status !== "held") throw new BookingError("hold_lapsed", "The hold on that room has lapsed. Please check availability again.");
  db.query("UPDATE bookings SET status = 'confirmed', hold_expires_at = NULL, updated_at = ? WHERE id = ?").run(nowIso(), id);
  return getBooking(id)!;
}

export function cancelBooking(id: number, reason = ""): Booking {
  const b = getBooking(id);
  if (!b) throw new BookingError("not_found", "Booking not found.");
  if (b.status === "cancelled") return b;
  db.query("UPDATE bookings SET status = 'cancelled', notes = TRIM(notes || ' ' || ?), updated_at = ? WHERE id = ?").run(
    reason ? `Cancelled: ${reason}` : "Cancelled",
    nowIso(),
    id,
  );
  return getBooking(id)!;
}

export interface ChangeInput {
  checkIn?: string;
  checkOut?: string;
  roomTypeId?: number;
  guests?: number;
}

/** Moves a confirmed or held booking to new dates / room type if inventory allows. Re-prices the stay. */
export function changeBooking(id: number, change: ChangeInput, opts: { dryRun?: boolean } = {}): Booking {
  const b = getBooking(id);
  if (!b || (b.status !== "confirmed" && b.status !== "held")) throw new BookingError("not_found", "No active booking to change.");
  const checkIn = change.checkIn ?? b.check_in;
  const checkOut = change.checkOut ?? b.check_out;
  validateDates(checkIn, checkOut);
  const room = roomTypes.byId(change.roomTypeId ?? b.room_type_id);
  if (!room || room.property_id !== b.property_id) throw new BookingError("no_room", "That room type does not exist here.");
  const guests = change.guests ?? b.guests;
  if (guests > room.capacity * b.units) throw new BookingError("over_capacity", `${room.name} sleeps ${room.capacity} per room.`);
  const tx = db.transaction(() => {
    const avail = roomAvailability(room, checkIn, checkOut, b.id);
    if (avail.available_units < b.units) throw new BookingError("unavailable", `${room.name} is not free for those dates.`);
    const nights = nightsBetween(checkIn, checkOut);
    const total = room.price_per_night * nights * b.units;
    // A change waiting for the owner's OK: check it would go through, change nothing.
    if (opts.dryRun) return { ...b, check_in: checkIn, check_out: checkOut, room_type_id: room.id, guests, nights, total };
    db.query(
      `UPDATE bookings SET check_in = $in, check_out = $out, room_type_id = $rt, guests = $g, nights = $n, total = $t,
        notes = TRIM(notes || ' ' || $note), updated_at = $now WHERE id = $id`,
    ).run({
      in: checkIn,
      out: checkOut,
      rt: room.id,
      g: guests,
      n: nights,
      t: total,
      note: `Changed from ${b.check_in}→${b.check_out}.`,
      now: nowIso(),
      id,
    });
    return getBooking(id)!;
  });
  return tx();
}

export function setPayment(id: number, status: PaymentStatus, fields: { checkoutId?: string; receipt?: string; payLink?: string } = {}) {
  db.query(
    `UPDATE bookings SET payment_status = ?, mpesa_checkout_id = COALESCE(?, mpesa_checkout_id),
      mpesa_receipt = COALESCE(?, mpesa_receipt), pay_link = COALESCE(?, pay_link), updated_at = ? WHERE id = ?`,
  ).run(status, fields.checkoutId ?? null, fields.receipt ?? null, fields.payLink ?? null, nowIso(), id);
}

export function setBookingLanguage(id: number, lang: string) {
  db.query("UPDATE bookings SET language = ? WHERE id = ?").run(lang, id);
}

export function bookingByCheckoutId(checkoutId: string): Booking | null {
  return db.query<Booking, [string]>("SELECT * FROM bookings WHERE mpesa_checkout_id = ?").get(checkoutId) ?? null;
}

/** Owner closes (or reopens with units = 0) rooms for a night — e.g. from the USSD menu. */
export function setClosedUnits(roomTypeId: number, date: string, units: number) {
  const room = roomTypes.byId(roomTypeId);
  if (!room) throw new BookingError("no_room", "Room type not found.");
  const n = Math.max(0, Math.min(room.total_units, Math.floor(units)));
  if (n === 0) db.query("DELETE FROM inventory_blocks WHERE room_type_id = ? AND date = ?").run(roomTypeId, date);
  else
    db.query(
      `INSERT INTO inventory_blocks (room_type_id, date, units_closed) VALUES (?, ?, ?)
       ON CONFLICT(room_type_id, date) DO UPDATE SET units_closed = excluded.units_closed`,
    ).run(roomTypeId, date, n);
}

export function closedUnits(roomTypeId: number, date: string) {
  return unitsClosed(roomTypeId, date);
}

export function bookingsForProperty(propertyId: number, opts: { from?: string; limit?: number } = {}): Booking[] {
  return db
    .query<Booking, any>(
      `SELECT * FROM bookings WHERE property_id = $pid AND is_test = 0 AND ($from IS NULL OR check_out >= $from)
       ORDER BY CASE status WHEN 'held' THEN 0 WHEN 'confirmed' THEN 1 ELSE 2 END, check_in, id DESC LIMIT $limit`,
    )
    .all({ pid: propertyId, from: opts.from ?? null, limit: opts.limit ?? 200 });
}

export function arrivalsOn(propertyId: number, date: string): Booking[] {
  return db
    .query<Booking, [number, string]>(
      "SELECT * FROM bookings WHERE property_id = ? AND check_in = ? AND status = 'confirmed' AND is_test = 0 ORDER BY id",
    )
    .all(propertyId, date);
}

/** Nightly occupancy snapshot for the dashboard and USSD. */
export function occupancy(propertyId: number, date: string) {
  expireStaleHolds();
  return roomTypes.forProperty(propertyId).map((r) => occupancyForRoom(r, date));
}

/** One room type on one night: booked by Simu Desk, closed by the owner, taken on other channels, still free. */
export function occupancyForRoom(r: RoomType, date: string) {
  const booked = unitsBooked(r.id, date);
  const closed = unitsClosed(r.id, date);
  const imported = unitsImported(r.id, date);
  return { room: r, booked, closed, imported, free: Math.max(0, r.total_units - booked - closed - imported) };
}
