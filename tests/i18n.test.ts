// The lodge's own platform in the owner's language: every dashboard page in French, Swahili and Kinyarwanda with no
// English left except names, brands and the lodge's own content; pages still work the same (forms, scripts); the
// owner's alerts, call summaries prompt and USSD menu follow the language; guests are unaffected.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

process.env.MOBILE_MONEY_MODE = "demo";
const dbm = await import("../src/db");
const { config } = await import("../src/config");
const { app } = await import("../src/app");
const { properties, faqs, roomTypes } = await import("../src/repo");
const { translateHtml, sentencesOf } = await import("../src/i18n/html");
const { lookup, localizeDates, tr } = await import("../src/i18n/catalog");
const { ownerLang, ownerText, setOwnerLang } = await import("../src/i18n/owner");
const { ROWS } = await import("../src/i18n/strings");
const { seedLodges, pagesFor } = await import("./fixtures/lodges");

const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
const get = (path: string, cookie = "") => app.fetch(new Request(`http://localhost${path}`, { headers: { ...auth, ...(cookie ? { cookie } : {}) } }));
let ids = { ke: 0, rw: 0, empty: 0 };

/** Text that is allowed to stay as it is: names, brands, codes, the lodge's own words, sample guest speech. */
function allowed(key: string, data: Set<string>): boolean {
  let k = key.replace(/<\/?[a-z]+>|\[\[\d+\]\]/g, " ").replace(/\s+/g, " ").trim();
  if (data.has(k)) return true;
  // Take out the lodge's own words, names, numbers, references, brands and codes: is any English left?
  for (const d of [...data].sort((a, b) => b.length - a.length)) if (d.length > 3) k = k.split(d).join(" ");
  k = k
    .replace(/Guest\d Name|SD-[A-Z0-9]{4}|Kigali Hills Lodge|Kijani Lakeview Cottages|Empty Lodge|Garden Cottage|Lake View Cottage|Family Banda|Wanjiku|Moi South Lake Road|Naivasha|Amina Otieno/g, " ")
    .replace(/Africa's Talking → USSD → Service codes →|Africa's Talking|Airtel Money|IremboPay|Paypack|M-Pesa|MTN MoMo|MTN|SautiKit|Vapi|Kore|ElevenLabs Agents|Google Gemini Live|Google Gemini|OpenAI Realtime|Simu Desk|gemini-[\d.]+-live|Français|Kiswahili|Ikinyarwanda|English|QWE123|bad key/g, " ")
    .replace(/\b(KES|RWF)\b|[+\d][\d ,.:]*|\S+…|\S*[/_@]\S*|\b[A-Z]{2,3}\b|"[^"]*"|\b(Habari|Hello)\b[\s\S]*/g, " ")
    .replace(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, " ")
    .replace(/\b[a-z][a-z0-9-]*\b(?![\s\S]*\b[a-z]{3,}\s[a-z]{3,})/g, (w) => (/^(gpt-realtime|marin|mtnrwanda|us|en|gemini-[\d.]+-live)$/.test(w) ? " " : w));
  return !/\p{L}{2,}/u.test(k);
}

beforeAll(async () => {
  dbm.resetDatabase(":memory:");
  ids = await seedLodges();
});
afterAll(() => {
  delete process.env.MOBILE_MONEY_MODE;
});

