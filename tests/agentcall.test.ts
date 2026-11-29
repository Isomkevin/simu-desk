// "Let the receptionist call": the owner asks the AI to call a guest. Guardrails, calling hours, what the AI is
// told, the outbound call itself, one retry then an SMS, and the dashboard buttons.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { config } from "../src/config";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { app } from "../src/app";
import { properties } from "../src/repo";
import { callContextForCallback, callbackRepo, requestAgentCallback, runDueCallbacks, withinCallingHours } from "../src/callbacks";
import * as g from "../src/governance";

const AT_NUMBER = "+254711082000";
const OWNER = "+254722000111";
const GUEST = "+254712345678";
const placed: Record<string, string>[] = [];
const sms: Record<string, string>[] = [];
let fakeAt: ReturnType<typeof Bun.serve>;
const saved = { ...config.at, gemini: config.ai.geminiApiKey, tz: config.timezone };

beforeAll(() => {
  fakeAt = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const f = Object.fromEntries((await req.formData()).entries()) as Record<string, string>;
      if (url.pathname === "/call") {
        placed.push(f);
        return Response.json({ entries: [{ phoneNumber: f.to, status: "Queued", sessionId: `ATVId_ac_${placed.length}` }], errorMessage: "None" });
      }
      sms.push(f);
      return Response.json({ SMSMessageData: { Recipients: [{ status: "Success", messageId: "x" }] } });
    },
  });
  Object.assign(config.at, { apiKey: "k", username: "lesom_AT", voiceApiBase: `http://127.0.0.1:${fakeAt.port}`, smsUrl: `http://127.0.0.1:${fakeAt.port}/sms` });
  config.ai.geminiApiKey = "";
  config.timezone = "Africa/Nairobi";
  process.env.CALL_HOURS = "0-24"; // tests run at any hour; calling hours have their own test
});
beforeEach(() => {
  resetDatabase(":memory:");
  seedDemo({ atNumber: AT_NUMBER, ownerPhone: OWNER });
  g._resetPrices();
  placed.length = 0;
  sms.length = 0;
});
afterAll(() => {
  Object.assign(config.at, { apiKey: saved.apiKey, username: saved.username, voiceApiBase: saved.voiceApiBase, smsUrl: saved.smsUrl });
  config.ai.geminiApiKey = saved.gemini;
  config.timezone = saved.tz;
  delete process.env.CALL_HOURS;
  fakeAt.stop(true);
});
const lodge = () => properties.all()[0]!;

