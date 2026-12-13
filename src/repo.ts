// Small data-access layer for properties, FAQs and call records.
import { inTest, TEST_PROVIDERS } from "./lib/testscope";
import { db, nowIso, type CallRecord, type Faq, type Property, type RoomType, type TranscriptLine } from "./db";
import { normalizePhone } from "./lib/util";

export const properties = {
  all: () => db.query<Property, []>("SELECT * FROM properties ORDER BY id").all(),
  byId: (id: number) => db.query<Property, [number]>("SELECT * FROM properties WHERE id = ?").get(id) ?? null,
  bySlug: (slug: string) => db.query<Property, [string]>("SELECT * FROM properties WHERE slug = ?").get(slug) ?? null,
  /** Exact match on the lodge's phone number. */
  byNumber(number: string): Property | null {
    const n = normalizePhone(number);
    return n ? (db.query<Property, [string]>("SELECT * FROM properties WHERE at_number = ?").get(n) ?? null) : null;
  },
  /** Finds the lodge a call was made to. Falls back to the first property so a single-lodge install always answers. */
  forNumber(number: string): Property | null {
    const n = normalizePhone(number);
    if (n) {
      const hit = db.query<Property, [string]>("SELECT * FROM properties WHERE at_number = ?").get(n);
      if (hit) return hit;
    }
    return db.query<Property, []>("SELECT * FROM properties ORDER BY id LIMIT 1").get() ?? null;
  },
  forOwner(phone: string): Property[] {
    return db.query<Property, [string]>("SELECT * FROM properties WHERE owner_phone = ? ORDER BY id").all(normalizePhone(phone));
  },
  update(id: number, patch: Partial<Omit<Property, "id" | "created_at">>) {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    const sets = keys.map((k) => `${k} = $${k}`).join(", ");
    const params: Record<string, string | number> = { id };
    for (const k of keys) params[k] = patch[k] as string | number;
    db.query(`UPDATE properties SET ${sets} WHERE id = $id`).run(params);
  },
  create(
    p: Omit<Property, "id" | "created_at" | "forwarding_enabled" | "ring_seconds" | "auto_callback"> &
      Partial<Pick<Property, "forwarding_enabled" | "ring_seconds" | "auto_callback">>,
  ): number {
    const r = db
      .query(
        `INSERT INTO properties (name, slug, at_number, owner_name, owner_phone, location, description, directions,
          checkin_time, checkout_time, deposit_percent, currency, ai_enabled, forwarding_enabled, ring_seconds, auto_callback)
         VALUES ($name, $slug, $at_number, $owner_name, $owner_phone, $location, $description, $directions,
          $checkin_time, $checkout_time, $deposit_percent, $currency, $ai_enabled, $forwarding_enabled, $ring_seconds, $auto_callback)`,
      )
      .run({ forwarding_enabled: 0, ring_seconds: 20, auto_callback: 1, ...p });
    return Number(r.lastInsertRowid);
  },
};

export const roomTypes = {
  forProperty: (propertyId: number) =>
    db.query<RoomType, [number]>("SELECT * FROM room_types WHERE property_id = ? ORDER BY price_per_night").all(propertyId),
  byId: (id: number) => db.query<RoomType, [number]>("SELECT * FROM room_types WHERE id = ?").get(id) ?? null,
  create(r: Omit<RoomType, "id">): number {
    const res = db
      .query(
        `INSERT INTO room_types (property_id, name, description, capacity, price_per_night, total_units)
         VALUES ($property_id, $name, $description, $capacity, $price_per_night, $total_units)`,
      )
      .run({ ...r });
    return Number(res.lastInsertRowid);
  },
  update(id: number, patch: Partial<Omit<RoomType, "id" | "property_id">>) {
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    const params: Record<string, string | number> = { id };
    for (const k of keys) params[k] = patch[k] as string | number;
    db.query(`UPDATE room_types SET ${keys.map((k) => `${k} = $${k}`).join(", ")} WHERE id = $id`).run(params);
  },
  remove: (id: number) => db.query("DELETE FROM room_types WHERE id = ?").run(id),
};

export const faqs = {
  forProperty: (propertyId: number) =>
    db.query<Faq, [number]>("SELECT * FROM faqs WHERE property_id = ? ORDER BY id").all(propertyId),
  create: (propertyId: number, question: string, answer: string) =>
    db.query("INSERT INTO faqs (property_id, question, answer) VALUES (?, ?, ?)").run(propertyId, question, answer),
  remove: (id: number) => db.query("DELETE FROM faqs WHERE id = ?").run(id),
};

