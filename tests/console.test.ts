// Operator console: first-run setup with a mandatory authenticator, sign-in, installs enrolling and reporting,
// policy flowing back to the install, revocation, and what the install sends (no personal data).
import { afterAll, beforeAll, expect, test } from "bun:test";

const cdb = await import("../console/db");
cdb.openConsoleDb(":memory:");
const auth = await import("../console/auth");
const { consoleApp, setupToken } = await import("../console/app");

const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties, calls } = await import("../src/repo");
const g = await import("../src/governance");
const link = await import("../src/consolelink");

let srv: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  srv = Bun.serve({ port: 0, fetch: (req) => consoleApp.fetch(req) });
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  g._resetPrices();
});
afterAll(() => {
  srv.stop(true);
  for (const k of ["CONSOLE_URL", "CONSOLE_ENROL_KEY", "CONSOLE_TOKEN"]) delete process.env[k];
});

const base = "http://console.test";
let cookie = "";
async function req(path: string, init: RequestInit & { form?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>), ...(cookie ? { Cookie: cookie } : {}) };
  let body = init.body;
  if (init.form) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(init.form);
  }
  const res = await consoleApp.request(base + path, { ...init, headers, body });
  const set = res.headers.get("set-cookie");
  if (set) {
    const m = /sd_console=([^;]*)/.exec(set);
    if (m) cookie = m[1] ? `sd_console=${m[1]}` : "";
  }
  return res;
}

test("first run: setup token, account, authenticator required before anything else", async () => {
  expect((await req("/")).headers.get("location")).toBe("/setup");
  const bad = await req("/setup", { method: "POST", form: { setup: "nope", email: "kevin@example.com", password: "a-long-password-1" } });
  expect(bad.headers.get("location")).toContain("err=");
  const ok = await req("/setup", { method: "POST", form: { setup: setupToken(), email: "kevin@example.com", password: "a-long-password-1" } });
  expect(ok.headers.get("location")).toBe("/login/2fa");
  // Password-only session can't see the console
  expect((await req("/")).headers.get("location")).toBe("/login/2fa");
  const page = await (await req("/login/2fa")).text();
  expect(page).toContain("Add an authenticator");
  const admin = auth.adminByEmail("kevin@example.com")!;
  expect((await req("/login/2fa", { method: "POST", form: { code: "000000" } })).headers.get("location")).toContain("err=");
  const done = await req("/login/2fa", { method: "POST", form: { code: auth.totpAt(admin.totp_secret) } });
  expect(done.headers.get("location")).toBe("/");
  expect((await req("/")).status).toBe(200);
  expect((await req("/setup")).headers.get("location")).toBe("/login"); // can't be claimed again
}, 30_000); // password hashing is deliberately slow; give slower machines room

test("sign-in needs password and code; repeated failures are throttled", async () => {
  await req("/logout", { method: "POST" });
  cookie = "";
  expect((await req("/")).headers.get("location")).toBe("/login");
  auth._resetThrottle();
  for (let i = 0; i < 5; i++) await req("/login", { method: "POST", form: { email: "kevin@example.com", password: "wrong" }, headers: { "x-forwarded-for": "10.0.0.9" } });
  const blocked = await req("/login", { method: "POST", form: { email: "kevin@example.com", password: "a-long-password-1" }, headers: { "x-forwarded-for": "10.0.0.9" } });
  expect(decodeURIComponent(blocked.headers.get("location")!.replace(/\+/g, " "))).toContain("Too many attempts");
  auth._resetThrottle();
  await req("/login", { method: "POST", form: { email: "kevin@example.com", password: "a-long-password-1" } });
  const admin = auth.adminByEmail("kevin@example.com")!;
  expect((await req("/login/2fa")).status).toBe(200);
  await req("/login/2fa", { method: "POST", form: { code: auth.totpAt(admin.totp_secret) } });
  expect((await req("/")).status).toBe(200);
}, 30_000);

test("forms from another site are refused", async () => {
  const r = await req("/settings", { method: "POST", form: { kill: "1" }, headers: { origin: "https://evil.example", host: "console.test" } });
  expect(r.status).toBe(403);
  const nul = await req("/settings", { method: "POST", form: { kill: "1" }, headers: { origin: "null", host: "console.test" } });
  expect(nul.status).toBe(403);
  const same = await req("/audit", { headers: { origin: "http://console.test", host: "console.test" } });
  expect(same.status).toBe(200);
});

