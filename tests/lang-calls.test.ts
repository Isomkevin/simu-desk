// Multilingual calls end to end: a Rwandan lodge answering in Kinyarwanda on the turn-based phone flow
// (greeting, fixed phrases, keypad confirmation, SMS, deposit), the keypad language menu, reasoning in English
// through translation, the cascade brain (hear → think → speak), and a realtime call that moves from
// Gemini Live to the cascade when the guest switches language.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

// ── Fake Gemini Live (WebSocket) and Gemini REST, for the realtime tests ──
const liveMsgs: any[] = [];
const fakeLive = Bun.serve({
  port: 0,
  fetch(req, srv) {
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      liveMsgs.push(msg);
      if (msg.setup) ws.send(JSON.stringify({ setupComplete: {} }));
      if (msg.clientContent && liveMsgs.filter((x) => x.clientContent).length === 1) {
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(4800).toString("base64") } }] }, outputTranscription: { text: "Hello and welcome." }, turnComplete: true } }));
        // The guest answers in Kinyarwanda.
        setTimeout(() => ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: "Muraho, mufite icyumba cy'abantu babiri ku wa gatanu? Igiciro ni angahe?" }, turnComplete: true } })), 50);
      }
    },
  },
});
const restCalls: any[] = [];
let restScript: (body: any) => any = () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Yego." }] } }] });
const fakeRest = Bun.serve({
  port: 0,
  async fetch(req) {
    const body = await req.json();
    restCalls.push(body);
    return Response.json(restScript(body));
  },
});

const dbm = await import("../src/db");
const { resetDatabase } = dbm;
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties, roomTypes, calls } = await import("../src/repo");
const { setModelCaller } = await import("../src/ai/agent");
const { setSttOverride } = await import("../src/ai/stt");
const { setTtsOverride } = await import("../src/ai/tts");
const { setTranslateOverride } = await import("../src/ai/translate");
const { serializeSettings } = await import("../src/lang/settings");
const { saveRoute } = await import("../src/lang/routing");
const { CallLanguage } = await import("../src/lang/state");
const { CascadeEngine } = await import("../src/voice/engines/cascade");
const { LiveSession } = await import("../src/voice/live");
const { config } = await import("../src/config");
const { addDays, today } = await import("../src/lib/util");
const { _resetPrices } = await import("../src/governance");

const NUMBER = "+250788100200";
const OWNER = "+250788300400";
const GUEST = "+250788555666";
const checkIn = addDays(today(), 5);
const checkOut = addDays(today(), 7);
let pid: number;
let audioHost: ReturnType<typeof Bun.serve>;
const spoken: { text: string; lang: string }[] = [];
const sttSeen: { lang: string; candidates: string[]; vocabulary?: string[]; provider?: string }[] = [];
let heard: string[] = [];
const tone = (ms: number, amp = 4000) => Int16Array.from({ length: (16000 * ms) / 1000 }, (_, i) => Math.round(amp * Math.sin((i / 16000) * 2 * Math.PI * 220)));

beforeAll(() => {
  audioHost = Bun.serve({ port: 0, fetch: () => new Response(new Uint8Array(4000), { headers: { "Content-Type": "audio/mpeg" } }) });
  setTtsOverride(async (text, lang) => {
    spoken.push({ text, lang });
    return { pcm: new Int16Array(2400), rate: 24000 };
  });
  setSttOverride(async (_a, opts) => {
    sttSeen.push({ lang: opts.lang, candidates: opts.candidates, vocabulary: opts.vocabulary, provider: opts.provider });
    const text = heard.shift() ?? "";
    return { text, provider: opts.provider ?? "gemini", ms: 5 };
  });
});
afterAll(() => {
  setTtsOverride(null);
  setSttOverride(null);
  setTranslateOverride(null);
  setModelCaller(null);
  audioHost.stop(true);
  fakeLive.stop(true);
  fakeRest.stop(true);
  config.ai.geminiApiKey = "";
  delete process.env.GEMINI_LIVE_URL;
  delete process.env.TRANSLATE_API_KEY;
});

const rwLodge = (extra: Record<string, unknown> = {}) =>
  properties.update(pid, {
    country: "RW",
    currency: "RWF",
    languages: serializeSettings({ enabled: ["rw", "en", "fr"], primary: "rw", menu: "auto", greetings: {}, glossary: "Gisenyi = gee-SEN-yee", ...extra } as any),
  });

