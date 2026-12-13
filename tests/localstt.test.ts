// Speech-to-text on this server (src/ai/localstt.ts, src/ai/stt.ts): which calls it hears, what happens when it's
// down (the server's fallback, each lodge's override), and the admin and lodge settings that control it.
// A stub Whisper server and a stub cloud service (ElevenLabs Scribe, pinned) show where each clip went.
import { afterAll, beforeEach, expect, test } from "bun:test";

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const g = await import("../src/governance");
const { transcribeAudio, testLocalStt } = await import("../src/ai/stt");
const L = await import("../src/ai/localstt");
const { routeFor, saveRoute } = await import("../src/lang/routing");

const hits = { local: [] as string[], cloud: 0 };
let localUp = true;
const whisper = Bun.serve({
  port: 0,
  async fetch(req) {
    if (!localUp) return new Response("down", { status: 503 });
    const f = await req.formData();
    hits.local.push(`${f.get("model")}|${f.get("language")}`);
    return Response.json({ text: "I'd like the Lake View Cottage for two nights.", language: "english" });
  },
});
const scribe = Bun.serve({
  port: 0,
  fetch() {
    hits.cloud++;
    return Response.json({ text: "cloud heard it", language_code: "eng", language_probability: 0.9 });
  },
});
const LOCAL = `http://127.0.0.1:${whisper.port}`;
const env = { ...process.env };
const savedPw = config.adminPassword;

let pid: number;
beforeEach(() => {
  config.adminPassword = "admin-secret";
  dbm.resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  for (const k of ["stt.local", `stt.fallback.lodge.${pid}`, "lang.route.en", "lang.route.rw"]) g.setSetting(k, null);
  // The cloud route for English: Scribe at the stub (so a fallback is visible)
  process.env.ELEVENLABS_STT_KEY = "test";
  process.env.ELEVENLABS_API_BASE = `http://127.0.0.1:${scribe.port}`;
  saveRoute("en", { stt: "elevenlabs" });
  delete process.env.STT_URL;
  delete process.env.STT_URL_EN;
  hits.local = [];
  hits.cloud = 0;
  localUp = true;
});
afterAll(() => {
  whisper.stop();
  scribe.stop();
  config.adminPassword = savedPw;
  process.env = env;
});

const clip = { mimeType: "audio/wav", data: Buffer.alloc(32000).toString("base64") };
const on = (o: Partial<Parameters<typeof L.saveLocalStt>[0]> = {}) =>
  L.saveLocalStt({ on: true, url: LOCAL, model: "Systran/faster-whisper-small", scope: "desk", fallback: "cloud", ...o });
const desk = (lang = "en") => transcribeAudio(clip, { lang, candidates: [lang], purpose: "desk", propertyId: pid });

test("off: the usual (cloud) route transcribes", async () => {
  const r = await desk();
  expect(r?.provider).toBe("elevenlabs");
  expect(hits.local).toEqual([]);
});

test("on: desk-phone calls are heard on this server, with the chosen model, and aren't metered", async () => {
  on({ model: "Systran/faster-whisper-medium" });
  const r = await desk();
  expect(r?.provider).toBe("local");
  expect(r?.text).toContain("Lake View");
  expect(hits.local).toEqual(["Systran/faster-whisper-medium|en"]);
  expect(hits.cloud).toBe(0);
  const metered = dbm.db.query("SELECT COUNT(*) AS n FROM usage_events WHERE item LIKE 'stt:local%'").get() as { n: number };
  expect(metered.n).toBe(0);
});

test("scope: the receptionist uses it only when set to every call, and then runs step by step", async () => {
  on({ scope: "desk" });
  saveRoute("en", {});
  expect(L.localHears("en", "receptionist")).toBe(false);
  expect(routeFor("en").stt).toBe("gemini");
  on({ scope: "all" });
  expect(L.localHears("en", "receptionist")).toBe(true);
  const r = routeFor("en");
  expect(r.stt).toBe("openai-compatible");
  expect(r.pipeline).toBe("cascade");
});

test("languages Whisper doesn't know, and languages with their own server, keep their route", () => {
  on({ scope: "all" });
  expect(L.localHears("rw", "desk")).toBe(false);
  process.env.STT_URL_EN = "http://127.0.0.1:9";
  expect(L.localHears("en", "desk")).toBe(false);
});

