// Several AI keys, running out, and switching: failures are classified from the provider's answer; Gemini REST
// rotates to the next server key; lodge brains move to the nearest working key automatically (with a pop-up and
// Cancel) or only after approval; a call continues on the next key when its key runs out mid-call; balances and
// depleted keys show to the owner, the admin panel and the operator console.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

const b64pcm = (samples: number, level = 1500) => Buffer.from(new Int16Array(samples).fill(level).buffer).toString("base64");

// ── Fake Gemini REST: behaviour per key ──
const geminiCalls: string[] = [];
const geminiMode: Record<string, "ok" | "daily" | "minute" | "invalid"> = {};
const fakeGemini = Bun.serve({
  port: 0,
  async fetch(req) {
    const key = req.headers.get("x-goog-api-key") ?? "";
    geminiCalls.push(key);
    const mode = geminiMode[key] ?? "ok";
    if (mode === "daily")
      return Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 250, model: gemini-2.5-flash. Please retry in 20h. GenerateRequestsPerDayPerProjectPerModel-FreeTier" } }, { status: 429 });
    if (mode === "minute") return Response.json({ error: { code: 429, status: "RESOURCE_EXHAUSTED", message: "Quota exceeded for metric ... GenerateRequestsPerMinutePerProjectPerModel" } }, { status: 429 });
    if (mode === "invalid") return Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message: "API key not valid. Please pass a valid API key." } }, { status: 400 });
    return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: `answer from ${key}` }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } });
  },
});

