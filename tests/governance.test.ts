// Cost guardrails: metering, budgets and alerts, who gets the AI, in-call limits, and the call flow.
import { afterEach, beforeEach, expect, test } from "bun:test";

const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties, calls } = await import("../src/repo");
const g = await import("../src/governance");

let p: ReturnType<typeof properties.all>[number];
beforeEach(() => {
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  p = properties.all()[0]!;
  g._resetPrices();
});
afterEach(() => {
  for (const k of ["AI_KILL_SWITCH", "SERVER_BUDGET_MONTH_KES", "COST_PRICES", "MAX_CALL_MINUTES_CEILING"]) delete process.env[k];
  g._resetPrices();
});
const fresh = () => properties.byId(p.id)!;

test("metering: voice minutes, tokens, speech, SMS and Africa's Talking's reported cost", () => {
  g.meterVoiceMinutes(p.id, "s1", "openai", 120); // 2 min × $0.18 × 129
  g.withUsage({ propertyId: p.id, sessionId: "s1" }, () => {
    g.meterTextTokens("gemini-x", 1_000_000, 0); // $0.30
    g.meterTts(1000); // $0.02
  });
  g.meterSms(p.id, "x".repeat(200), "owner-alert"); // 2 segments × 0.8
  g.meterTelco(p.id, "s1", "KES 3.5000", 90);
  g.meterTelco(p.id, "s2", "", 120); // estimate 2 × 1.5
  const by = Object.fromEntries(g.spendBreakdown(p.id, "2000-01-01").map((r) => [r.category, Math.round(r.cost * 100) / 100]));
  expect(by.ai_voice).toBeCloseTo(46.44, 1);
  expect(by.ai_text).toBeCloseTo(38.7, 1);
  expect(by.tts).toBeCloseTo(2.58, 1);
  expect(by.sms).toBeCloseTo(1.6, 2);
  expect(by.telco).toBeCloseTo(6.5, 2);
  expect(g.callCost("s1")).toBeCloseTo(46.44 + 38.7 + 2.58 + 3.5, 0);
});

test("prices can be overridden with COST_PRICES (partial JSON)", () => {
  process.env.COST_PRICES = JSON.stringify({ usdToKes: 100, voiceUsdPerMin: { gemini: 0.5 } });
  g._resetPrices();
  g.meterVoiceMinutes(p.id, "s", "gemini", 60);
  expect(g.spentKes(p.id, "2000-01-01")).toBeCloseTo(50, 5);
  expect(g.prices().voiceUsdPerMin.openai).toBe(0.18);
});

test("budget alerts: one SMS per threshold per month, the right words at 100%", async () => {
  g.saveLimits(p.id, { monthBudgetKes: 100, overBudget: "message" });
  g.meter({ propertyId: p.id, category: "ai_voice", item: "gemini", quantity: 1, unit: "s", costKes: 85 });
  expect(await g.checkAlerts(p.id)).toEqual(["month:50", "month:80"]);
  expect(await g.checkAlerts(p.id)).toEqual([]);
  g.meter({ propertyId: p.id, category: "ai_voice", item: "gemini", quantity: 1, unit: "s", costKes: 20 });
  expect(await g.checkAlerts(p.id)).toEqual(["month:100"]);
  const sms = dbm.db.query<any, []>("SELECT body FROM messages WHERE kind = 'budget-alert' ORDER BY id").all();
  expect(sms.length).toBe(3);
  expect(sms[2].body).toContain("leave a message");
  expect(g.budgetState(fresh()).lodgeOver).toBe(true);
});

