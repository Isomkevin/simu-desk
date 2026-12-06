// The owner's language for the lodge dashboard, alerts and summaries: English, French, Swahili or Kinyarwanda.
// Catalogues are keyed by the English text exactly as the page shows it (whitespace collapsed). A key may hold
// {placeholders} for text that changes ("{n} bookings today"); the translation uses the same names. Dates written
// the English way ("Tue 15 Dec", "Monday 15 December") are put into the language's own words wherever they appear.
//
// Packs other than English were written without a native-speaker review: owners can report wording through the
// review kit, the same as the receptionist's phrases.
import { fr } from "./fr";
import { rw } from "./rw";
import { sw } from "./sw";

export type Lang = "en" | "fr" | "sw" | "rw";
export const UI_LANGS: { code: Lang; name: string; native: string }[] = [
  { code: "en", name: "English", native: "English" },
  { code: "fr", name: "French", native: "Français" },
  { code: "sw", name: "Swahili", native: "Kiswahili" },
  { code: "rw", name: "Kinyarwanda", native: "Ikinyarwanda" },
];
export const isUiLang = (x: unknown): x is Lang => UI_LANGS.some((l) => l.code === x);

export const CATALOGS: Record<Exclude<Lang, "en">, Record<string, string>> = { fr, sw, rw };

const NUMERIC = /^(n|m|d|a|b|pct|count)\d*$/;

interface Pattern {
  key: string;
  re: RegExp;
  names: string[];
  value: string;
}
const compiled = new Map<string, Pattern[]>();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function patterns(lang: Exclude<Lang, "en">): Pattern[] {
  let list = compiled.get(lang);
  if (list) return list;
  list = [];
  for (const [key, value] of Object.entries(CATALOGS[lang])) {
    if (!/\{\w+\}/.test(key)) continue;
    const names: string[] = [];
    const src = key
      .split(/(\{\w+\})/)
      .map((part) => {
        const m = /^\{(\w+)\}$/.exec(part);
        if (!m) return esc(part);
        names.push(m[1]!);
        // {n}, {m}, {d}, {a}, {b}, {pct}: numbers only, so "{a} of {b}" can't swallow a sentence.
        return NUMERIC.test(m[1]!) ? "([\\d.,]+)" : "(.+?)";
      })
      .join("");
    list.push({ key, re: new RegExp(`^${src}$`, "s"), names, value });
  }
  // More specific (longer fixed text) first.
  list.sort((a, b) => b.re.source.replace(/\(\.\+\?\)/g, "").length - a.re.source.replace(/\(\.\+\?\)/g, "").length);
  compiled.set(lang, list);
  return list;
}