// ── Fake OpenAI Realtime: "sk-start-quota" fails before ready, "sk-mid-quota" runs out after the greeting ──
const oa: { key: string; type: string; instructions?: string }[] = [];
const fakeOpenAI = Bun.serve({
  port: 0,
  fetch(req, srv) {
    const key = (req.headers.get("authorization") ?? "").replace("Bearer ", "");
    return srv.upgrade(req, { data: { key, appends: 0 } as any }) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    open(ws) {
      const d = ws.data as any;
      if (d.key === "sk-start-quota") {
        ws.send(JSON.stringify({ type: "error", error: { type: "insufficient_quota", code: "insufficient_quota", message: "You exceeded your current quota, please check your plan and billing details." } }));
        return;
      }
      ws.send(JSON.stringify({ type: "session.created", session: {} }));
    },
    message(ws, m) {
      const d = ws.data as any;
      const msg = JSON.parse(String(m));
      oa.push({ key: d.key, type: msg.type, instructions: msg.session?.instructions });
      if (msg.type === "session.update") ws.send(JSON.stringify({ type: "session.updated", session: msg.session }));
      else if (msg.type === "response.create") {
        ws.send(JSON.stringify({ type: "response.output_audio.delta", delta: b64pcm(24 * 200) }));
        ws.send(JSON.stringify({ type: "response.output_audio_transcript.delta", delta: d.key === "sk-mid-quota" ? "Habari! Karibu." : "Sorry for the pause. Where were we?" }));
        ws.send(JSON.stringify({ type: "response.done", response: { output: [{ type: "message" }] } }));
      } else if (msg.type === "input_audio_buffer.append" && ++d.appends === 4 && d.key === "sk-mid-quota") {
        ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", transcript: "Do you have a room for Friday?" }));
        ws.send(JSON.stringify({ type: "error", error: { code: "insufficient_quota", message: "You exceeded your current quota" } }));
        ws.close(1011, "insufficient_quota: You exceeded your current quota");
      }
    },
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties, calls } = await import("../src/repo");
const keys = await import("../src/ai/keys");
const { quickText } = await import("../src/ai/gemini");
const { voiceConnections, routedBrains } = await import("../src/voice/brains");
const { LiveSession } = await import("../src/voice/live");
const { admitCall, setSetting, _resetPrices } = await import("../src/governance");
await import("../src/ai/balances");
const { app } = await import("../src/app");

let lodge = 0;
const owner = () => ({ Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) });
const admin = () => ({ Authorization: "Basic " + btoa(`admin:${config.adminPassword}`) });
const slug = () => properties.byId(lodge)!.slug;
/** The ref of the n-th server Gemini key. */
const gk = (n: number) => keys.serverGeminiKeys()[n]!.ref;
const resetKeys = () => {
  dbm.db.query("DELETE FROM key_health").run();
  dbm.db.query("DELETE FROM key_switches").run();
  dbm.db.query("DELETE FROM server_settings WHERE key LIKE 'auto_switch_keys%'").run();
  dbm.db.query("DELETE FROM voice_connections").run();
  try {
    (globalThis as any).__noop = _resetPrices;
  } catch {}
};

beforeAll(async () => {
  config.ai.apiBase = `http://localhost:${fakeGemini.port}/v1beta`;
  config.adminPassword = "admin-pw";
  process.env.OPENAI_REALTIME_URL = `ws://localhost:${fakeOpenAI.port}/v1/realtime`;
  process.env.VOICE_CONNECT_TIMEOUT_MS = "3000";
  dbm.resetDatabase(":memory:");
  lodge = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterAll(() => {
  config.ai.geminiApiKey = "";
  config.ai.geminiApiKeys = [];
  delete process.env.OPENAI_REALTIME_URL;
  delete process.env.VOICE_CONNECT_TIMEOUT_MS;
  fakeGemini.stop(true);
  fakeOpenAI.stop(true);
});
beforeEach(() => {
  resetKeys();
  for (const k of Object.keys(geminiMode)) delete geminiMode[k];
  geminiCalls.length = 0;
  config.ai.geminiApiKey = "AIza-key-A";
  config.ai.geminiApiKeys = ["AIza-key-B", "AIza-key-C"];
});

describe("reading the provider's answer", () => {
  test("daily quota, per-minute limit, refused key, credits, realtime close reasons", () => {
    const daily = keys.classifyFailure("gemini", "Quota exceeded ... GenerateRequestsPerDayPerProjectPerModel-FreeTier", 429);
    expect(daily.kind).toBe("exhausted");
    expect(Math.abs(daily.until!.getTime() - keys.nextGeminiReset().getTime())).toBeLessThan(1000);
    expect(keys.classifyFailure("gemini", "Quota exceeded ... PerMinute", 429).kind).toBe("busy");
    expect(keys.classifyFailure("gemini", "API key not valid. Please pass a valid API key.", 400).kind).toBe("invalid");
    expect(keys.classifyFailure("openai", "You exceeded your current quota, please check your plan and billing details.").kind).toBe("exhausted");
    expect(keys.classifyFailure("gemini", "Gemini closed (1011 You exceeded your current quota)").kind).toBe("exhausted");
    expect(keys.classifyFailure("elevenlabs", "ElevenLabs closed (1002 quota_exceeded)").kind).toBe("exhausted");
    expect(keys.classifyFailure("openai", "OpenAI Realtime closed (1000)").kind).toBe("other");
    // Gemini's daily quota resets at midnight in California.
    const reset = keys.nextGeminiReset(new Date("2026-12-01T09:00:00Z"));
    expect(reset.toISOString()).toBe("2026-12-02T08:01:00.000Z");
  });
});

describe("several server Gemini keys", () => {
  test("a used-up key hands over to the next; it isn't asked again until it resets", async () => {
    geminiMode["AIza-key-A"] = "daily";
    expect(await quickText("hi")).toBe("answer from AIza-key-B");
    expect(keys.keyHealth.get(gk(0))!.state).toBe("exhausted");
    expect(keys.keyHealth.get(gk(1))!.used_today).toBe(1);
    geminiCalls.length = 0;
    expect(await quickText("again")).toBe("answer from AIza-key-B");
    expect(geminiCalls).toEqual(["AIza-key-B"]);
    // Recorded for the operator: switched automatically, with a Cancel.
    const n = keys.keySwitches.notices("server", null);
    expect(n[0]).toMatchObject({ state: "auto", from_ref: gk(0), to_ref: gk(1) });
  });

  test("a refused key is skipped; a per-minute limit just moves on", async () => {
    geminiMode["AIza-key-A"] = "invalid";
    geminiMode["AIza-key-B"] = "minute";
    expect(await quickText("hi")).toBe("answer from AIza-key-C");
    expect(keys.keyHealth.get(gk(0))!.state).toBe("invalid");
    expect(keys.keyHealth.get(gk(1))!.state).toBe("busy");
  });

  test("ask first: nothing switches until the operator approves in the pop-up", async () => {
    setSetting("auto_switch_keys", "0");
    geminiMode["AIza-key-A"] = "daily";
    await expect(quickText("hi")).rejects.toThrow();
    const pending = keys.keySwitches.notices("server", null)[0]!;
    expect(pending).toMatchObject({ state: "pending", to_ref: gk(1) });
    geminiCalls.length = 0;
    await expect(quickText("again")).rejects.toThrow();
    expect(geminiCalls).toEqual([]); // the used-up key isn't hammered, and B isn't used without approval
    // The admin panel shows the pop-up; approving switches.
    const page = await (await app.fetch(new Request("http://localhost/admin/keys", { headers: admin() }))).text();
    expect(page).toContain("Switch to Gemini key 2 (GEMINI_API_KEYS)?");
    const res = await app.fetch(new Request(`http://localhost/admin/keys/switch/${pending.id}/approve`, { method: "POST", headers: admin() }));
    expect(res.status).toBe(302);
    expect(await quickText("now")).toBe("answer from AIza-key-B");
  });

  test("cancel: that key isn't used; the next nearest one is offered", async () => {
    geminiMode["AIza-key-A"] = "daily";
    await quickText("hi");
    const first = keys.keySwitches.notices("server", null)[0]!;
    expect(first.to_ref).toBe(gk(1));
    keys.keySwitches.cancel(first.id);
    expect(await quickText("again")).toBe("answer from AIza-key-C");
    expect(keys.keySwitches.notices("server", null)[0]).toMatchObject({ state: "auto", to_ref: gk(2) });
  });

  test("when the main key resets, calls go back to it and the notices close", async () => {
    geminiMode["AIza-key-A"] = "daily";
    await quickText("hi");
    dbm.db.query("UPDATE key_health SET until = ? WHERE ref = ?").run(new Date(Date.now() - 1000).toISOString(), gk(0));
    delete geminiMode["AIza-key-A"];
    expect(await quickText("morning")).toBe("answer from AIza-key-A");
    expect(keys.keySwitches.notices("server", null)).toEqual([]);
    expect(keys.keyHealth.get(gk(0))!.state).toBe("ok");
  });

  test("keys added in the admin panel are used after the env keys; a daily limit warns before it runs out", async () => {
    config.ai.geminiApiKeys = [];
    geminiMode["AIza-key-A"] = "daily";
    const add = new FormData();
    add.set("label", "Spare project key");
    add.set("key", "AIza-key-admin-123456789");
    add.set("limit", "5");
    expect((await app.fetch(new Request("http://localhost/admin/keys/add", { method: "POST", body: add, headers: admin() }))).status).toBe(302);
    const stored = dbm.db.query<{ secret: string }, []>("SELECT secret FROM ai_keys").get()!;
    expect(stored.secret).not.toContain("AIza-key-admin");
    for (let i = 0; i < 4; i++) expect(await quickText("q")).toBe("answer from AIza-key-admin-123456789");
    const ref = keys.serverGeminiKeys().find((k) => k.source === "admin")!.ref;
    expect(keys.keyHealth.get(ref)!.state).toBe("low");
    const page = await (await app.fetch(new Request("http://localhost/admin/keys", { headers: admin() }))).text();
    expect(page).toContain("Spare project key");
    expect(page).toContain("Running low");
    expect(page).toContain("Used up");
    expect(page).not.toContain("AIza-key-admin-123456789");
    dbm.db.query("DELETE FROM ai_keys").run();
    await keys.loadServerKeys();
  });
});

describe("a lodge's own voice brains", () => {
  const addBrains = async (list: [string, string, string][]) => {
    const ids: number[] = [];
    for (const [kind, key, label] of list) ids.push((await voiceConnections.add(lodge, kind as any, {}, key, label)).id);
    return ids;
  };

  test("nearest first: a used-up Gemini key hands over to the lodge's other Gemini key before OpenAI", async () => {
    const [a, , c] = await addBrains([["gemini", "AIza-lodge-1", "Gemini main"], ["openai", "sk-good", "OpenAI backup"], ["gemini", "AIza-lodge-2", "Gemini spare"]]);
    keys.reportKeyFailure({ ref: `conn:${a}`, provider: "gemini", label: "Gemini main", propertyId: lodge }, "Gemini closed (1011 You exceeded your current quota)");
    const brains = await routedBrains(lodge);
    expect(brains.map((b) => b.label)).toEqual(["Gemini spare", "OpenAI backup"]);
    expect(keys.keySwitches.notices("lodge", lodge)[0]).toMatchObject({ state: "auto", to_ref: `conn:${c}` });
  });

  test("the owner sees the pop-up, and Cancel sends calls to them until the main key is back", async () => {
    const [a] = await addBrains([["gemini", "AIza-lodge-1", "Gemini main"], ["openai", "sk-good", "OpenAI backup"]]);
    keys.reportKeyFailure({ ref: `conn:${a}`, provider: "gemini", label: "Gemini main", propertyId: lodge }, "You exceeded your current quota");
    await routedBrains(lodge);
    // Server Gemini keys are all used up too, so the turn-by-turn flow can't step in.
    for (let i = 0; i < 3; i++) keys.reportKeyFailure({ ref: gk(i), provider: "gemini", label: `k${i}` }, "PerDay quota", 429);
    const html = await (await app.fetch(new Request(`http://localhost/dashboard?p=${slug()}`, { headers: owner() }))).text();
    expect(html).toContain("Switched to OpenAI backup");
    expect(html).toContain("Cancel switch");
    expect(html).toContain("data-autoshow");
    const notice = keys.keySwitches.notices("lodge", lodge)[0]!;
    // Another lodge's owner can't touch it.
    const res = await app.fetch(new Request(`http://localhost/dashboard/keys/switch/${notice.id}/cancel?p=${slug()}`, { method: "POST", headers: owner() }));
    expect(res.status).toBe(302);
    expect(await routedBrains(lodge)).toEqual([]);
    const p = properties.byId(lodge)!;
    expect(admitCall(p, "+254712000999").decision).not.toBe("ai");
    expect(admitCall(p, "+254712000999").reason).toContain("every AI key is used up");
  });

  test("ask first for one lodge: the pop-up asks, Switch approves", async () => {
    setSetting(`auto_switch_keys:${lodge}`, "0");
    const [a] = await addBrains([["gemini", "AIza-lodge-1", "Gemini main"], ["openai", "sk-good", "OpenAI backup"]]);
    keys.reportKeyFailure({ ref: `conn:${a}`, provider: "gemini", label: "Gemini main", propertyId: lodge }, "You exceeded your current quota");
    expect(await routedBrains(lodge)).toEqual([]);
    const html = await (await app.fetch(new Request(`http://localhost/dashboard?p=${slug()}`, { headers: owner() }))).text();
    expect(html).toContain("Switch to OpenAI backup?");
    const n = keys.keySwitches.notices("lodge", lodge)[0]!;
    await app.fetch(new Request(`http://localhost/dashboard/keys/switch/${n.id}/approve?p=${slug()}`, { method: "POST", headers: owner() }));
    expect((await routedBrains(lodge)).map((b) => b.label)).toEqual(["OpenAI backup"]);
  });

  test("a brain whose key is used up at the start of a call hands the call to the next one", async () => {
    await addBrains([["openai", "sk-start-quota", "OpenAI A"], ["openai", "sk-good", "OpenAI B"]]);
    const r = await runCall("keys-start");
    expect(r.events.some((e) => e.startsWith("ready:"))).toBe(true);
    expect(oa.some((x) => x.key === "sk-good" && x.type === "session.update")).toBe(true);
    const h = keys.keyHealth.all().find((k) => k.label === "OpenAI A")!;
    expect(h.state).toBe("exhausted");
  });

  test("mid-call: the key runs out, the call carries on with the next brain and the conversation so far", async () => {
    oa.length = 0;
    await addBrains([["openai", "sk-mid-quota", "OpenAI A"], ["openai", "sk-good", "OpenAI B"]]);
    const r = await runCall("keys-mid");
    const resumed = oa.find((x) => x.key === "sk-good" && x.type === "session.update")!;
    expect(resumed.instructions).toContain("CONVERSATION SO FAR");
    expect(resumed.instructions).toContain("Do you have a room for Friday?");
    expect(r.transcript.some((l) => l.role === "system" && l.text.startsWith("Switched to"))).toBe(true);
    expect(r.transcript.some((l) => l.text.includes("Sorry for the pause"))).toBe(true);
  });

  test("mid-call with ask-first: the call ends and the owner is asked to call back", async () => {
    setSetting(`auto_switch_keys:${lodge}`, "0");
    await addBrains([["openai", "sk-mid-quota", "OpenAI A"], ["openai", "sk-good", "OpenAI B"]]);
    const r = await runCall("keys-mid-ask");
    expect(r.hungUp).toBe(true);
    const sms = dbm.db.query<{ body: string }, []>("SELECT body FROM messages WHERE kind = 'owner-alert' ORDER BY id DESC").all();
    expect(sms.some((m) => m.body.includes("cut off because the AI key ran out"))).toBe(true);
    expect(keys.keySwitches.notices("lodge", lodge)[0]!.state).toBe("pending");
  });

  test("the owner is texted once when their own key runs out, and Today and Connections say so", async () => {
    const [a] = await addBrains([["openai", "sk-x", "OpenAI A"], ["openai", "sk-good", "OpenAI B"]]);
    const before = dbm.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM messages WHERE kind = 'owner-alert'").get()!.n;
    const k = { ref: `conn:${a}`, provider: "openai" as const, label: "OpenAI A", propertyId: lodge };
    keys.reportKeyFailure(k, "You exceeded your current quota");
    keys.reportKeyFailure(k, "You exceeded your current quota");
    const alerts = dbm.db.query<{ body: string }, []>("SELECT body FROM messages WHERE kind = 'owner-alert' ORDER BY id DESC").all();
    expect(alerts.length - before).toBe(1);
    expect(alerts[0]!.body).toContain('OpenAI key "OpenAI A" is used up');
    const today = await (await app.fetch(new Request(`http://localhost/dashboard?p=${slug()}`, { headers: owner() }))).text();
    expect(today).toContain("OpenAI A: used up");
    const conns = await (await app.fetch(new Request(`http://localhost/dashboard/integrations?p=${slug()}`, { headers: owner() }))).text();
    expect(conns).toContain("Used up");
  });
});

describe("balances", () => {
  test("Africa's Talking credit below the threshold shows as low; ElevenLabs characters too", async () => {
    let atBalance = "KES 150.0000";
    const fake = Bun.serve({
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/version1/user") return Response.json({ UserData: { balance: atBalance } });
        if (u.pathname === "/v1/user/subscription") return Response.json({ character_count: 9500, character_limit: 10000, next_character_count_reset_unix: Math.floor(Date.now() / 1000) + 86400 });
        return new Response("no", { status: 404 });
      },
    });
    const prev = { key: config.at.apiKey, base: config.at.userApiBase };
    config.at.apiKey = "atkey";
    config.at.userApiBase = `http://localhost:${fake.port}`;
    process.env.ELEVENLABS_API_BASE = `http://localhost:${fake.port}`;
    const { refreshBalances, AT_REF } = await import("../src/ai/balances");
    await voiceConnections.add(lodge, "elevenlabs", { agentId: "ag1" }, "el-key", "ElevenLabs voice");
    await refreshBalances();
    expect(keys.keyHealth.get(AT_REF)).toMatchObject({ state: "low", balance: 150, balance_unit: "KES" });
    const el = keys.keyHealth.all().find((k) => k.provider === "elevenlabs")!;
    expect(el.state).toBe("low");
    expect(el.detail).toContain("95%");
    atBalance = "KES 0.0000";
    await refreshBalances();
    expect(keys.keyHealth.get(AT_REF)!.state).toBe("exhausted");
    // The operator console gets the states (never the keys).
    const link = await import("../src/consolelink");
    const snap: any = await link.snapshot();
    expect(JSON.stringify(snap.keys)).toContain("Africa's Talking");
    expect(snap.atBalance).toMatchObject({ amount: 0, currency: "KES", low: true });
    expect(JSON.stringify(snap)).not.toContain("el-key");
    config.at.apiKey = prev.key;
    config.at.userApiBase = prev.base;
    delete process.env.ELEVENLABS_API_BASE;
    fake.stop(true);
  });
});

async function runCall(sessionId: string) {
  const property = properties.byId(lodge)!;
  let hungUp = false;
  const events: string[] = [];
  const live = new LiveSession({
    property,
    sessionId,
    callerPhone: "+254712345678",
    provider: "test",
    mode: "realtime-test",
    cascade: false,
    sink: { play() {}, clear() {}, hangup: () => (hungUp = true) },
    onEvent: (e) => events.push(`${e.type}:${e.text}`),
  });
  calls.start(sessionId, property.id, "+254712345678", "test", "realtime-test");
  live.start();
  const caller = setInterval(() => live.pushAudio(new Int16Array(1600).fill(900), 16000), 50);
  for (let i = 0; i < 60 && !hungUp; i++) await Bun.sleep(30);
  clearInterval(caller);
  live.close();
  await Bun.sleep(30);
  const row = dbm.db.query<any, [string]>("SELECT * FROM calls WHERE session_id = ?").get(sessionId);
  return { hungUp, events, transcript: JSON.parse(row?.transcript ?? "[]") as { role: string; text: string }[] };
}

describe("signing in to the admin panel", () => {
  test("a sign-in page instead of the browser's pop-up; wrong password refused; cookie works; sign out", async () => {
    const r1 = await app.fetch(new Request("http://localhost/admin/keys"));
    expect(r1.status).toBe(302);
    expect(r1.headers.get("location")).toBe("/admin/login?next=%2Fadmin%2Fkeys");
    const page = await (await app.fetch(new Request("http://localhost/admin/login?next=/admin/keys"))).text();
    expect(page).toContain("Operator admin");
    expect(page).toContain('type="password"');
    const bad = new FormData();
    bad.set("password", "nope");
    bad.set("next", "/admin/keys");
    expect((await app.fetch(new Request("http://localhost/admin/login", { method: "POST", body: bad }))).status).toBe(401);
    const good = new FormData();
    good.set("password", config.adminPassword);
    good.set("next", "/admin/keys");
    const ok = await app.fetch(new Request("http://localhost/admin/login", { method: "POST", body: good }));
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("/admin/keys");
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    expect(cookie).toStartWith("sd_admin=");
    const keysPage = await app.fetch(new Request("http://localhost/admin/keys", { headers: { cookie } }));
    expect(keysPage.status).toBe(200);
    expect(await keysPage.text()).toContain("Keys and balances");
    // A forged or expired cookie doesn't get in; an outside "next" is ignored.
    expect((await app.fetch(new Request("http://localhost/admin", { headers: { cookie: "sd_admin=9999999999999.deadbeef" } }))).status).toBe(302);
    const evil = new FormData();
    evil.set("password", config.adminPassword);
    evil.set("next", "https://evil.example/");
    expect((await app.fetch(new Request("http://localhost/admin/login", { method: "POST", body: evil }))).headers.get("location")).toBe("/admin");
    const out = await app.fetch(new Request("http://localhost/admin/logout", { method: "POST", headers: { cookie } }));
    expect(out.headers.get("location")).toBe("/admin/login");
  });

  test("with no ADMIN_PASSWORD the page says how to switch it on", async () => {
    const prev = config.adminPassword;
    config.adminPassword = "";
    const r = await app.fetch(new Request("http://localhost/admin"));
    expect(r.status).toBe(404);
    expect(await r.text()).toContain("Set <code>ADMIN_PASSWORD</code>");
    config.adminPassword = prev;
  });
});
