// Recordings book the same cottage every take: cancel the bookings earlier takes made, so the room is free again.
// Only touches bookings made by the scripted guests of the recordings (their names), never anyone else's.
import { Database } from "bun:sqlite";
import { join } from "node:path";

export function resetDemoBookings(names = ["Achieng", "Otieno", "Otiano", "Otiena", "Chiang", "Acheng"]) {
  const file = process.env.DB_PATH || join(import.meta.dir, "..", "..", "data", "simu-desk.sqlite");
  const db = new Database(file);
  const where = names.map(() => "guest_name LIKE ?").join(" OR ");
  const r = db.query(`UPDATE bookings SET status = 'cancelled' WHERE status IN ('confirmed','held','pending') AND (${where})`).run(...names.map((n) => `%${n}%`));
  db.close();
  let n = r.changes;
  // RESET_DEMO_ALL=1 (a demo database only): also free every upcoming phone booking, whatever name was heard
  if (process.env.RESET_DEMO_ALL === "1") {
    const today = new Date().toISOString().slice(0, 10);
    const db2 = new Database(file);
    n += db2.query("UPDATE bookings SET status = 'cancelled' WHERE status IN ('confirmed','held') AND source = 'phone' AND check_in >= ?").run(today).changes;
    db2.close();
  }
  if (n) console.log(`Freed ${n} booking(s) from earlier takes`);
}