test("admission: blocklist, calls per caller, simultaneous calls, budget modes, kill switch", () => {
  g.saveLimits(p.id, { blocklist: ["0799 000 111"], maxCallsPerCaller: 2, maxConcurrent: 1 });
  expect(g.admitCall(fresh(), "+254799000111").decision).toBe("reject");
  expect(g.admitCall(fresh(), "+254712345678").decision).toBe("ai");

  calls.start("c1", p.id, "+254712345678", "africastalking", "turn");
  calls.end("c1", {});
  calls.start("c2", p.id, "+254712345678", "africastalking", "turn");
  calls.end("c2", {});
  const third = g.admitCall(fresh(), "+254712345678");
  expect(third.decision).toBe("message");
  expect(third.reason).toContain("2 calls");
  expect(g.admitCall(fresh(), "+254712345678", { ringBack: true }).decision).toBe("ai");

  calls.start("live", p.id, "+254700000001", "africastalking", "realtime-sip");
  const busy = g.admitCall(fresh(), "+254700000002");
  expect(busy.reason).toContain("already in progress");
  expect(busy.decision).toBe(fresh().forwarding_enabled ? "message" : "forward"); // never dial a phone that forwards back to us
  calls.end("live", {});

  g.saveLimits(p.id, { maxCallsPerCaller: 0, maxConcurrent: 0, monthBudgetKes: 10, overBudget: "basic" });
  g.meter({ propertyId: p.id, category: "ai_voice", item: "gemini", quantity: 1, unit: "s", costKes: 11 });
  expect(g.admitCall(fresh(), "+254700000003")).toEqual({ decision: "basic", reason: "this month's AI budget is used up" });
  g.saveLimits(p.id, { overBudget: "alert" });
  expect(g.admitCall(fresh(), "+254700000003").decision).toBe("ai");

  g.saveLimits(p.id, { monthBudgetKes: 0 });
  process.env.SERVER_BUDGET_MONTH_KES = "5";
  g.saveLimits(p.id, { overBudget: "message" });
  expect(g.admitCall(fresh(), "+254700000003").reason).toContain("server");
  delete process.env.SERVER_BUDGET_MONTH_KES;

  process.env.AI_KILL_SWITCH = "1";
  expect(g.admitCall(fresh(), "+254700000003").reason).toContain("AI_KILL_SWITCH");
});

test("ring-backs: one per number per day, none over budget", async () => {
  const { scheduleCallback } = await import("../src/callbacks");
  expect(scheduleCallback(p.id, "+254712000001", "test")).not.toBeNull();
  // Outside the spam window but still today (EAT): 3 hours ago, or just after midnight when it's earlier than 03:00.
  const earlier = Math.max(Date.parse(g.periodStart("day")) + 60e3, Date.now() - 3 * 3600e3);
  dbm.db.query("UPDATE callbacks SET created_at = ?").run(new Date(earlier).toISOString());
  const again = g.ringBackAllowed(fresh(), "+254712000001");
  expect(again.ok).toBe(false);
  g.saveLimits(p.id, { monthBudgetKes: 1 });
  g.meter({ propertyId: p.id, category: "sms", item: "x", quantity: 1, unit: "s", costKes: 2 });
  expect(g.ringBackAllowed(fresh(), "+254712000002")).toEqual({ ok: false, reason: "AI budget used up" });
});

test("call guard: wrap-up note, goodbye, hang-up at the cap; silent line; booking-step cap", () => {
  let t = 0;
  const notes: string[] = [];
  const ended: string[] = [];
  const limits = { ...g.limitsFor(fresh()), maxCallMinutes: 5, maxToolCalls: 2 };
  const guard = new g.CallGuard(limits, { note: (n) => notes.push(n), hangup: (r) => ended.push(r) }, { idle: true, now: () => t });
  const loud = new Int16Array(160).fill(3000);
  const step = (ms: number) => {
    for (let x = 0; x < ms; x += 5000) {
      t += 5000;
      guard.heard(loud);
      guard.tick();
    }
  };
  step(170_000);
  expect(notes).toEqual([]);
  step(15_000); // 3:05 → past max(5:00 − 2:00, 80%) = 4:00? no: wrap at 4:00
  step(60_000);
  expect(notes[0]).toContain("wrapping up");
  step(60_000); // 5:05
  expect(notes[1]).toContain("say goodbye now");
  expect(ended).toEqual([]);
  step(15_000);
  expect(ended[0]).toContain("5-minute");

  // Silent line
  t = 0;
  const notes2: string[] = [];
  const ended2: string[] = [];
  const g2 = new g.CallGuard({ ...limits, maxCallMinutes: 10 }, { note: (n) => notes2.push(n), hangup: (r) => ended2.push(r) }, { idle: true, now: () => t });
  for (let i = 0; i < 6; i++) (t += 5000), g2.tick();
  expect(notes2[0]).toContain("still there");
  for (let i = 0; i < 5; i++) (t += 5000), g2.tick();
  expect(ended2).toEqual([]);
  t += 5000;
  g2.tick();
  expect(ended2).toEqual(["silent line"]);

  // Booking steps
  expect(g2.toolAllowed()).toBeNull();
  expect(g2.toolAllowed()).toBeNull();
  expect(g2.toolAllowed()?.code).toBe("limit_reached");
  expect(notes2.at(-1)).toContain("limit of booking steps");
});

test("ceiling: a lodge can't set calls longer than the server allows", () => {
  process.env.MAX_CALL_MINUTES_CEILING = "8";
  g.saveLimits(p.id, { maxCallMinutes: 30 });
  expect(g.limitsFor(fresh()).maxCallMinutes).toBe(8);
});