/** The translation of `text`, or null when the catalogue doesn't have it. */
export function lookup(lang: Lang, text: string, depth = 0): string | null {
  if (lang === "en" || !(lang in CATALOGS)) return null;
  const cat = CATALOGS[lang as Exclude<Lang, "en">];
  const exact = cat[text];
  if (exact !== undefined) return exact;
  if (depth < 3)
    for (const p of patterns(lang as Exclude<Lang, "en">)) {
      const m = p.re.exec(text);
      if (!m) continue;
      const vars: Record<string, string> = {};
      p.names.forEach((n, i) => (vars[n] = m[i + 1]!));
      // A placeholder that swallowed a sentence boundary matched too much ("{total}." eating the next sentences).
      if (Object.values(vars).some((v) => /[.!?]\s+[A-Z"“(]/.test(v))) continue;
      // A captured piece may itself be catalogue text ("Next: {step}"); dates inside are put into the language.
      let translatedPart = false;
      const out = p.value.replace(/\{(\w+)\}/g, (all, n: string) => {
        if (!(n in vars)) return all;
        const t = lookup(lang, vars[n]!, depth + 1);
        if (t !== null) translatedPart = true;
        return t ?? localizeDates(lang, vars[n]!);
      });
      // A pattern whose own words are the same in both languages ("{title} · Simu Desk") only translates when what it
      // holds does: otherwise an untranslated title would pass for a translated one.
      if (translatedPart || p.value.replace(/\{\w+\}/g, "") !== p.key.replace(/\{\w+\}/g, "")) return out;
    }
  // Several sentences: each on its own, so a sentence that changes doesn't stop the others being translated.
  if (depth === 0) {
    const parts = text.split(/(?<=[.!?])\s+(?=[A-Z"“(<\[+])/);
    if (parts.length > 1) {
      let any = false;
      const out = parts.map((s) => {
        const t = lookup(lang, s, 1);
        if (t !== null) any = true;
        return t ?? localizeDates(lang, s);
      });
      if (any) return out.join(" ");
    }
  }
  // A date on its own ("Tue 15 Dec") needs no catalogue entry.
  return isJustDate(text) ? localizeDates(lang, text) : null;
}

/** Text that is only a date (and numbers or punctuation around it). */
export function isJustDate(text: string): boolean {
  const rest = text.replace(DATE_RE, " ").replace(/[\d\s.,:;–—\-/()]+/g, "");
  return rest.length === 0 && (text.match(DATE_RE)?.length ?? 0) > 0;
}

/** Translate a whole message (owner alerts, push titles): the catalogue, else the English as written. */
export function tr(lang: Lang, text: string, vars: Record<string, string | number> = {}): string {
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? String(vars[k]) : all));
  if (lang === "en") return fill(text);
  const t = CATALOGS[lang as Exclude<Lang, "en">]?.[text];
  return fill(t ?? text);
}

// ── Dates ─────────────────────────────────────────────────────────────────────────────────────────────────────

const EN_DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const EN_DAYS_LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const EN_MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const names = new Map<string, Record<string, string>>();

function dateWords(lang: string): Record<string, string> {
  let m = names.get(lang);
  if (m) return m;
  m = {};
  const fmt = (opts: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat(lang, { ...opts, timeZone: "UTC" }).format(d).replace(/,$/, "");
  for (let i = 0; i < 7; i++) {
    const d = new Date(Date.UTC(2026, 10, 1 + i)); // 1 Nov 2026 is a Sunday
    m[EN_DAYS_SHORT[d.getUTCDay()]!] = fmt({ weekday: "short" }, d);
    m[EN_DAYS_LONG[d.getUTCDay()]!] = fmt({ weekday: "long" }, d);
  }
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(2026, i, 15));
    m[EN_MONTHS_SHORT[i]!] = fmt({ month: "short" }, d);
    m[EN_MONTHS_LONG[i]!] = fmt({ month: "long" }, d);
  }
  names.set(lang, m);
  return m;
}

const DAY = `(?:${[...EN_DAYS_LONG, ...EN_DAYS_SHORT].join("|")})`;
const MONTH = `(?:${[...EN_MONTHS_LONG, ...EN_MONTHS_SHORT].join("|")})`;
/** English date shapes: "Tue 15 Dec", "Monday 15 December 2026", "15 Dec", "Dec 2026". Month names only next to a number. */
const DATE_RE = new RegExp(`\\b(?:${DAY},?\\s+)?\\d{1,2}\\s+${MONTH}\\b(?:\\s+\\d{4})?|\\b${MONTH}\\s+\\d{4}\\b|\\b${DAY}(?=,?\\s+\\d{1,2}\\b)`, "g");

/** Put English day and month names in dates into `lang`. */
export function localizeDates(lang: Lang | string, text: string): string {
  if (lang === "en") return text;
  const w = dateWords(lang);
  // A short month that ends in a full stop ("déc.") at the end of a sentence doesn't need a second one.
  return text.replace(DATE_RE, (d) => d.replace(new RegExp(`\\b(${DAY}|${MONTH})\\b`, "g"), (x) => w[x] ?? x)).replace(/(\p{L}\.)\.(?!\.)/gu, "$1");
}