test("down, server falls back to the cloud: the cloud transcribes", async () => {
  on({ fallback: "cloud" });
  localUp = false;
  const r = await desk();
  expect(r?.provider).toBe("elevenlabs");
  expect(hits.cloud).toBe(1);
});

test("down, server says don't send audio out: nothing transcribed, nothing sent", async () => {
  on({ fallback: "none" });
  localUp = false;
  expect(await desk()).toBeNull();
  expect(hits.cloud).toBe(0);
});

test("each lodge can override the server's fallback either way", async () => {
  localUp = false;
  on({ fallback: "cloud" });
  L.setLodgeFallback(pid, "none");
  expect(await desk()).toBeNull();
  expect(hits.cloud).toBe(0);
  on({ fallback: "none" });
  L.setLodgeFallback(pid, "cloud");
  expect((await desk())?.provider).toBe("elevenlabs");
  L.setLodgeFallback(pid, null);
  expect(await desk()).toBeNull();
});

test("the environment sets it until the admin panel saves", () => {
  process.env.STT_URL = LOCAL + "/";
  process.env.STT_FALLBACK = "none";
  const c = L.localStt();
  expect(c).toMatchObject({ on: true, url: LOCAL, fallback: "none", scope: "desk", source: "env" });
  L.saveLocalStt({ on: false, url: LOCAL, model: "m", scope: "desk", fallback: "cloud" });
  expect(L.localStt()).toMatchObject({ on: false, source: "panel" });
});

test("Test transcribes the sample without saving; a bad address says why", async () => {
  const ok = await testLocalStt(LOCAL, "Systran/faster-whisper-small", clip);
  expect(ok).toMatchObject({ ok: true, text: "I'd like the Lake View Cottage for two nights." });
  const bad = await testLocalStt("http://127.0.0.1:9", "x", clip);
  expect(bad.ok).toBe(false);
  expect(L.localStt().source).toBe("off");
});

const admin = { Authorization: "Basic " + btoa("admin:admin-secret"), "Content-Type": "application/x-www-form-urlencoded" };
test("admin: the panel shows, saves, refuses a bad address, and tests against the form's server", async () => {
  const page = await (await app.request("/admin/settings", { headers: admin })).text();
  expect(page).toContain("Speech-to-text on this server");
  let res = await app.request("/admin/settings/speech", { method: "POST", headers: admin, body: new URLSearchParams({ on: "1", url: "file:///etc", model: "m" }) });
  expect(decodeURIComponent(res.headers.get("location") ?? "").replace(/\+/g, " ")).toContain("http:// or https://");
  expect(L.localStt().source).toBe("off");
  res = await app.request("/admin/settings/speech", { method: "POST", headers: admin, body: new URLSearchParams({ on: "1", url: LOCAL, model: "Systran/faster-whisper-small", scope: "all", fallback: "none" }) });
  expect(res.status).toBe(302);
  expect(L.localStt()).toMatchObject({ on: true, url: LOCAL, scope: "all", fallback: "none", source: "panel" });
  res = await app.request("/admin/settings/speech/test", { method: "POST", headers: admin, body: new URLSearchParams({ on: "1", url: LOCAL, model: "Systran/faster-whisper-small" }) });
  const back = decodeURIComponent(res.headers.get("location") ?? "");
  expect(back).toContain('"ok":true');
  const shown = await (await app.request(back, { headers: admin })).text();
  expect(shown).toContain("It works.");
  // The owner's password doesn't reach it
  const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`), "Content-Type": "application/x-www-form-urlencoded" };
  expect((await app.request("/admin/settings/speech", { method: "POST", headers: owner, body: "on=1&url=http://10.0.0.1" })).status).not.toBe(302);
});

test("lodge settings: shows where calls are transcribed and saves the lodge's fallback", async () => {
  const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  let page = await (await app.request("/dashboard/settings", { headers: owner })).text();
  expect(page).toContain("Calls are transcribed by the cloud AI service");
  on({ fallback: "cloud" });
  page = await (await app.request("/dashboard/settings", { headers: owner })).text();
  expect(page).toContain("If your speech server is down");
  const res = await app.request("/dashboard/settings/transcription", {
    method: "POST",
    headers: { ...owner, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ fallback: "none" }),
  });
  expect(res.status).toBe(302);
  expect(L.lodgeFallback(pid)).toBe("none");
});
