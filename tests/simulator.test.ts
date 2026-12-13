// Simulator: calls from the on-screen phone are tests. What they make (bookings, texts, owner alerts, to-dos)
// is real enough to watch but kept out of the lodge's records, stats and inventory, and can be cleared.
import { beforeEach, describe, expect, test } from "bun:test";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { calls, properties, roomTypes } from "../src/repo";
import { addDays, today } from "../src/lib/util";
import { executeTool, type AgentContext } from "../src/ai/tools";
import { bookingsForProperty, checkAvailability } from "../src/booking";
import { handlePaymentResult, sendOwnerCallSummary } from "../src/flows";
import { goLiveChecks } from "../src/web/data";
import { ownerTasks } from "../src/tasks";
import { clearTestData } from "../src/web/pages/simulator";
import { app } from "../src/app";
import { config } from "../src/config";

let pid: number;
let n = 0;
beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});

const call = (provider: "web-call" | "africastalking", phone = "+254712000111"): AgentContext => {
  const sessionId = `${provider}-${++n}`;
  calls.start(sessionId, pid, phone, provider, provider === "web-call" ? "web-call" : "turn");
  return { property: properties.byId(pid)!, sessionId, callerPhone: phone, channel: "realtime", lang: "en" };
};
const room = () => roomTypes.forProperty(pid)[0]!;
const book = async (c: AgentContext) => {
  const h = (await executeTool("hold_booking", { room_type_id: room().id, check_in: addDays(today(), 4), check_out: addDays(today(), 6), guests: 1, guest_name: "Test Guest" }, c)) as any;
  await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
  return h.booking_id as number;
};
const row = (sql: string, ...args: any[]) => db.query(sql).get(...args) as any;
const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };

describe("a call from the on-screen phone", () => {
  test("is a test, and so is everything it makes; none of it reaches the owner or the records", async () => {
    const c = call("web-call");
    expect(calls.isTest(c.sessionId)).toBe(true);
    const before = checkAvailability(pid, addDays(today(), 4), addDays(today(), 6)).find((r) => r.room_type_id === room().id)!.available_units;
    const id = await book(c);
    expect(row("SELECT is_test, status FROM bookings WHERE id = ?", id)).toEqual({ is_test: 1, status: "confirmed" });
    // The room is still for sale to real guests.
    expect(checkAvailability(pid, addDays(today(), 4), addDays(today(), 6)).find((r) => r.room_type_id === room().id)!.available_units).toBe(before);
    // Not in the bookings list, Today's lists or Messages
    expect(bookingsForProperty(pid).map((b) => b.id)).not.toContain(id);
    // Texts: the guest's went to the on-screen phone; the owner's alert wasn't sent.
    const msgs = db.query("SELECT to_phone, status, is_test FROM messages").all() as any[];
    expect(msgs.length).toBeGreaterThan(0);
    expect(msgs.every((m) => m.is_test === 1)).toBe(true);
    expect(msgs.filter((m) => m.to_phone === "+254722000111").every((m) => m.status === "test")).toBe(true);
    // Asking for the owner: kept with the test, not on To do.
    await executeTool("transfer_to_owner", { reason: "group booking" }, c);
    expect(ownerTasks.open(pid)).toHaveLength(0);
    expect(ownerTasks.tests(pid)).toHaveLength(1);
    // The deposit landing later is still part of the test.
    const b = row("SELECT * FROM bookings WHERE id = ?", id);
    expect(b.mpesa_checkout_id).toBeTruthy();
    {
      await handlePaymentResult({ checkoutRequestId: b.mpesa_checkout_id, resultCode: 0, resultDesc: "ok", receipt: "TEST1" } as any, true);
      expect(row("SELECT COUNT(*) AS n FROM messages WHERE is_test = 0").n).toBe(0);
    }
    // No call summary to the owner, and no ring-back.
    await sendOwnerCallSummary(c.sessionId, async () => "Test guest booked.");
    expect(row("SELECT COUNT(*) AS n FROM messages WHERE is_test = 0").n).toBe(0);
  });

  test("a real caller can't see test bookings; a test call can't see real ones", async () => {
    const t = call("web-call", "+254711000864");
    await book(t);
    const real = call("africastalking", "+254711000864");
    expect(await executeTool("find_my_booking", {}, real)).toMatchObject({ bookings: [] });
    const t2 = call("web-call", "+254711000864");
    expect(((await executeTool("find_my_booking", {}, t2)) as any).bookings).toHaveLength(1);
  });

  test("dashboard: kept off Bookings, Calls, To do and Messages; shown and cleared on the Simulator", async () => {
    const c = call("web-call");
    await book(c);
    await executeTool("transfer_to_owner", { reason: "wedding" }, c);
    const slug = properties.byId(pid)!.slug;
    const page = async (path: string) => (await app.request(`${path}?p=${slug}`, { headers: auth })).text();
    expect(await page("/dashboard/bookings")).not.toContain("Test Guest");
    expect(await page("/dashboard/requests")).not.toContain("wedding");
    expect(await page("/dashboard/messages")).not.toContain("Test Guest");
    expect(await page("/dashboard")).not.toContain("Test Guest");
    const sim = await page("/dashboard/simulator");
    expect(sim).toContain("Test Guest");
    expect(sim).toContain("Then call your real number once");
    expect(sim).toContain("Clear test data");
    // The go-live step is done, and the real-number step still waits for a real call.
    const checks = goLiveChecks(properties.byId(pid)!);
    expect(checks.find((x) => x.key === "try")!.done).toBe(true);
    expect(checks.find((x) => x.key === "callback")!.done).toBe(false);
    // Clear: tests go, real records stay.
    const realC = call("africastalking", "+254700000001");
    await book(realC);
    expect(clearTestData(pid)).toBeGreaterThan(0);
    expect(row("SELECT COUNT(*) AS n FROM bookings WHERE is_test = 1").n).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM calls WHERE is_test = 1").n).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM bookings WHERE is_test = 0").n).toBe(1);
    expect(await page("/dashboard/simulator")).toContain("No test calls yet");
  });
});
