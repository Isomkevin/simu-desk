// Translation for the "pivot" route: for languages Gemini's text models don't officially support (Kinyarwanda),
// the receptionist reasons and calls booking tools in English while the guest hears and speaks their own
// language. Cloud Translation (Basic, v2) supports Kinyarwanda; set TRANSLATE_API_KEY (a Google Cloud API key
// with the Cloud Translation API enabled).
import { log } from "../lib/util";
import { meterTranslation } from "../governance";
import { translateKey } from "../lang/routing";

let override: ((text: string, from: string, to: string) => Promise<string>) | null = null;
export function setTranslateOverride(fn: typeof override) {
  override = fn;
}

export async function translate(text: string, from: string, to: string): Promise<string> {
  if (!text.trim() || from === to) return text;
  if (override) return override(text, from, to);
  const key = translateKey();
  if (!key) throw new Error("TRANSLATE_API_KEY is not set");
  const base = process.env.TRANSLATE_API_BASE || "https://translation.googleapis.com/language/translate/v2";
  const res = await fetch(`${base}?key=${encodeURIComponent(key)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ q: text, source: from === "und" ? undefined : from, target: to, format: "text" }),
    signal: AbortSignal.timeout(8_000),
  });
  const j = (await res.json()) as { data?: { translations?: { translatedText?: string }[] }; error?: { message?: string } };
  if (!res.ok) throw new Error(j.error?.message ?? `Translation HTTP ${res.status}`);
  meterTranslation(text.length);
  return j.data?.translations?.[0]?.translatedText ?? text;
}

/** Translate, or return the original if the service fails (logged): a reply in the wrong language beats silence. */
export async function translateOrKeep(text: string, from: string, to: string): Promise<{ text: string; ok: boolean }> {
  try {
    return { text: await translate(text, from, to), ok: true };
  } catch (err) {
    log.warn(`translate ${from}→${to} failed`, String(err));
    return { text, ok: false };
  }
}
