// Multilingual core: language identification, the per-call language manager, capability status, routing,
// prompts, phrase packs, and guest texts / deposits per market.
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { properties } from "../src/repo";
import { detectLanguage, requestedLanguage } from "../src/lang/detect";
import { CallLanguage } from "../src/lang/state";
import { langSettings, defaultSettings, serializeSettings } from "../src/lang/settings";
import { languageStatus, recordEvidence } from "../src/lang/capability";
import { routeFor, saveRoute } from "../src/lang/routing";
import { PACKS, PHRASE_KEYS, phrase, phraseOverrideKey } from "../src/lang/phrases";
import { LANGUAGES } from "../src/lang/languages";
import { greeting, systemPrompt } from "../src/ai/prompt";
import { depositMethod, smsLanguage } from "../src/flows";
import { _resetPrices, setSetting } from "../src/governance";
import { MIXED, UTTERANCES } from "../src/lang/corpus";

let pid: number;
beforeEach(() => {
  resetDatabase(":memory:");
  _resetPrices();
  pid = seedDemo({ atNumber: "+250788100200", ownerPhone: "+250788300400" });
});
afterAll(() => {
  delete process.env.STT_URL_RW;
  delete process.env.TRANSLATE_API_KEY;
});

const rwLodge = (s: Partial<ReturnType<typeof langSettings>> = {}) => {
  properties.update(pid, { country: "RW", currency: "RWF", languages: serializeSettings({ enabled: ["rw", "en", "fr"], primary: "rw", menu: "auto", greetings: {}, glossary: "", ...s }) });
  return properties.byId(pid)!;
};

describe("language identification", () => {
  test("labelled corpus: ≥ 90% per language, Kinyarwanda never taken for Swahili", () => {
    const byLang: Record<string, { ok: number; n: number; wrong: string[] }> = {};
    for (const x of UTTERANCES) {
      const d = detectLanguage(x.text);
      const r = (byLang[x.lang] ??= { ok: 0, n: 0, wrong: [] });
      r.n++;
      if (d.lang === x.lang) r.ok++;
      else r.wrong.push(`${x.text} → ${d.lang}`);
      if (x.lang === "rw") expect(d.lang).not.toBe("sw");
      if (x.lang === "sw") expect(d.lang).not.toBe("rw");
    }
    for (const [lang, r] of Object.entries(byLang)) {
      if (r.ok / r.n < 0.9) throw new Error(`${lang}: ${r.ok}/${r.n}\n${r.wrong.join("\n")}`);
    }
  });

  test("mixed turns name the main language and the mixed-in one", () => {
    for (const m of MIXED) {
      const d = detectLanguage(m.text);
      expect(d.lang).toBe(m.lang);
      expect(d.secondary).toBe(m.with);
    }
  });

  test("too little to go on → und", () => {
    for (const t of ["", "Hmm", "OK", "Kevin"]) expect(detectLanguage(t).lang).toBe("und");
  });

  test("explicit requests", () => {
    expect(requestedLanguage("Can you speak French please?")).toBe("fr");
    expect(requestedLanguage("Parlez-vous français ?")).toBe("fr");
    expect(requestedLanguage("Mwavuga mu Kinyarwanda?")).toBe("rw");
    expect(requestedLanguage("Tuongee kwa Kiswahili tafadhali")).toBe("sw");
    expect(requestedLanguage("In English please")).toBe("en");
    expect(requestedLanguage("English")).toBe("en");
    expect(requestedLanguage("I speak English and I want a room")).toBeNull();
  });
});