const post = async (path: string, fields: Record<string, string>) => {
  const res = await app.request(path, { method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  return res.text();
};

describe("turn-based call in Kinyarwanda", () => {
  const base = { sessionId: "ATVId_rw_1", direction: "Inbound", callerNumber: GUEST, destinationNumber: NUMBER };
  const said = (parts: any[]) => ({ candidates: [{ content: { role: "model" as const, parts } }] });

  beforeAll(() => {
    config.ai.geminiApiKey = "";
    resetDatabase(":memory:");
    _resetPrices();
    pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
    rwLodge();
    setModelCaller(async (_m, body) => {
      const last = body.contents[body.contents.length - 1]!;
      const fn = last.parts.find((p) => p.functionResponse)?.functionResponse;
      const text = last.parts.map((p) => p.text ?? "").join(" ");
      if (fn?.name === "check_availability") return said([{ text: "Yego, Lake View Cottage irahari. Mbabikire?" }]);
      if (fn?.name === "hold_booking") return said([{ text: "Nabafatiye Lake View Cottage amajoro abiri." }]);
      if (text.includes("pressed 1")) return said([{ text: "Byemejwe! Murakoze." }]);
      const turn = body.contents.filter((c) => c.role === "user" && c.parts.some((p) => p.inlineData || p.text?.startsWith("[Guest"))).length;
      if (turn === 1) return said([{ functionCall: { name: "check_availability", args: { check_in: checkIn, check_out: checkOut, guests: 2 } } }]);
      const lake = roomTypes.forProperty(pid).find((r) => r.name === "Lake View Cottage")!;
      return said([{ functionCall: { name: "hold_booking", args: { room_type_id: lake.id, check_in: checkIn, check_out: checkOut, guests: 2, guest_name: "Uwase Diane" } } }]);
    });
  });

  test("greets in Kinyarwanda then English, spoken by the Kinyarwanda voice route", async () => {
    spoken.length = 0;
    const xml = await post("/voice/africastalking", { ...base, isActive: "1" });
    expect(xml).toContain("<Play");
    expect(spoken[0]).toMatchObject({ lang: "rw" });
    expect(spoken[0]!.text).toStartWith("Muraho! Murakaza neza kuri");
    expect(spoken[0]!.text).toContain("Hello, welcome to"); // demo lodge forwards the owner's missed calls
  });

  test("guest speaks Kinyarwanda: language detected, reply voiced in Kinyarwanda, call tagged", async () => {
    spoken.length = 0;
    heard = ["Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?"];
    await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioHost.port}/1.mp3` });
    expect(sttSeen.at(-1)).toMatchObject({ lang: "rw", candidates: ["rw", "en", "fr"] });
    expect(sttSeen.at(-1)!.vocabulary).toContain("Lake View Cottage");
    expect(spoken.at(-1)).toEqual({ text: "Yego, Lake View Cottage irahari. Mbabikire?", lang: "rw" });
    expect(calls.bySession(base.sessionId)!.languages).toBe("rw");
  });

  test("hold → keypad prompt in Kinyarwanda only (language known now)", async () => {
    heard = ["Yego, nitwa Uwase Diane"];
    const xml = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioHost.port}/2.mp3` });
    expect(xml).toContain("<GetDigits");
    expect(spoken.some((s) => s.text.startsWith("Mukande 1") && s.lang === "rw")).toBe(true);
    expect(spoken.some((s) => s.text.includes("Press 1"))).toBe(false);
    expect(dbm.db.query<{ language: string }, []>("SELECT language FROM bookings").get()!.language).toBe("rw");
  });

  test("press 1 → Kinyarwanda SMS, deposit left to the owner (no M-Pesa push in Rwanda)", async () => {
    const b = dbm.db.query<{ id: number }, []>("SELECT id FROM bookings").get()!;
    await post(`/voice/africastalking/confirm?booking=${b.id}`, { ...base, isActive: "1", dtmfDigits: "1" });
    const booking = dbm.db.query<{ status: string; payment_status: string }, []>("SELECT status, payment_status FROM bookings").get()!;
    expect(booking).toEqual({ status: "confirmed", payment_status: "none" });
    const guestSms = dbm.db.query<{ body: string }, [string]>("SELECT body FROM messages WHERE to_phone = ? ORDER BY id").all(GUEST).map((m) => m.body);
    expect(guestSms.some((m) => m.includes("cyafashwe") && m.includes("MTN MoMo"))).toBe(true);
    const ownerSms = dbm.db.query<{ body: string }, [string]>("SELECT body FROM messages WHERE to_phone = ? ORDER BY id").all(OWNER).map((m) => m.body);
    expect(ownerSms.some((m) => m.includes("NEW BOOKING") && m.includes("deposit details") && m.includes("Guest language: rw"))).toBe(true);
  });
});

