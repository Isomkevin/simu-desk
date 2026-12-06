// A Kenyan lodge, a Rwandan lodge and an empty one, with bookings, calls, a WhatsApp chat and connections, for
// rendering every lodge-dashboard page (tests/i18n.test.ts, scripts/i18n-extract.ts). Call after resetDatabase.
import { createHold, setPayment } from "../../src/booking";
import { connections } from "../../src/connections";
import { db } from "../../src/db";
import { finalizeBooking } from "../../src/flows";
import { addDays, today } from "../../src/lib/util";
import { calls, properties, roomTypes } from "../../src/repo";
import { seedDemo } from "../../src/seed";

export const PAGES = [
  "/dashboard",
  "/dashboard/bookings",
  "/dashboard/bookings?f=upcoming",
  "/dashboard/calendar",
  "/dashboard/calls",
  "/dashboard/calls?f=missed",
  "/dashboard/console",
  "/dashboard/integrations",
  "/dashboard/knowledge",
  "/dashboard/languages",
  "/dashboard/messages",
  "/dashboard/receptionist",
  "/dashboard/receptionist-calls",
  "/dashboard/rooms",
  "/dashboard/settings",
  "/dashboard/setup",
  "/dashboard/spend",
];

export async function seedLodges(): Promise<{ ke: number; rw: number; empty: number }> {
  const ke = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  const { id: _i, created_at: _c, ...rest } = properties.byId(ke)! as any;
  const rw = properties.create({ ...rest, name: "Kigali Hills Lodge", slug: "kigali-hills", at_number: "+250788100200", owner_phone: "+250788100111", ical_token: "", currency: "RWF" });
  db.query("UPDATE properties SET country = 'RW', languages = 'rw,en,fr' WHERE id = ?").run(rw);
  const empty = properties.create({ ...rest, name: "Empty Lodge", slug: "empty-lodge", at_number: "", owner_phone: "", location: "", description: "", directions: "", ical_token: "" });
  for (const r of roomTypes.forProperty(ke)) roomTypes.create({ property_id: rw, name: r.name, description: r.description, capacity: r.capacity, price_per_night: r.price_per_night, total_units: r.total_units });
  for (const pid of [ke, rw]) {
    const room = roomTypes.forProperty(pid)[0]!;
    for (let i = 0; i < 4; i++) {
      const b = createHold({ propertyId: pid, roomTypeId: room.id, guestName: `Guest${i} Name`, guestPhone: pid === ke ? "+254712345678" : "+250788123456", checkIn: addDays(today(), i * 3), checkOut: addDays(today(), i * 3 + 2), guests: 2 });
      if (i < 3) await finalizeBooking(b.id);
      if (i === 1) setPayment(b.id, "paid", { receipt: "QWE123" });
    }
    calls.start(`s-${pid}-1`, pid, "+254712345678", "africastalking", "turn");
    calls.appendLine(`s-${pid}-1`, "guest", "Habari, nataka chumba");
    calls.appendLine(`s-${pid}-1`, "agent", "Karibu!");
    calls.setSummary(`s-${pid}-1`, "Guest asked for a room.");
    calls.end(`s-${pid}-1`, { status: "completed", duration: 95 });
    calls.start(`wa-${pid}`, pid, "+4915112345678", "whatsapp", "chat", "whatsapp");
    calls.appendLine(`wa-${pid}`, "guest", "Hallo");
    calls.appendLine(`wa-${pid}`, "system", "Guest, in English: Hello");
  }
  await connections.save(rw, "mtn_momo", { environment: "sandbox", apiUser: "u" }, { apiKey: "k", subscriptionKey: "s" });
  connections.setStatus(rw, "mtn_momo", "ok");
  await connections.save(rw, "irembopay", { environment: "sandbox", accountIdentifier: "PI-1", productCode: "PC-1" }, { secretKey: "x" });
  connections.setStatus(rw, "irembopay", "ok");
  await connections.save(rw, "airtel_money", { environment: "uat", clientId: "c" }, { clientSecret: "x" });
  connections.setStatus(rw, "airtel_money", "error", "bad key");
  await connections.save(rw, "whatsapp", { number: "+250788100200", phoneNumberId: "123456789" }, { accessToken: "EAAG" });
  connections.setStatus(rw, "whatsapp", "ok");
  await connections.save(ke, "mpesa", { environment: "sandbox", type: "till", shortcode: "174379", till: "5123456" }, { consumerKey: "a", consumerSecret: "b", passkey: "c" });
  return { ke, rw, empty };
}

/** Every page to render for one lodge: the list pages, each booking and each call. */
export function pagesFor(pid: number): string[] {
  const slug = properties.byId(pid)!.slug;
  const q = (p: string) => `${p}${p.includes("?") ? "&" : "?"}p=${slug}`;
  const bookings = db.query<{ id: number }, [number]>("SELECT id FROM bookings WHERE property_id = ?").all(pid).map((b) => `/dashboard/bookings/${b.id}`);
  const callPages = calls.recent(pid, 10).map((c) => `/dashboard/calls/${c.id}`);
  return [...PAGES, ...bookings, ...callPages].map(q);
}