export const calls = {
  bySession: (sessionId: string) =>
    db.query<CallRecord, [string]>("SELECT * FROM calls WHERE session_id = ?").get(sessionId) ?? null,
  byId: (id: number) => db.query<CallRecord, [number]>("SELECT * FROM calls WHERE id = ?").get(id) ?? null,
  /** Real calls, newest first (Simulator test calls are listed with tests: `tests`). */
  recent: (propertyId: number, limit = 50) =>
    db
      .query<CallRecord, [number, number]>("SELECT * FROM calls WHERE property_id = ? AND is_test = 0 ORDER BY id DESC LIMIT ?")
      .all(propertyId, limit),
  /** Simulator test calls, newest first. */
  tests: (propertyId: number, limit = 50) =>
    db
      .query<CallRecord, [number, number]>("SELECT * FROM calls WHERE property_id = ? AND is_test = 1 ORDER BY id DESC LIMIT ?")
      .all(propertyId, limit),
  markTest: (sessionId: string) => db.query("UPDATE calls SET is_test = 1 WHERE session_id = ?").run(sessionId),
  isTest: (sessionId: string) => !!db.query<{ t: number }, [string]>("SELECT is_test AS t FROM calls WHERE session_id = ?").get(sessionId)?.t,
  /** The most recent call from this number to this lodge. */
  lastFrom: (propertyId: number, phone: string) =>
    db
      .query<CallRecord, [number, string]>("SELECT * FROM calls WHERE property_id = ? AND caller = ? ORDER BY started_at DESC, id DESC LIMIT 1")
      .get(propertyId, normalizePhone(phone)) ?? null,
  start(sessionId: string, propertyId: number, caller: string, provider: string, mode: string, origin = "inbound"): CallRecord {
    const existing = calls.bySession(sessionId);
    if (existing) return existing;
    db.query(
      "INSERT INTO calls (session_id, property_id, caller, provider, mode, started_at, origin, is_test) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(sessionId, propertyId, normalizePhone(caller), provider, mode, nowIso(), origin, TEST_PROVIDERS.has(provider) || inTest() ? 1 : 0);
    return calls.bySession(sessionId)!;
  },
  transcript(call: CallRecord): TranscriptLine[] {
    try {
      return JSON.parse(call.transcript) as TranscriptLine[];
    } catch {
      return [];
    }
  },
  appendLine(sessionId: string, role: TranscriptLine["role"], text: string) {
    const call = calls.bySession(sessionId);
    if (!call || !text.trim()) return;
    const lines = calls.transcript(call);
    lines.push({ role, text: text.trim(), at: nowIso() });
    db.query("UPDATE calls SET transcript = ? WHERE id = ?").run(JSON.stringify(lines), call.id);
  },
  /** Did the guest say anything on this call? */
  guestSpoke(call: CallRecord): boolean {
    return calls.transcript(call).some((l) => l.role === "guest");
  },
  /** Most recent call from/to this guest at this lodge (for callback de-duplication). */
  lastForGuest: (propertyId: number, phone: string) =>
    db
      .query<CallRecord, [number, string]>("SELECT * FROM calls WHERE property_id = ? AND caller = ? ORDER BY id DESC LIMIT 1")
      .get(propertyId, normalizePhone(phone)) ?? null,
  setMode: (sessionId: string, mode: string) => db.query("UPDATE calls SET mode = ? WHERE session_id = ?").run(mode, sessionId),
  linkBooking: (sessionId: string, bookingId: number) =>
    db.query("UPDATE calls SET booking_id = ? WHERE session_id = ?").run(bookingId, sessionId),
  end(sessionId: string, info: { duration?: number; cost?: string; status?: string }) {
    db.query(
      "UPDATE calls SET ended_at = COALESCE(ended_at, ?), duration_seconds = COALESCE(?, duration_seconds), cost = COALESCE(?, cost), status = ? WHERE session_id = ?",
    ).run(nowIso(), info.duration ?? null, info.cost ?? null, info.status ?? "completed", sessionId);
  },
  setEngineStats: (sessionId: string, s: { engine: string; firstAudioMs: number | null; toolCalls: number; toolErrors: number }) =>
    db
      .query("UPDATE calls SET engine = ?, first_audio_ms = ?, tool_calls = ?, tool_errors = ? WHERE session_id = ?")
      .run(s.engine, s.firstAudioMs, s.toolCalls, s.toolErrors, sessionId),
  setSummary: (sessionId: string, summary: string) =>
    db.query("UPDATE calls SET summary = ? WHERE session_id = ?").run(summary, sessionId),
  /** Languages the guest used, most used first. */
  setLanguages: (sessionId: string, langs: string[]) =>
    db.query("UPDATE calls SET languages = ? WHERE session_id = ?").run(langs.join(","), sessionId),
};
