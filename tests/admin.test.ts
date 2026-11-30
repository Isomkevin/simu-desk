// Operator admin panel: its own login, every lodge's spend, guardrails per lodge, server settings, kill switch.
import { afterAll, beforeEach, expect, test } from "bun:test";

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties } = await import("../src/repo");
const g = await import("../src/governance");

const savedPw = config.adminPassword;
beforeEach(() => {
  config.adminPassword = "admin-secret";
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  g._resetPrices();
});
afterAll(() => {
  config.adminPassword = savedPw;
  g._resetPrices();
});

const admin = { Authorization: "Basic " + btoa("admin:admin-secret") };
const post = (path: string, fields: Record<string, string>) =>
  app.request(path, { method: "POST", headers: { ...admin, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });

test("login: off without ADMIN_PASSWORD; owner password doesn't open it", async () => {
  config.adminPassword = "";
  expect((await app.request("/admin")).status).toBe(404);
  config.adminPassword = "admin-secret";
  // Not signed in: sent to the sign-in page (the owner's password doesn't count).
  expect((await app.request("/admin")).status).toBe(302);
  expect((await app.request("/admin", { headers: { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) } })).headers.get("location")).toStartWith("/admin/login");
  expect((await app.request("/admin/settings", { method: "POST" })).status).toBe(401);
  expect((await app.request("/admin", { headers: admin })).status).toBe(200);
});

test("overview lists every lodge with spend, per call and status", async () => {
  const p = properties.all()[0]!;
  g.saveLimits(p.id, { monthBudgetKes: 100 });
  g.meterVoiceMinutes(p.id, "a", "openai", 300); // ~116 KES → over budget
  const html = await (await app.request("/admin", { headers: admin })).text();
  expect(html).toContain(p.name);
  expect(html).toContain("Over budget");
  expect(html).toContain("AI cost per booking");
});

test("per-lodge guardrails, capped by the server ceiling", async () => {
  const p = properties.all()[0]!;
  await post("/admin/settings", { max_call_minutes_ceiling: "15", max_tool_calls_per_call: "40" });
  expect(g.server.callMinutesCeiling()).toBe(15);
  expect(g.server.toolCallsCeiling()).toBe(40);
  const r = await post(`/admin/lodges/${p.id}`, { budget_month_kes: "5000", budget_day_kes: "400", over_budget: "message", max_call_minutes: "30", max_calls_per_caller: "5", max_concurrent: "2", blocklist: "0700111222" });
  expect(r.status).toBe(302);
  expect(g.limitsFor(properties.byId(p.id)!)).toMatchObject({ monthBudgetKes: 5000, dayBudgetKes: 400, overBudget: "message", maxCallMinutes: 15, maxCallsPerCaller: 5, maxConcurrent: 2 });
  const page = await (await app.request(`/admin/lodges/${p.id}`, { headers: admin })).text();
  expect(page).toContain("Guardrails");
});

test("rates saved in the panel override the environment and are used for new costs", async () => {
  process.env.COST_PRICES = JSON.stringify({ usdToKes: 120 });
  g._resetPrices();
  expect(g.prices().usdToKes).toBe(120);
  await post("/admin/settings", { usdToKes: "100", voice_gemini: "0.6", smsKes: "1" });
  expect(g.prices().usdToKes).toBe(100);
  expect(g.prices().voiceUsdPerMin.gemini).toBe(0.6);
  expect(g.prices().smsKes).toBe(1);
  const p = properties.all()[0]!;
  g.meterVoiceMinutes(p.id, "r", "gemini", 60);
  expect(g.spentKes(p.id, "2000-01-01")).toBeCloseTo(60, 5);
  delete process.env.COST_PRICES;
});

test("kill switch from the panel; environment override can't be undone there", async () => {
  await post("/admin/kill", { on: "1" });
  expect(g.server.killSwitch()).toBe(true);
  expect(g.admitCall(properties.all()[0]!, "+254712345678").decision).not.toBe("ai");
  await post("/admin/kill", { on: "0" });
  expect(g.server.killSwitch()).toBe(false);
  process.env.AI_KILL_SWITCH = "1";
  const html = await (await app.request("/admin", { headers: admin })).text();
  expect(html).toContain("Forced on by AI_KILL_SWITCH");
  delete process.env.AI_KILL_SWITCH;
});

test("usage log and CSV export", async () => {
  const p = properties.all()[0]!;
  g.meterSms(p.id, "hello", "sms");
  g.meterTelco(p.id, "s9", "KES 2.5000", 60);
  const html = await (await app.request(`/admin/usage?lodge=${p.id}`, { headers: admin })).text();
  expect(html).toContain("billed");
  const csv = await (await app.request(`/admin/usage.csv?category=telco`, { headers: admin })).text();
  expect(csv.split("\n")[0]).toContain("cost_kes");
  expect(csv).toContain('"telco"');
  expect(csv).not.toContain('"sms"');
});