describe("the catalogue", () => {
  test("every row has all four languages, with the same placeholders and tags", () => {
    const shape = (s: string) => [...s.matchAll(/\{(\w+)\}|\[\[\d+\]\]|<\/?[a-z]+>/g)].map((m) => m[0]).sort().join(",");
    const seen = new Map<string, string>();
    for (const r of ROWS) {
      expect(r.length).toBe(4);
      for (const t of r) expect(t.trim().length).toBeGreaterThan(0);
      for (const t of r.slice(1)) expect(`${r[0]} → ${shape(t)}`).toBe(`${r[0]} → ${shape(r[0])}`);
      if (seen.has(r[0])) expect(JSON.stringify(r.slice(1))).toBe(seen.get(r[0])!);
      seen.set(r[0], JSON.stringify(r.slice(1)));
    }
  });

  test("placeholders, plurals by number, sentences on their own, and dates in the language", () => {
    expect(lookup("fr", "3 bookings")).toBe("3 réservations");
    expect(lookup("sw", "Cancel SD-7K3Q?")).toBe("Ghairi SD-7K3Q?");
    // A numbers-only placeholder can't swallow words.
    expect(lookup("fr", "Lake of dreams")).toBeNull();
    // Each sentence on its own: one that changes doesn't stop the rest.
    expect(lookup("fr", "Guests call +254711. Unknown sentence here.")).toBe("Les clients appellent le +254711. Unknown sentence here.");
    expect(localizeDates("fr", "Tue 15 Dec")).toBe("mar. 15 déc.");
    expect(localizeDates("rw", "Monday 14 December")).toContain("Ukuboza");
    // "May" is only a month next to a number.
    expect(localizeDates("fr", "You May leave")).toBe("You May leave");
    expect(tr("sw", "Simu Desk: WhatsApp message from {phone}{language}: \"{text}\". Please reply on WhatsApp.", { phone: "+49", language: "", text: "Hi" })).toContain("Tafadhali jibu");
  });

  test("sentences keep their links and formatting, and code is never touched", () => {
    const html = `<main><p>Answers questions using only <a href="/dashboard/knowledge?p=x">what you've told it</a>. If it doesn't know, it says so.</p><p>Set <code>Copy</code> now</p><script>var t='Copy'</script></main>`;
    const out = translateHtml(html, "fr");
    expect(out).toContain(`Répond aux questions uniquement avec <a href="/dashboard/knowledge?p=x">ce que vous lui avez dit</a>.`);
    expect(out).toContain("<code>Copy</code>");
    expect(out).toContain("var t='Copy'");
    expect(sentencesOf(`<p translate="no">Bookings</p>`)).toEqual([]);
  });
});

describe("every lodge page in each language", () => {
  for (const lang of ["fr", "sw", "rw"] as const)
    test(`${lang}: nothing left in English but names, brands and the lodge's own words`, async () => {
      const data = new Set<string>();
      for (const pid of [ids.ke, ids.rw, ids.empty]) {
        const p = properties.byId(pid)!;
        for (const s of [p.name, p.location, p.description, p.directions]) if (s) data.add(s.trim());
        for (const f of faqs.forProperty(pid)) data.add(f.question.trim()), data.add(f.answer.trim());
        for (const r of roomTypes.forProperty(pid)) data.add(r.name), data.add(r.description.trim());
      }
      const left = new Map<string, string>();
      for (const pid of [ids.ke, ids.rw, ids.empty])
        for (const path of pagesFor(pid)) {
          const res = await get(path, `sd_lang=${lang}`);
          if (res.status === 302) continue;
          expect(res.status).toBe(200);
          expect(await res.text()).toContain(`<html lang="${lang}"`);
          // What the English page says that the catalogue can't translate:
          const en = await (await get(path)).text();
          translateHtml(en, lang, { add: (k) => !allowed(k, data) && left.set(k, path.split("?")[0]!) });
        }
      expect([...left.entries()].map(([k, p]) => `${p}: ${k}`)).toEqual([]);
    });

  test("a translated page works the same: same forms, fields, buttons and scripts", async () => {
    for (const path of pagesFor(ids.rw).slice(0, 17)) {
      const res = await get(path);
      if (res.status !== 200) continue;
      const en = await res.text();
      const rw = await (await get(path, "sd_lang=rw")).text();
      // The translated page carries one more script: the page script's own strings.
      for (const tag of ["<form", "<input", "<button", "<select", "<textarea", "<script", "<dialog", "<a "])
        expect(`${path} ${tag} ${rw.split(tag).length}`).toBe(`${path} ${tag} ${en.split(tag).length + (tag === "<script" ? 1 : 0)}`);
    }
  });

  test("the operator's admin pages stay in English", async () => {
    const res = await app.fetch(new Request("http://localhost/admin/login", { headers: { cookie: "sd_lang=fr" } }));
    const html = await res.text();
    expect(html).not.toContain(`<html lang="fr"`);
    expect(html).not.toContain("SD_T");
  });
});