test("guardrails: blocked number, duplicate, three a day, paused AI, used-up allowance, no AT", () => {
  g.saveLimits(lodge().id, { blocklist: ["+254799000111"] });
  expect(requestAgentCallback(lodge(), { phone: "+254799000111", purpose: "finish_booking", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("blocked") });
  expect(requestAgentCallback(lodge(), { phone: OWNER, purpose: "finish_booking", when: "now" }).ok).toBe(false);

  const first = requestAgentCallback(lodge(), { phone: "0712 345 678", purpose: "finish_booking", when: "now" });
  expect(first.ok).toBe(true);
  expect(requestAgentCallback(lodge(), { phone: GUEST, purpose: "answer_question", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("already going to call") });
  db.query("UPDATE callbacks SET status = 'answered'").run();
  expect(requestAgentCallback(lodge(), { phone: GUEST, purpose: "other", when: "now" }).ok).toBe(true);
  db.query("UPDATE callbacks SET status = 'answered'").run();
  expect(requestAgentCallback(lodge(), { phone: GUEST, purpose: "other", when: "now" }).ok).toBe(true);
  db.query("UPDATE callbacks SET status = 'answered'").run();
  expect(requestAgentCallback(lodge(), { phone: GUEST, purpose: "other", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("3 times") });

  process.env.AI_KILL_SWITCH = "1";
  expect(requestAgentCallback(lodge(), { phone: "+254712000002", purpose: "other", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("paused") });
  delete process.env.AI_KILL_SWITCH;

  g.saveLimits(lodge().id, { monthBudgetKes: 1, overBudget: "basic" });
  g.meter({ propertyId: lodge().id, category: "sms", item: "x", quantity: 1, unit: "s", costKes: 5 });
  expect(requestAgentCallback(lodge(), { phone: "+254712000002", purpose: "other", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("allowance") });
  g.saveLimits(lodge().id, { monthBudgetKes: 0 });

  const key = config.at.apiKey;
  config.at.apiKey = "";
  expect(requestAgentCallback(lodge(), { phone: "+254712000003", purpose: "other", when: "now" })).toMatchObject({ ok: false, error: expect.stringContaining("Africa's Talking") });
  config.at.apiKey = key;
});

test("calling hours: a late request waits for the morning; 'tomorrow morning' means 09:00 local", () => {
  process.env.CALL_HOURS = "8-20";
  const late = new Date("2026-12-01T19:30:00Z"); // 22:30 in Nairobi
  expect(withinCallingHours(late).toISOString()).toBe("2026-12-02T05:00:00.000Z"); // 08:00 Nairobi
  const ok = new Date("2026-12-01T08:15:00Z"); // 11:15 Nairobi
  expect(withinCallingHours(ok).toISOString()).toBe(ok.toISOString());
  const r = requestAgentCallback(lodge(), { phone: GUEST, purpose: "finish_booking", when: "morning" });
  expect(r.ok).toBe(true);
  if (r.ok) {
    const local = new Date(r.cb.scheduled_for).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" });
    expect(local).toBe("09:00");
  }
  process.env.CALL_HOURS = "0-24";
});

test("what the receptionist is told: purpose, the owner's note, last call, booking", () => {
  const b = db.query<any, []>("SELECT * FROM bookings LIMIT 1").get();
  db.query("INSERT INTO calls (session_id, property_id, caller, provider, mode, started_at, summary) VALUES ('prev', ?, ?, 'africastalking', 'turn', ?, 'Asked about the Garden Cottage for 2 nights')").run(lodge().id, GUEST, new Date().toISOString());
  const r = requestAgentCallback(lodge(), { phone: GUEST, purpose: "confirm_booking", note: "Offer late check-out at no charge.", when: "now", sourceSessionId: "prev", bookingId: b?.id ?? null });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const ctx = callContextForCallback(r.cb);
  expect(ctx).toContain("the lodge owner asked you to call");
  expect(ctx).toContain("Confirm the guest's booking");
  expect(ctx).toContain("Offer late check-out at no charge.");
  expect(ctx).toContain("never promise prices");
  expect(ctx).toContain("Garden Cottage for 2 nights");
  if (b) expect(ctx).toContain(b.ref);
});

test("the call: placed from the lodge number, 'is now a good time' greeting, one retry, then SMS to guest and owner", async () => {
  const r = requestAgentCallback(lodge(), { phone: GUEST, purpose: "finish_booking", when: "now" });
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  await runDueCallbacks();
  expect(placed.at(-1)).toMatchObject({ from: AT_NUMBER, to: GUEST, clientRequestId: r.cb.client_request_id });

  // Not answered → rescheduled 15 minutes later
  const post = (fields: Record<string, string>) =>
    app.request("/voice/africastalking", { method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  await post({ sessionId: "ATVId_none_1", isActive: "0", clientRequestId: r.cb.client_request_id, direction: "Outbound" });
  let cb = callbackRepo.byClientRequestId(r.cb.client_request_id)!;
  expect(cb.status).toBe("scheduled");
  expect(Date.parse(cb.scheduled_for) - Date.now()).toBeGreaterThan(14 * 60_000);

  // Second try answered → outreach greeting, call recorded as a ring-back
  db.query("UPDATE callbacks SET scheduled_for = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), cb.id);
  await runDueCallbacks();
  const xml = await (await post({ sessionId: "ATVId_ac_2", isActive: "1", direction: "Outbound", callerNumber: AT_NUMBER, destinationNumber: GUEST, clientRequestId: cb.client_request_id })).text();
  expect(xml).toContain("Is now a good time to talk?");
  const call = db.query<any, []>("SELECT * FROM calls WHERE session_id = 'ATVId_ac_2'").get();
  expect(call.origin).toBe("callback");
  expect(callbackRepo.byClientRequestId(cb.client_request_id)!.status).toBe("answered");

  // A different request that nobody answers twice → SMS to the guest and a note to the owner
  const r2 = requestAgentCallback(lodge(), { phone: "+254733000002", purpose: "answer_question", when: "now" });
  if (!r2.ok) throw new Error(r2.error);
  for (let i = 0; i < 2; i++) {
    db.query("UPDATE callbacks SET scheduled_for = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), r2.cb.id);
    await runDueCallbacks();
    await post({ sessionId: `ATVId_none_x${i}`, isActive: "0", clientRequestId: r2.cb.client_request_id, direction: "Outbound" });
  }
  cb = callbackRepo.byClientRequestId(r2.cb.client_request_id)!;
  expect(cb.status).toBe("no_answer");
  expect(cb.attempts).toBe(2);
  expect(sms.some((m) => m.to === "+254733000002" && m.message.includes("we tried to call you about your enquiry"))).toBe(true);
  expect(sms.some((m) => m.to === OWNER && m.message.includes("didn't answer the receptionist"))).toBe(true);
});

test("dashboard: button on the call page, schedule from the sheet, see it on Today, cancel", async () => {
  const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  db.query("INSERT INTO calls (session_id, property_id, caller, provider, mode, started_at) VALUES ('c-web', ?, ?, 'africastalking', 'turn', ?)").run(lodge().id, GUEST, new Date().toISOString());
  const id = db.query<{ id: number }, []>("SELECT id FROM calls WHERE session_id = 'c-web'").get()!.id;
  const page = await (await app.request(`/dashboard/calls/${id}?p=${lodge().slug}`, { headers: auth })).text();
  expect(page).toContain("Let the receptionist call");
  expect(page).toContain("What is the call for?");

  const res = await app.request(`/dashboard/agent-call?p=${lodge().slug}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ phone: GUEST, purpose: "finish_booking", note: "Garden Cottage is free", when: "30m", session: "c-web", back: `/dashboard/calls/${id}` }),
  });
  expect(res.status).toBe(302);
  expect(decodeURIComponent(res.headers.get("location")!.replace(/\+/g, " "))).toContain("The receptionist will call");
  const today = await (await app.request(`/dashboard?p=${lodge().slug}`, { headers: auth })).text();
  expect(today).toContain("Receptionist will call");
  expect(today).toContain("Garden Cottage is free");

  const cb = db.query<any, []>("SELECT * FROM callbacks WHERE kind = 'agent'").get();
  await app.request(`/dashboard/agent-call/${cb.id}/cancel?p=${lodge().slug}`, { method: "POST", headers: auth });
  expect(callbackRepo.byClientRequestId(cb.client_request_id)!.status).toBe("cancelled");
  // An open redirect target is ignored
  const evil = await app.request(`/dashboard/agent-call?p=${lodge().slug}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ phone: "+254700000123", purpose: "other", when: "now", back: "https://evil.example" }),
  });
  expect(evil.headers.get("location")).toStartWith("/dashboard");
});

test("Receptionist calls page: see what's coming, change it, call now, cancel, and clear the history", async () => {
  const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  const P = `?p=${lodge().slug}`;
  const form = (path: string, fields: Record<string, string>) =>
    app.request(path + P, { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
  const flash = (r: Response) => decodeURIComponent((r.headers.get("location") ?? "").replace(/\+/g, " "));

  // Empty page
  const old = await app.request(`/dashboard/receptionist-calls${P}`, { headers: auth });
  expect(old.headers.get("location")).toBe(`/dashboard/calls?p=${lodge().slug}&scope=outgoing`);
  let page = await (await app.request(`/dashboard/calls${P}&scope=outgoing`, { headers: auth })).text();
  expect(page).toContain("Guest calls");
  expect(page).toContain("Nothing scheduled");
  expect(page).toContain("New call");

  // New call at a chosen local time (tomorrow 15:30 Nairobi)
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi" }).format(new Date(Date.now() + 86400e3));
  let r = await form("/dashboard/agent-call", { phone: "0712 345 678", purpose: "answer_question", note: "Ask about the safari add-on", when: "at", at: `${tomorrow}T15:30`, back: "/dashboard/calls?scope=outgoing" });
  expect(flash(r)).toContain("The receptionist will call");
  const cb = db.query<any, []>("SELECT * FROM callbacks WHERE kind = 'agent'").get();
  expect(new Date(cb.scheduled_for).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" })).toBe("15:30");
  r = await form("/dashboard/agent-call", { phone: "+254733111222", purpose: "other", when: "at", at: "2020-01-01T10:00", back: "/dashboard/calls?scope=outgoing" });
  expect(flash(r)).toContain("already passed");

  page = await (await app.request(`/dashboard/calls${P}&scope=outgoing`, { headers: auth })).text();
  expect(page).toContain("Ask about the safari add-on");
  expect(page).toContain("Change the call to");

  // Change purpose, note and time
  r = await form(`/dashboard/receptionist-calls/${cb.id}`, { purpose: "finish_booking", note: "Offer the Lake View cottage", when: "at", at: `${tomorrow}T10:15` });
  expect(flash(r)).toContain("Saved");
  let row = db.query<any, [number]>("SELECT * FROM callbacks WHERE id = ?").get(cb.id);
  expect(row.purpose).toBe("finish_booking");
  expect(row.note).toBe("Offer the Lake View cottage");
  expect(new Date(row.scheduled_for).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" })).toBe("10:15");

  // Call now keeps the note
  r = await form(`/dashboard/receptionist-calls/${cb.id}`, { when: "now", only_time: "1" });
  row = db.query<any, [number]>("SELECT * FROM callbacks WHERE id = ?").get(cb.id);
  expect(Date.parse(row.scheduled_for)).toBeLessThanOrEqual(Date.now() + 1000);
  expect(row.note).toBe("Offer the Lake View cottage");

  // A pending call can't be removed, only cancelled; then it moves to Done and can be removed
  r = await form(`/dashboard/receptionist-calls/${cb.id}/delete`, {});
  expect(flash(r)).toContain("Cancel the call before removing it");
  await form(`/dashboard/agent-call/${cb.id}/cancel`, { back: "/dashboard/calls?scope=outgoing" });
  page = await (await app.request(`/dashboard/calls${P}&scope=outgoing`, { headers: auth })).text();
  expect(page).toContain("Cancelled");
  // A started call can't be changed
  r = await form(`/dashboard/receptionist-calls/${cb.id}`, { when: "now", only_time: "1" });
  expect(flash(r)).toContain("can't be changed");
  r = await form(`/dashboard/receptionist-calls/${cb.id}/delete`, {});
  expect(flash(r)).toContain("Removed");
  expect(db.query<any, [number]>("SELECT * FROM callbacks WHERE id = ?").get(cb.id)).toBeNull();
});
