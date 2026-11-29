// Language screens: the owner's Languages page (choose, greet, glossary, country, try a language), the
// operator's capability view (routes, review links, applying corrections) and the native-speaker review kit.
import { afterAll, beforeEach, expect, test } from "bun:test";

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties } = await import("../src/repo");
const { setModelCaller } = await import("../src/ai/agent");
const { langSettings } = await import("../src/lang/settings");
const { phrase } = await import("../src/lang/phrases");
const { languageStatus } = await import("../src/lang/capability");
const { routeFor, saveRoute } = await import("../src/lang/routing");
const g = await import("../src/governance");
const { toTemplate } = await import("../src/web/pages/review");

const savedPw = config.adminPassword;
let slug = "";
let pid = 0;
beforeEach(() => {
  config.adminPassword = "admin-secret";
  config.ai.geminiApiKey = "";
  dbm.resetDatabase(":memory:");
  g._resetPrices();
  pid = seedDemo({ atNumber: "+250788100200", ownerPhone: "+250788300400" });
  slug = properties.byId(pid)!.slug;
});
afterAll(() => {
  config.adminPassword = savedPw;
  setModelCaller(null);
  saveRoute("rw", {});
});

const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
const admin = { Authorization: "Basic " + btoa("admin:admin-secret") };
const form = (path: string, fields: Record<string, string | string[]>, headers = owner) => {
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) for (const x of ([] as string[]).concat(v)) body.append(k, x);
  return app.request(path, { method: "POST", headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" }, body });
};

test("owner page: plain statuses, Kinyarwanda offered as being tested; save, greet, glossary, country", async () => {
  let html = await (await app.request(`/dashboard/languages?p=${slug}`, { headers: owner })).text();
  expect(html).toContain("Languages your receptionist speaks");
  expect(html).toContain("Kinyarwanda");
  expect(html).toContain("Being tested");
  expect(html).toContain('href="/dashboard/languages?p=');

  let r = await form(`/dashboard/languages/country?p=${slug}`, { country: "RW" });
  expect(r.status).toBe(302);
  expect(properties.byId(pid)).toMatchObject({ country: "RW", currency: "RWF" });

  r = await form(`/dashboard/languages?p=${slug}`, { enabled: ["en", "rw", "fr"], primary: "rw", menu: "always" });
  expect(decodeURIComponent(r.headers.get("location")!.replace(/\+/g, " "))).toContain("still being tested");
  expect(langSettings(properties.byId(pid)!)).toMatchObject({ enabled: ["rw", "en", "fr"], primary: "rw", menu: "always" });

  await form(`/dashboard/languages/greetings?p=${slug}`, { greeting_rw: "Muraho neza! Hano ni Kijani.", greeting_en: "" });
  await form(`/dashboard/languages/glossary?p=${slug}`, { glossary: "Gisenyi = gee-SEN-yee" });
  const s = langSettings(properties.byId(pid)!);
  expect(s.greetings).toEqual({ rw: "Muraho neza! Hano ni Kijani." });
  expect(s.glossary).toBe("Gisenyi = gee-SEN-yee");
  html = await (await app.request(`/dashboard/languages?p=${slug}`, { headers: owner })).text();
  expect(html).toContain("you collect it by MTN MoMo or Airtel Money");

  // At least one language.
  r = await form(`/dashboard/languages?p=${slug}`, { primary: "rw" });
  expect(decodeURIComponent(r.headers.get("location")!.replace(/\+/g, " "))).toContain("Choose at least one language");
});

test("try a language: a real turn in that language, holds released, nothing texted", async () => {
  setModelCaller(async (_m, body) => {
    const sys = body.systemInstruction!.parts[0]!.text;
    expect(sys).toContain("Start in Kinyarwanda");
    return { candidates: [{ content: { role: "model", parts: [{ text: "Yego, dufite icyumba." }] } }] };
  });
  const r = await form(`/dashboard/languages/try?p=${slug}`, { lang: "rw", text: "Muraho, mufite icyumba cy'abantu babiri?" });
  const j = (await r.json()) as any;
  expect(j.reply).toBe("Yego, dufite icyumba.");
  expect(j.heard).toBe("Kinyarwanda");
  expect(dbm.db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM messages").get()!.n).toBe(0);
});

test("operator: matrix, pin a route, review link → review kit → corrections applied to the fixed phrases", async () => {
  let html = await (await app.request("/admin/languages", { headers: admin })).text();
  expect(html).toContain("Capability matrix");
  expect(html).toContain("Kinyarwanda");
  expect(html).toContain("Experimental");
  expect(html).toContain("Gemini's text models don't officially list it");

  await form("/admin/languages/rw/route", { pipeline: "cascade", stt: "", llm: "", tts: "" }, admin);
  expect(routeFor("rw").pipeline).toBe("cascade");

  await form("/admin/languages/rw/review-link", { label: "Kigali staff" }, admin);
  const token = dbm.db.query<{ token: string }, []>("SELECT token FROM review_links").get()!.token;
  html = await (await app.request(`/review/${token}`)).text();
  expect(html).toContain("Help Simu Desk speak Kinyarwanda");
  expect(html).toContain("Muraho! Murakaza neza kuri Lake Kivu Lodge.");
  expect(html).toContain("Muraho, mufite icyumba cy");

  // Rate a spoken phrase with a correction (sample lodge name turns back into the placeholder).
  let r = await app.request(`/review/${token}/rate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reviewer: "Aline", kind: "phrase", key: "greeting.standard", natural: "4", clear: "5", correct: "0", correction: "Muraho! Murakaza neza muri Lake Kivu Lodge. Twabafasha iki?" }),
  });
  expect(((await r.json()) as any).ok).toBe(true);
  const rows = dbm.db.query<{ item_kind: string; correction: string; rating_natural: number | null }, []>("SELECT item_kind, correction, rating_natural FROM language_reviews ORDER BY item_kind").all();
  expect(rows.map((x) => x.item_kind)).toEqual(["phrase", "tts"]);
  expect(rows[0]!.correction).toBe("Muraho! Murakaza neza muri {lodge}. Twabafasha iki?");

  // Record a clip.
  const wav = new Uint8Array(4044);
  wav.set([..."RIFF"].map((c) => c.charCodeAt(0)));
  r = await app.request(`/review/${token}/clip?key=rw.avail`, { method: "POST", headers: { "Content-Type": "audio/wav", "x-reviewer": "Aline" }, body: wav });
  expect(((await r.json()) as any).ok).toBe(true);
  expect(dbm.db.query<{ reference: string }, []>("SELECT reference FROM review_clips").get()!.reference).toStartWith("Muraho, mufite icyumba");

  html = await (await app.request("/admin/languages", { headers: admin })).text();
  expect(html).toContain("Suggested wording");
  expect(html).toContain("1 recorded clips from 1 people");
  r = await form("/admin/languages/rw/phrase", { key: "greeting.standard", text: "Muraho! Murakaza neza muri {lodge}. Twabafasha iki?" }, admin);
  expect(phrase("rw", "greeting.standard", { lodge: "X" })).toBe("Muraho! Murakaza neza muri X. Twabafasha iki?");
  // Dropping a placeholder is refused.
  r = await form("/admin/languages/rw/phrase", { key: "greeting.standard", text: "Muraho!" }, admin);
  expect(decodeURIComponent(r.headers.get("location")!.replace(/\+/g, " "))).toContain("Keep {lodge}");

  // Revoked links stop working.
  await form(`/admin/review-links/${token}/revoke`, {}, admin);
  expect((await app.request(`/review/${token}`)).status).toBe(404);
  expect(languageStatus("rw")!.status).toBe("experimental"); // one reviewer is nowhere near the bar
});

test("toTemplate only replaces the placeholders a phrase actually has", () => {
  expect(toTemplate("Kanda 1 ku Kinyarwanda", "menu_item", "rw")).toBe("Kanda {n} ku Kinyarwanda");
  expect(toTemplate("Murakoze cyane, Diane", "goodbye", "rw")).toBe("Murakoze cyane, Diane");
});
