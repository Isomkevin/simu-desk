// Voice routing: standard (Gemini Live first) vs economy (the turn-by-turn cascade first, brains behind it),
// and the cascade as the last backup when every speech-to-speech brain fails to start.
import { afterAll, beforeEach, expect, test } from "bun:test";

let refuseAll = false;
const fakeLive = Bun.serve({
  port: 0,
  fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })),
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      if (!msg.setup) return;
      if (refuseAll) return ws.close(1008, "API key not valid");
      ws.send(JSON.stringify({ setupComplete: {} }));
    },
  },
});
process.env.GEMINI_LIVE_URL = `ws://localhost:${fakeLive.port}/`;

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties, calls } = await import("../src/repo");
const { LiveSession, voiceTier } = await import("../src/voice/live");
const g = await import("../src/governance");

const savedKey = config.ai.geminiApiKey;
let pid = 0;
beforeEach(() => {
  refuseAll = false;
  delete process.env.CASCADE_BACKUP;
  config.ai.geminiApiKey = "test-key";
  dbm.resetDatabase(":memory:");
  g._resetPrices();
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterAll(() => {
  config.ai.geminiApiKey = savedKey;
  delete process.env.GEMINI_LIVE_URL;
  fakeLive.stop(true);
});

async function firstBrain(id: string, until: (label: string) => boolean = (l) => !!l) {
  let hungUp = false;
  const sink = { play() {}, clear() {}, hangup: () => void (hungUp = true) };
  const s = new LiveSession({ property: properties.byId(pid)!, sessionId: id, callerPhone: "+254700111222", provider: "test", mode: "realtime-test", sink, test: true });
  s.start();
  for (let i = 0; i < 100 && !until(s.brainLabel) && !hungUp; i++) await Bun.sleep(50);
  const label = s.brainLabel;
  s.close();
  return { label, hungUp };
}

test("standard (the default): Gemini Live answers first", async () => {
  expect(voiceTier(properties.byId(pid)!)).toBe("standard");
  const r = await firstBrain("tier-std");
  expect(r.label).not.toContain("cascade");
  expect(r.label).toContain("Gemini");
});

test("economy: the cascade answers first", async () => {
  properties.update(pid, { voice_tier: "economy" });
  expect(voiceTier(properties.byId(pid)!)).toBe("economy");
  const r = await firstBrain("tier-eco");
  expect(r.label).toContain("cascade");
});

test("economy without a Gemini key falls back to the normal order (no cascade possible)", async () => {
  properties.update(pid, { voice_tier: "economy" });
  config.ai.geminiApiKey = "";
  const r = await firstBrain("tier-eco-nokey", () => false);
  expect(r.label).not.toContain("cascade");
});

test("every speech-to-speech brain refuses → the cascade takes the call instead of hanging up", async () => {
  refuseAll = true;
  const r = await firstBrain("tier-backup", (l) => l.includes("cascade"));
  expect(r.hungUp).toBe(false);
  expect(r.label).toContain("cascade");
});

test("CASCADE_BACKUP=off keeps the old behaviour: hang up when every brain fails", async () => {
  refuseAll = true;
  process.env.CASCADE_BACKUP = "off";
  const r = await firstBrain("tier-nobackup", () => false);
  expect(r.hungUp).toBe(true);
  expect(r.label).not.toContain("cascade");
});

test("the owner picks the call voice on the Voice brain panel", async () => {
  const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  const slug = properties.byId(pid)!.slug;
  let html = await (await app.request(`/dashboard/integrations?p=${slug}`, { headers: owner })).text();
  expect(html).toContain('name="voice_tier"');
  expect(html).toContain('value="standard" selected');
  const res = await app.request(`/dashboard/voice/tier?p=${slug}`, {
    method: "POST",
    headers: { ...owner, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ voice_tier: "economy" }),
  });
  expect(res.status).toBe(302);
  expect(properties.byId(pid)!.voice_tier).toBe("economy");
  html = await (await app.request(`/dashboard/integrations?p=${slug}`, { headers: owner })).text();
  expect(html).toContain('value="economy" selected');
  // Anything unexpected is treated as standard.
  await app.request(`/dashboard/voice/tier?p=${slug}`, { method: "POST", headers: { ...owner, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ voice_tier: "<script>" }) });
  expect(properties.byId(pid)!.voice_tier).toBe("standard");
});