describe("choosing the language", () => {
  test("Settings sets it for the lodge, or only for this device", async () => {
    const p = properties.byId(ids.rw)!;
    const post = (lang: string, device: boolean) =>
      app.fetch(
        new Request(`http://localhost/dashboard/settings/language?p=${p.slug}`, {
          method: "POST",
          headers: { ...auth, "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ lang, ...(device ? { device: "1" } : {}) }),
        }),
      );
    let res = await post("rw", false);
    expect(res.status).toBe(302);
    expect(ownerLang(p)).toBe("rw");
    expect(res.headers.get("set-cookie")).toContain("sd_lang=;");
    let page = await (await get(`/dashboard?p=${p.slug}`)).text();
    expect(page).toContain(`<html lang="rw"`);
    expect(page).toContain("Uyu munsi");
    // One device in French; the lodge stays in Kinyarwanda.
    res = await post("fr", true);
    expect(res.headers.get("set-cookie")).toContain("sd_lang=fr");
    expect(ownerLang(p)).toBe("rw");
    page = await (await get(`/dashboard?p=${p.slug}`, "sd_lang=fr")).text();
    expect(page).toContain(`<html lang="fr"`);
    // The toast after saving, and the page script's own strings, come in the language too.
    page = await (await get(`/dashboard/settings?p=${p.slug}&msg=Language+saved.`, "sd_lang=fr")).text();
    expect(page).toContain(`"Language saved.":"Langue enregistrée."`);
    expect(page).toContain(`"Notifications are on for this device.":"Les notifications sont activées sur cet appareil."`);
    expect((await post("klingon", false)).headers.get("location")).toContain("err=");
    setOwnerLang(p.id, "en");
  });
});

describe("the owner's alerts and USSD", () => {
  test("booking alerts go out in the lodge's language, sentence by sentence; the guest's text doesn't change", async () => {
    const p = properties.byId(ids.ke)!;
    setOwnerLang(p.id, "fr");
    const { createHold } = await import("../src/booking");
    const { finalizeBooking } = await import("../src/flows");
    const room = roomTypes.forProperty(p.id)[0]!;
    const before = dbm.db.query<{ n: number }, []>("SELECT MAX(id) AS n FROM messages").get()!.n ?? 0;
    const b = createHold({ propertyId: p.id, roomTypeId: room.id, guestName: "Amina", guestPhone: "+254712000999", checkIn: "2027-03-01", checkOut: "2027-03-03", guests: 2 });
    await finalizeBooking(b.id);
    const msgs = dbm.db.query<{ to_phone: string; body: string; kind: string }, [number]>("SELECT to_phone, body, kind FROM messages WHERE id > ?").all(before);
    const owner = msgs.find((m) => m.kind === "owner-alert")!;
    expect(owner.body).toStartWith("Simu Desk: NOUVELLE RÉSERVATION");
    expect(owner.body).toContain("Acompte demandé par M-Pesa.");
    expect(owner.body).toContain("lun. 1 mars");
    const guest = msgs.find((m) => m.kind === "guest-confirmation")!;
    expect(guest.body).not.toContain("NOUVELLE");
    expect(guest.body).not.toContain("Acompte");
    setOwnerLang(p.id, "en");
  });

  test("a sentence the catalogue doesn't know stays in English rather than being garbled", () => {
    expect(ownerText("sw", "Simu Desk: please call back +254712 - wants a cot. Unknown words.")).toBe("Simu Desk: tafadhali mpigie +254712 - wants a cot. Unknown words.");
  });

  test("the USSD menu follows the lodge's language", async () => {
    const { handleUssd } = await import("../src/channels/ussd");
    const p = properties.byId(ids.ke)!;
    setOwnerLang(p.id, "rw");
    const menu = handleUssd({ phoneNumber: p.owner_phone, text: "" });
    expect(menu).toStartWith("CON ");
    expect(menu).toContain("1. Ibyumba by'iri joro");
    expect(menu).toContain("2. Abaza uyu munsi");
    expect(handleUssd({ phoneNumber: p.owner_phone, text: "9" })).toBe("END Amahitamo si yo.");
    setOwnerLang(p.id, "en");
    expect(handleUssd({ phoneNumber: p.owner_phone, text: "" })).toContain("1. Tonight's rooms");
  });
});