describe("call language manager", () => {
  const settings = { enabled: ["rw", "en", "fr"], primary: "rw", menu: "auto" as const, greetings: {}, glossary: "" };

  test("adopts the guest's language on the first turn, switches at once on strong evidence", () => {
    const l = new CallLanguage(settings);
    expect(l.current).toBe("rw");
    expect(l.observeGuest("Hello, do you have a room for two people this Friday?").lang).toBe("en");
    const o = l.observeGuest("Igiciro ni angahe ku ijoro rimwe?");
    expect(o.lang).toBe("rw");
    expect(o.switchedFrom).toBe("en");
    expect(l.heardLanguages).toEqual(["en", "rw"].sort((a, b) => (a === "en" ? -1 : 1)));
  });

  test("weak evidence needs two turns in a row (one French word doesn't flip the call)", () => {
    const l = new CallLanguage(settings);
    l.observeGuest("Hello, do you have a room for two people this Friday?");
    expect(l.observeGuest("Ok merci").lang).toBe("en");
    expect(l.observeGuest("Oui d'accord").lang).toBe("fr");
  });

  test("an explicit request wins and sticks against weak evidence", () => {
    const l = new CallLanguage(settings);
    l.observeGuest("Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?");
    expect(l.observeGuest("Can you speak French please?").lang).toBe("fr");
    expect(l.chosen).toBe(true);
    expect(l.observeGuest("ok thanks").lang).toBe("fr");
    expect(l.note()).toContain("Answer in French");
  });

  test("mixing keeps the current language", () => {
    const l = new CallLanguage(settings);
    l.observeGuest("Muraho, mufite icyumba?");
    const o = l.observeGuest("Ndashaka icyumba for two people ku wa gatanu");
    expect(o.lang).toBe("rw");
    expect(o.mixing).toBe("en");
  });

  test("a language the lodge doesn't offer: say so, then offer the menu after two unclear turns", () => {
    const l = new CallLanguage({ ...settings, enabled: ["rw", "en"] });
    const a = l.observeGuest("Habari, mna chumba kwa watu wawili wikendi hii?");
    expect(a.unsupported).toBe("sw");
    expect(a.offerMenu).toBe(false);
    expect(l.note(a)).toContain("doesn't offer");
    const b = l.observeGuest("Bei ni ngapi kwa usiku mmoja?");
    expect(b.offerMenu).toBe(true);
    expect(l.observeGuest("").offerMenu).toBe(false); // offered once per call
  });

  test("menu off never offers; keypad selection sets the language", () => {
    const l = new CallLanguage({ ...settings, menu: "off" });
    l.observeGuest("");
    expect(l.observeGuest("").offerMenu).toBe(false);
    expect(l.select("fr")).toBe(true);
    expect(l.current).toBe("fr");
    expect(l.select("sw")).toBe(false);
  });

  test("provider language guess is overruled by strong text evidence (Kinyarwanda heard as Swahili)", () => {
    const l = new CallLanguage(settings);
    expect(l.observeGuest("Muraho, mufite icyumba cy'abantu babiri ku wa gatanu?", { lang: "sw", confidence: 0.8 }).lang).toBe("rw");
  });
});

describe("capability status", () => {
  test("starting point: English and Swahili full, French limited, Kinyarwanda experimental, Kirundi unsupported", () => {
    expect(languageStatus("en")!.status).toBe("full");
    expect(languageStatus("sw")!.status).toBe("full");
    expect(languageStatus("fr")!.status).toBe("limited");
    const rw = languageStatus("rw")!;
    expect(rw.status).toBe("experimental");
    expect(rw.reasons.join(" ")).toContain("Gemini's text models don't officially list it");
    expect(rw.capabilities.find((c) => c.capability === "llm")!.provider).toBe("google-translate");
    expect(languageStatus("rn")!.status).toBe("unsupported");
    // Every catalogued language gets a status without throwing.
    for (const l of LANGUAGES) expect(languageStatus(l.code)!.status).toBeTruthy();
  });

  test("measurements and native reviews move Kinyarwanda up — and a failed measurement moves French down", () => {
    recordEvidence({ lang: "rw", capability: "stt", provider: "openai-compatible", metric: "cer", value: 0.08, n: 40, source: "eval-real", detail: "" });
    recordEvidence({ lang: "rw", capability: "task", provider: "gemini", metric: "completion", value: 0.9, n: 10, source: "eval-text", detail: "" });
    expect(languageStatus("rw")!.status).toBe("limited");
    const ins = db.query("INSERT INTO language_reviews (token, lang, item_kind, item_key, rating_natural, rating_clear, reviewer, created_at) VALUES ('t', 'rw', ?, ?, 4, 4, ?, 'now')");
    for (let i = 0; i < 20; i++) {
      ins.run("tts", `k${i}`, `r${i % 4}`);
      ins.run("reply", `k${i}`, `r${i % 4}`);
    }
    expect(languageStatus("rw")!.status).toBe("full");
    recordEvidence({ lang: "fr", capability: "stt", provider: "gemini", metric: "cer", value: 0.3, n: 30, source: "eval-real", detail: "" });
    const fr = languageStatus("fr")!;
    expect(fr.status).toBe("experimental");
    expect(fr.reasons[0]).toContain("Speech recognition missed the bar");
  });

  test("synthetic (TTS→STT) results never upgrade a language on their own", () => {
    recordEvidence({ lang: "rw", capability: "stt", provider: "gemini", metric: "cer", value: 0.02, n: 100, source: "eval-synthetic", detail: "" });
    expect(languageStatus("rw")!.status).toBe("experimental");
  });
});