test("an install enrols, reports totals (no personal data), and receives policy", async () => {
  // enrol key
  const k = await req("/settings/enrol-key", { method: "POST" });
  const key = new URL(k.headers.get("location")!, base).searchParams.get("key")!;
  expect(key).toStartWith("sdenrol_");

  const p = properties.all()[0]!;
  calls.start("c-1", p.id, "+254712999888", "africastalking", "turn");
  g.meterVoiceMinutes(p.id, "c-1", "gemini", 600);

  process.env.CONSOLE_URL = `http://localhost:${srv.port}`;
  process.env.CONSOLE_ENROL_KEY = key;
  expect(await link.syncOnce()).toBe(true);
  const id = link.installId();
  const row = cdb.db.query<any, [string]>("SELECT * FROM installs WHERE id = ?").get(id);
  expect(row.last_seen).toBeTruthy();
  const snap = JSON.parse(row.snapshot);
  expect(snap.lodges[0].slug).toBe(p.slug);
  expect(snap.lodges[0].monthKes).toBeGreaterThan(0);
  expect(row.snapshot).not.toContain("254712999888"); // guest number
  expect(row.snapshot).not.toContain("254722000111"); // owner number
  expect(row.snapshot).not.toContain("transcript");

  const overview = await (await req("/")).text();
  expect(overview).toContain(snap.name);
  expect(overview).not.toContain("Never reported");

  // Policy: switch the AI off on this install and set the lodge's allowance
  await req(`/installs/${id}/policy`, { method: "POST", form: { kill: "1", maxCallMinutesCeiling: "12", [`m_${p.slug}`]: "2500", [`d_${p.slug}`]: "250" } });
  expect(await link.syncOnce()).toBe(true);
  expect(g.server.killSwitch()).toBe(true);
  expect(g.server.killSwitchFromConsole()).toBe(true);
  expect(g.server.callMinutesCeiling()).toBe(12);
  expect(g.settingSource("max_call_minutes_ceiling", "MAX_CALL_MINUTES_CEILING")).toBe("console");
  const l = g.limitsFor(properties.byId(p.id)!);
  expect(l.monthBudgetKes).toBe(2500);
  expect(l.dayBudgetKes).toBe(250);

  // Global rates flow down too
  await req("/settings", { method: "POST", form: { usdToKes: "100", voice_gemini: "0.5" } });
  await req(`/installs/${id}/policy`, { method: "POST", form: {} }); // AI back on for this install
  expect(await link.syncOnce()).toBe(true);
  expect(g.server.killSwitch()).toBe(false);
  expect(g.prices().usdToKes).toBe(100);
  expect(g.prices().voiceUsdPerMin.gemini).toBe(0.5);

  // Install page renders with its lodges
  const detail = await (await req(`/installs/${id}`)).text();
  expect(detail).toContain(p.name);
  expect(detail).toContain("Open its admin panel");
});

test("optional connections: none is healthy; connected ones show; a failing one warns; no keys or numbers sent", async () => {
  const { connections } = await import("../src/connections");
  const p = properties.all()[0]!;
  const id = link.installId();
  const snap = () => JSON.parse(cdb.db.query<any, [string]>("SELECT snapshot FROM installs WHERE id = ?").get(id).snapshot);
  expect(await link.syncOnce()).toBe(true);
  expect(snap().lodges[0].connections).toEqual({ whatsapp: null, mpesa: null, mtn_momo: null, airtel_money: null, irembopay: null, paypack: null });
  let overview = await (await req("/")).text();
  expect(overview).not.toContain("A connection is failing"); // nothing set up is normal
  let detail = await (await req(`/installs/${id}`)).text();
  expect(detail).toContain("WhatsApp calls (optional): not set up");

  await connections.save(p.id, "whatsapp", { number: "+254700123456", phoneNumberId: "998877" }, { accessToken: "EAAG-secret-token" });
  connections.setStatus(p.id, "whatsapp", "ok");
  calls.start("wa-c1", p.id, "+254712000333", "whatsapp", "realtime-whatsapp");
  await connections.save(p.id, "airtel_money", { clientId: "cid" }, { clientSecret: "airtel-secret" });
  connections.setStatus(p.id, "airtel_money", "error", "bad key");
  expect(await link.syncOnce()).toBe(true);
  const raw = cdb.db.query<any, [string]>("SELECT snapshot FROM installs WHERE id = ?").get(id).snapshot as string;
  for (const secret of ["EAAG-secret-token", "airtel-secret", "254700123456", "998877", "254712000333"]) expect(raw).not.toContain(secret);
  expect(snap().lodges[0].connections).toEqual({ whatsapp: "ok", mpesa: null, mtn_momo: null, airtel_money: "error", irembopay: null, paypack: null });
  expect(snap().lodges[0].whatsappCalls).toBe(1);
  detail = await (await req(`/installs/${id}`)).text();
  expect(detail).toContain("Airtel: failing");
  expect(detail).toContain("1 WhatsApp call");
  overview = await (await req("/")).text();
  // (A more serious state, like being over budget, takes the badge first.)
  expect(overview).toMatch(/A connection is failing|Over budget|AI off|SIP down/);
  expect(overview).not.toContain(">Healthy<");

  connections.remove(p.id, "airtel_money");
  connections.remove(p.id, "whatsapp");
  expect(await link.syncOnce()).toBe(true);
});

test("a revoked install is refused, keeps its settings, and the console logs it all", async () => {
  const id = link.installId();
  await req(`/installs/${id}/revoke`, { method: "POST" });
  expect(await link.syncOnce()).toBe(false);
  expect(link.status.lastError).toContain("revoked");
  expect(g.prices().usdToKes).toBe(100); // last policy kept
  const wrong = await fetch(`http://localhost:${srv.port}/api/v1/heartbeat`, { method: "POST", headers: { Authorization: "Bearer sdi_nope" }, body: "{}" });
  expect(wrong.status).toBe(401);
  const log = await (await req("/audit")).text();
  for (const a of ["enrolled", "changed install policy", "revoked install", "signed in", "failed sign-in"]) expect(log).toContain(a);
});

test("TOTP matches the RFC 6238 test vector", () => {
  // RFC 6238 SHA-1 secret "12345678901234567890" = base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ, T=59s → 287082 (6 digits)
  expect(auth.totpAt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 59_000)).toBe("287082");
  expect(auth.verifyTotp("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "287082", 59_000)).toBe(true);
});