describe("keypad language menu", () => {
  beforeAll(() => {
    config.ai.geminiApiKey = "";
    resetDatabase(":memory:");
    pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
  });

  test("'always': menu before the greeting, each line in its own language; choice greets in that language", async () => {
    rwLodge({ menu: "always" });
    spoken.length = 0;
    const base = { sessionId: "ATVId_menu_1", direction: "Inbound", callerNumber: GUEST, destinationNumber: NUMBER };
    const xml = await post("/voice/africastalking", { ...base, isActive: "1" });
    expect(xml).toMatch(/<GetDigits[^>]*\/voice\/africastalking\/lang/);
    expect(spoken.map((s) => `${s.lang}:${s.text}`)).toEqual(["rw:Ku Kinyarwanda, kanda 1.", "en:For English, press 2.", "fr:Pour le français, appuyez sur 3."]);
    spoken.length = 0;
    await post(`/voice/africastalking/lang?session=${base.sessionId}`, { ...base, isActive: "1", dtmfDigits: "3" });
    expect(spoken[0]!.lang).toBe("fr");
    expect(spoken[0]!.text).toStartWith("Bonjour et bienvenue");
  });

  test("'auto': two unclear turns → the menu is offered after the reply", async () => {
    rwLodge({ menu: "auto" });
    setModelCaller(async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Mutwihanganire?" }] } }] }));
    const base = { sessionId: "ATVId_menu_2", direction: "Inbound", callerNumber: GUEST, destinationNumber: NUMBER };
    await post("/voice/africastalking", { ...base, isActive: "1" });
    heard = ["Hmm", "Ah"];
    const first = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioHost.port}/a.mp3` });
    expect(first).not.toContain("/lang");
    const second = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioHost.port}/b.mp3` });
    expect(second).toMatch(/<GetDigits[^>]*\/voice\/africastalking\/lang/);
  });
});