describe("routing", () => {
  test("Kinyarwanda: Gemini Live by default; a speech server or translation key moves it to the cascade", () => {
    expect(routeFor("rw")).toMatchObject({ pipeline: "live", stt: "gemini", llm: "native", tts: "gemini" });
    process.env.STT_URL_RW = "http://speech-asr:8010";
    expect(routeFor("rw")).toMatchObject({ pipeline: "cascade", stt: "openai-compatible" });
    delete process.env.STT_URL_RW;
    process.env.TRANSLATE_API_KEY = "k";
    expect(routeFor("rw")).toMatchObject({ pipeline: "cascade", llm: "pivot" });
    expect(routeFor("fr").llm).toBe("native"); // documented languages never pivot
    delete process.env.TRANSLATE_API_KEY;
  });

  test("operator pin wins", () => {
    saveRoute("en", { pipeline: "cascade" });
    expect(routeFor("en").pipeline).toBe("cascade");
    saveRoute("en", {});
    expect(routeFor("en").pipeline).toBe("live");
  });
});

describe("prompts, greetings and phrase packs", () => {
  test("every pack has every phrase with the same placeholders as English", () => {
    const vars = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
    for (const pack of Object.values(PACKS))
      for (const k of PHRASE_KEYS) {
        expect(pack.text[k]?.length).toBeGreaterThan(0);
        expect(`${pack.lang}:${k}:${vars(pack.text[k])}`).toBe(`${pack.lang}:${k}:${vars(PACKS.en!.text[k])}`);
      }
    expect(PACKS.rw!.reviewed).toBe(false);
  });

  test("operator corrections from the review kit replace the built-in line", () => {
    setSetting(phraseOverrideKey("rw", "say_again"), "Mwongere musubiremo?");
    expect(phrase("rw", "say_again")).toBe("Mwongere musubiremo?");
  });

  test("Rwandan lodge: prompt speaks of Rwanda, francs and MoMo; no automatic M-Pesa promise", () => {
    const p = rwLodge();
    const prompt = systemPrompt(p, "phone", "+250788111222");
    expect(prompt).toContain("Rwanda");
    expect(prompt).toContain("Kinyarwanda, English and French");
    expect(prompt).toContain("Start in Kinyarwanda");
    expect(prompt).toContain("RWF");
    expect(prompt).toContain("MTN MoMo");
    expect(prompt).toContain("Never promise an automatic payment prompt");
    expect(prompt).toContain("read back in the guest's language");
    expect(prompt).not.toContain("Kenya");
  });

  test("greetings: first two languages, owner's own greeting, single-language after a keypad choice", () => {
    const p = rwLodge();
    expect(greeting(p, "standard")).toBe(`Muraho! Murakaza neza kuri ${p.name}. Nabafasha iki? Hello and welcome. How can I help you today?`);
    expect(greeting(p, "standard", "fr")).toBe(`Bonjour et bienvenue à ${p.name}. Comment puis-je vous aider ?`);
    const own = rwLodge({ greetings: { rw: "Muraho neza! Hano ni Lake Kivu Lodge." } });
    expect(greeting(own, "standard")).toStartWith("Muraho neza! Hano ni Lake Kivu Lodge.");
    // Kenyan lodges keep their Swahili + English greeting.
    properties.update(pid, { country: "KE", languages: "" });
    expect(greeting(properties.byId(pid)!, "standard")).toContain("Habari! Karibu");
  });

  test("defaults per market: Rwanda starts with English and French; Kinyarwanda is an explicit opt-in", () => {
    expect(defaultSettings({ country: "RW" }).enabled).toEqual(["en", "fr"]);
    expect(defaultSettings({ country: "KE" }).enabled).toEqual(["sw", "en"]);
    expect(langSettings({ country: "RW", languages: '{"enabled":["rw","xx","en"],"primary":"xx"}' })).toMatchObject({ enabled: ["rw", "en"], primary: "rw" });
  });
});

describe("guest texts and deposits per market", () => {
  test("Rwanda: texts in the booking language, deposit collected by the owner (no M-Pesa push)", () => {
    const p = rwLodge();
    expect(smsLanguage({ language: "rw" }, p)).toBe("rw");
    expect(smsLanguage({ language: "" }, p)).toBe("rw");
    expect(depositMethod({ deposit: 20000, guest_phone: "+250788111222" }, p)).toBe("manual");
    expect(phrase("rw", "sms.deposit_manual", { deposit: "RWF 20,000", money_app: "MTN MoMo or Airtel Money" })).toContain("MTN MoMo");
  });

  test("Kenya: M-Pesa push only for Kenyan numbers", () => {
    properties.update(pid, { country: "KE" });
    const p = properties.byId(pid)!;
    expect(depositMethod({ deposit: 5000, guest_phone: "+254712345678" }, p)).toBe("mpesa");
    expect(depositMethod({ deposit: 5000, guest_phone: "+250788111222" }, p)).toBe("manual");
    expect(depositMethod({ deposit: 0, guest_phone: "+254712345678" }, p)).toBe("none");
  });
});
