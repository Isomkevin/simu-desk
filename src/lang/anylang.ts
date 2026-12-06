// Any language, for text. On the phone the receptionist sticks to the languages a lodge has switched on (each needs a
// voice, a phrase pack and review). In writing — WhatsApp messages — Gemini reads and writes far more languages, so
// a guest can write in German, Mandarin or Arabic and get an answer in the same language. These helpers name the
// language a message is written in and translate texts into it.
import { hasGeminiKey } from "../ai/keys";
import { quickText } from "../ai/gemini";
import { translateKey } from "./routing";
import { translateOrKeep } from "../ai/translate";
import { detectLanguage } from "./detect";
import { language } from "./languages";
import { log } from "../lib/util";

/** A language's name in another language ("de" in French → "allemand"). */
export function languageNameIn(inLang: string, code: string): string {
  if (inLang === "en") return anyLanguageName(code);
  try {
    return new Intl.DisplayNames([inLang], { type: "language" }).of(code) ?? anyLanguageName(code);
  } catch {
    return anyLanguageName(code);
  }
}

/** English name of any language code ("de" → "German"), using the catalogue first. */
export function anyLanguageName(code: string): string {
  const known = language(code);
  if (known) return known.name;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const cache = new Map<string, string>();
let identify: ((text: string) => Promise<string>) | null = null;
/** Tests swap in a fake language identifier. */
export function setLanguageIdentifier(fn: typeof identify) {
  identify = fn;
}

/**
 * The language a guest's message is written in, as an ISO 639 code, or "und".
 * East African languages are recognised locally (Gemini often confuses Kinyarwanda and Swahili); anything else
 * is asked of Gemini.
 */
export async function writtenLanguage(text: string): Promise<string> {
  const t = text.trim();
  if (!t) return "und";
  const local = detectLanguage(t, ["en", "sw", "rw", "fr"]);
  if (local.lang !== "und" && local.confidence >= 0.6 && local.evidence >= 3) return local.lang;
  const key = t.slice(0, 200).toLowerCase();
  const hit = cache.get(key);
  if (hit) return hit;
  let code = "und";
  try {
    if (identify) code = await identify(t);
    else if (hasGeminiKey())
      code = (
        await quickText(
          `Which language is this message written in? Answer with only its ISO 639-1 code (ISO 639-3 if it has none), in lowercase, or "und" if you can't tell.\n\nMessage: """${t.slice(0, 400)}"""`,
        )
      )
        .trim()
        .toLowerCase();
  } catch (e) {
    log.warn(`language identification failed: ${(e as Error).message}`);
  }
  code = /^[a-z]{2,3}$/.test(code) ? code : local.lang !== "und" ? local.lang : "und";
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(key, code);
  return code;
}

let translator: ((text: string, to: string) => Promise<string>) | null = null;
/** Tests swap in a fake translator. */
export function setAnyTranslator(fn: typeof translator) {
  translator = fn;
}

/**
 * Translate a text written by Simu Desk into any language: Cloud Translation when it's set up, else Gemini.
 * Links, numbers, names and booking references are kept exactly. Returns the original if nothing could translate it.
 */
export async function translateInto(text: string, to: string, from = "en"): Promise<string> {
  if (!text.trim() || to === from || to === "und") return text;
  try {
    if (translator) return await translator(text, to);
    if (translateKey()) {
      const r = await translateOrKeep(text, from, to);
      if (r.ok) return r.text;
    }
    if (hasGeminiKey()) {
      const out = await quickText(
        `Translate this message from a hotel to its guest into ${anyLanguageName(to)}. Keep links, numbers, amounts, dates, names and booking references exactly as written. Reply with only the translation.\n\n${text}`,
      );
      if (out.trim()) return out.trim();
    }
  } catch (e) {
    log.warn(`translate into ${to} failed: ${(e as Error).message}`);
  }
  return text;
}