describe("reasoning in English for Kinyarwanda (pivot through translation)", () => {
  test("guest words are translated to English for the model; the reply is translated back and voiced in Kinyarwanda", async () => {
    config.ai.geminiApiKey = "";
    resetDatabase(":memory:");
    pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
    rwLodge();
    process.env.TRANSLATE_API_KEY = "test";
    const translations: string[] = [];
    setTranslateOverride(async (text, from, to) => {
      translations.push(`${from}>${to}`);
      return from === "rw" ? "Hello, do you have a room for two on Friday?" : "Yego, dufite icyumba ku wa gatanu.";
    });
    let modelSaw = "";
    setModelCaller(async (_m, body) => {
      modelSaw = JSON.stringify(body.contents.at(-1));
      return { candidates: [{ content: { role: "model", parts: [{ text: "Yes, we have a room on Friday." }] } }] };
    });
    spoken.length = 0;
    heard = ["Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?"];
    const base = { sessionId: "ATVId_pivot", direction: "Inbound", callerNumber: GUEST, destinationNumber: NUMBER };
    await post("/voice/africastalking", { ...base, isActive: "1" });
    await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioHost.port}/p.mp3` });
    expect(modelSaw).toContain("translated from Kinyarwanda");
    expect(modelSaw).toContain("Hello, do you have a room for two on Friday?");
    expect(translations).toEqual(["rw>en", "en>rw"]);
    expect(spoken.at(-1)).toEqual({ text: "Yego, dufite icyumba ku wa gatanu.", lang: "rw" });
    delete process.env.TRANSLATE_API_KEY;
    setTranslateOverride(null);
  });
});

describe("cascade brain", () => {
  beforeEach(() => {
    config.ai.geminiApiKey = "";
    resetDatabase(":memory:");
    pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
    rwLodge();
  });

  test("hears a turn, runs a tool through the session, answers in the guest's language", async () => {
    const lang = new CallLanguage({ enabled: ["rw", "en", "fr"], primary: "rw", menu: "auto", greetings: {}, glossary: "" });
    const bodies: any[] = [];
    const engine = new CascadeEngine({
      lang,
      vocabulary: ["Kijani"],
      silenceMs: 300,
      model: async (body) => {
        bodies.push(JSON.parse(JSON.stringify(body)));
        if (!body.contents.some((c: any) => c.parts.some((p: any) => p.functionResponse)))
          return { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "check_availability", args: { check_in: checkIn, check_out: checkOut, guests: 2 } } }] } }] };
        return { candidates: [{ content: { role: "model", parts: [{ text: "Yego, irahari. Mubyifuza?" }] } }] };
      },
    });
    const events: string[] = [];
    let audio = 0;
    await new Promise<void>((done) => {
      engine.start(
        { prompt: "P", firstMessage: "Muraho!", greetingInstruction: "", tools: [] },
        {
          onReady: () => events.push("ready"),
          onAudio: (pcm) => (audio += pcm.length),
          onInterrupted: () => events.push("interrupted"),
          onTranscript: (role, text) => events.push(`${role}:${text}`),
          onTurnEnd: () => {
            events.push("end");
            if (events.filter((e) => e === "end").length === 2) done();
          },
          onToolCalls: (list) => {
            events.push(`tools:${list.map((t) => t.name).join(",")}`);
            engine.sendToolResults(list.map((t) => ({ id: t.id, name: t.name, result: { available: true } })));
          },
          onClosed: () => events.push("closed"),
        },
      );
      heard = ["Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?"];
      setTimeout(() => {
        engine.sendAudio(tone(600), 16000);
        engine.sendAudio(new Int16Array(16000 * 0.5), 16000);
      }, 30);
    });
    expect(events).toEqual(["ready", "agent:Muraho!", "end", "guest:Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?", "tools:check_availability", "agent:Yego, irahari. Mubyifuza?", "end"]);
    expect(audio).toBeGreaterThan(0);
    expect(spoken.at(-1)!.lang).toBe("rw");
    expect(JSON.stringify(bodies[0].contents.at(-1))).toContain("Answer in Kinyarwanda");
    engine.close();
  });

  test("barge-in: the caller talking over the answer interrupts it", async () => {
    const lang = new CallLanguage({ enabled: ["en"], primary: "en", menu: "off", greetings: {}, glossary: "" });
    const engine = new CascadeEngine({ lang, vocabulary: [], silenceMs: 300, model: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] } }] }) });
    let interrupted = false;
    setTtsOverride(async () => {
      await Bun.sleep(200);
      return { pcm: new Int16Array(2400), rate: 24000 };
    });
    engine.start(
      { prompt: "P", firstMessage: "Hello and welcome, how can I help you today?", greetingInstruction: "", tools: [] },
      { onReady() {}, onAudio() {}, onInterrupted: () => (interrupted = true), onTranscript() {}, onTurnEnd() {}, onToolCalls() {}, onClosed() {} },
    );
    await Bun.sleep(20);
    engine.sendAudio(tone(300), 16000);
    expect(interrupted).toBe(true);
    engine.close();
    setTtsOverride(async (text, l) => {
      spoken.push({ text, lang: l });
      return { pcm: new Int16Array(2400), rate: 24000 };
    });
  });
});

describe("realtime call moves to the cascade when the guest switches language", () => {
  test("Gemini Live answers in English; guest speaks Kinyarwanda (routed to the cascade) → handover with context", async () => {
    resetDatabase(":memory:");
    pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
    properties.update(pid, { country: "RW", currency: "RWF", languages: serializeSettings({ enabled: ["en", "rw"], primary: "en", menu: "auto", greetings: {}, glossary: "" }) });
    saveRoute("rw", { pipeline: "cascade" });
    process.env.GEMINI_LIVE_URL = `ws://localhost:${fakeLive.port}/`;
    config.ai.geminiApiKey = "test-key";
    const sink = { played: 0, play(p: Int16Array) { this.played += p.length; }, clear() {}, hangup() {} };
    const session = new LiveSession({ property: properties.byId(pid)!, sessionId: "rt-switch", callerPhone: GUEST, provider: "test", mode: "realtime-test", sink, test: true });
    session.start();
    for (let i = 0; i < 40 && !session.brainLabel.includes("cascade"); i++) await Bun.sleep(50);
    expect(session.lang.current).toBe("rw");
    const lines = calls.transcript(calls.bySession("rt-switch")!);
    expect(lines.some((l) => l.role === "system" && l.text.includes("Language: English → Kinyarwanda"))).toBe(true);
    expect(lines.some((l) => l.role === "system" && l.text.includes("Switched to Simu Desk cascade"))).toBe(true);
    expect(session.brainLabel).toContain("Kinyarwanda");
    session.close();
    saveRoute("rw", {});
  });
});