async function atCall(sessionId: string, caller: string) {
  const res = await app.request("/voice/africastalking", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ sessionId, isActive: "1", callerNumber: caller, destinationNumber: "+254711082000", direction: "Inbound" }),
  });
  return res.text();
}

test("call flow: blocked caller is rejected, a repeat caller leaves a message, owner told once", async () => {
  g.saveLimits(p.id, { blocklist: ["+254799000111"], maxCallsPerCaller: 1 });
  expect(await atCall("ATb1", "+254799000111")).toContain("<Reject/>");
  expect(calls.bySession("ATb1")!.mode).toBe("blocked");

  await atCall("ATr1", "+254712345678");
  expect(calls.bySession("ATr1")!.mode).not.toBe("message");
  const xml = await atCall("ATr2", "+254712345678");
  expect(xml).toContain("get back to you shortly");
  expect(calls.bySession("ATr2")!.mode).toBe("message");
  // the "too many calls" case doesn't text the owner (the caller could run that up too)
  expect(dbm.db.query<any, []>("SELECT COUNT(*) AS n FROM messages WHERE kind = 'owner-alert'").get().n).toBe(0);

  // Call end meters the phone cost Africa's Talking reports
  await app.request("/voice/africastalking", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ sessionId: "ATr1", isActive: "0", durationInSeconds: "64", amount: "2.40", currencyCode: "KES", callerNumber: "+254712345678", destinationNumber: "+254711082000" }),
  });
  const telco = dbm.db.query<any, []>("SELECT * FROM usage_events WHERE category = 'telco' AND session_id = 'ATr1'").get();
  expect(telco).toBeTruthy();
});

test("over budget with 'basic': the call skips the realtime brain", async () => {
  g.saveLimits(p.id, { monthBudgetKes: 1, overBudget: "basic" });
  g.meter({ propertyId: p.id, category: "ai_voice", item: "gemini", quantity: 1, unit: "s", costKes: 5 });
  await atCall("ATbasic", "+254712000777");
  const c = calls.bySession("ATbasic")!;
  expect(c.mode).toBe("turn");
  expect(calls.transcript(c).some((l) => l.text.startsWith("Basic voice flow"))).toBe(true);
});

const owner = async () => ({ Authorization: "Basic " + btoa(`owner:${(await import("../src/config")).config.dashboardPassword}`) });
const form = (o: Record<string, string>) => ({ "Content-Type": "application/x-www-form-urlencoded", body: new URLSearchParams(o) });

test("owner Usage page: plain words, choose what happens when full, block and unblock", async () => {
  g.saveLimits(p.id, { monthBudgetKes: 1000 });
  g.meterVoiceMinutes(p.id, "x", "gemini", 600);
  const auth = await owner();
  const page = await (await app.request(`/dashboard/spend?p=${p.slug}`, { headers: auth })).text();
  expect(page).toContain("Your allowance");
  expect(page).toContain("AI conversations");
  expect(page).not.toContain("COST_PRICES"); // no technical knobs for owners
  expect(page).not.toContain('name="max_concurrent"');

  const { body, ...h } = form({ over_budget: "forward" });
  expect((await app.request(`/dashboard/spend/when-full?p=${p.slug}`, { method: "POST", headers: { ...auth, ...h }, body })).status).toBe(302);
  expect(g.limitsFor(fresh()).overBudget).toBe("forward");

  const b2 = form({ number: "0711 222 333" });
  await app.request(`/dashboard/spend/block?p=${p.slug}`, { method: "POST", headers: { ...auth, "Content-Type": b2["Content-Type"] }, body: b2.body });
  expect(g.limitsFor(fresh()).blocklist).toEqual(["+254711222333"]);
  const b3 = form({ number: "+254711222333" });
  await app.request(`/dashboard/spend/unblock?p=${p.slug}`, { method: "POST", headers: { ...auth, "Content-Type": b3["Content-Type"] }, body: b3.body });
  expect(g.limitsFor(fresh()).blocklist).toEqual([]);
  // owners can't change budgets: there is no such form action
  const sneaky = form({ budget_month_kes: "999999" });
  const r = await app.request(`/dashboard/spend?p=${p.slug}`, { method: "POST", headers: { ...auth, "Content-Type": sneaky["Content-Type"] }, body: sneaky.body });
  expect(r.status).toBe(404);
  expect(g.limitsFor(fresh()).monthBudgetKes).toBe(1000);
});
