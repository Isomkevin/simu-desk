// Speech-to-text on this server: a Whisper server you run yourself (speaches, faster-whisper; OpenAI-compatible
// POST /v1/audio/transcriptions), so call audio needn't go to an AI provider to be written down.
//
// Set in Admin › Server settings › Speech-to-text (stored), else from the environment:
//   STT_URL       the server, e.g. http://127.0.0.1:8000 (docker compose --profile speech-cpu up -d)
//   STT_MODEL     the Whisper model it should use (default Systran/faster-whisper-small)
//   STT_SCOPE     desk (Co-Pilot and desk-phone calls only; default) or all (the AI receptionist's turns too)
//   STT_FALLBACK  cloud (default: if the server is down, the usual cloud route transcribes) or none
//                 (never: the audio isn't sent anywhere and that piece of the call goes untranscribed)
// Each lodge can override the fallback in its own Settings › Call transcription.
// A per-language STT_URL_<LANG> (e.g. Kinyarwanda on Omnilingual ASR) still wins for that language, and languages
// Whisper doesn't know keep their usual route.
import { getSetting, setSetting } from "../governance";

export type SttScope = "desk" | "all";
export type SttFallback = "cloud" | "none";
export const DEFAULT_LOCAL_MODEL = "Systran/faster-whisper-small";
export const LOCAL_MODELS: { id: string; label: string }[] = [
  { id: "Systran/faster-whisper-small", label: "Small: fast on any server CPU (recommended to start)" },
  { id: "Systran/faster-whisper-medium", label: "Medium: more accurate, slower on CPU" },
  { id: "deepdml/faster-whisper-large-v3-turbo-ct2", label: "Large v3 Turbo: most accurate; wants a GPU" },
  { id: "Systran/faster-whisper-large-v3", label: "Large v3: most accurate, slowest; wants a GPU" },
];

export interface LocalSttConfig {
  on: boolean;
  url: string;
  model: string;
  scope: SttScope;
  fallback: SttFallback;
  /** Where it came from: the admin panel, the environment, or nothing set */
  source: "panel" | "env" | "off";
}

/** Languages Whisper was trained on (ISO 639-1). Kinyarwanda, Kirundi, Luganda, Zulu, Xhosa and Igbo aren't. */
export const WHISPER_LANGS = new Set(
  "af am ar as az ba be bg bn bo br bs ca cs cy da de el en es et eu fa fi fo fr gl gu ha haw he hi hr ht hu hy id is it ja jw ka kk km kn ko la lb ln lo lt lv mg mi mk ml mn mr ms mt my ne nl nn no oc pa pl ps pt ro ru sa sd si sk sl sn so sq sr su sv sw ta te tg th tk tl tr tt uk ur uz vi yi yo zh yue".split(" "),
);

const KEY = "stt.local";
const lodgeKey = (propertyId: number) => `stt.fallback.lodge.${propertyId}`;

export function localStt(): LocalSttConfig {
  const raw = getSetting(KEY);
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<LocalSttConfig>;
      return {
        on: !!p.on,
        url: cleanUrl(p.url) || "http://127.0.0.1:8000",
        model: p.model?.trim() || DEFAULT_LOCAL_MODEL,
        scope: p.scope === "all" ? "all" : "desk",
        fallback: p.fallback === "none" ? "none" : "cloud",
        source: "panel",
      };
    } catch {}
  }
  const url = cleanUrl(process.env.STT_URL);
  return {
    on: !!url,
    url: url || "http://127.0.0.1:8000",
    model: process.env.STT_MODEL?.trim() || DEFAULT_LOCAL_MODEL,
    scope: process.env.STT_SCOPE?.trim() === "all" ? "all" : "desk",
    fallback: process.env.STT_FALLBACK?.trim() === "none" ? "none" : "cloud",
    source: url ? "env" : "off",
  };
}

export function saveLocalStt(c: Omit<LocalSttConfig, "source">) {
  setSetting(KEY, JSON.stringify({ on: c.on, url: cleanUrl(c.url), model: c.model.trim(), scope: c.scope, fallback: c.fallback }));
}

/** The lodge's own choice for when the local server is down, if it made one. */
export function lodgeFallback(propertyId: number): SttFallback | null {
  const v = getSetting(lodgeKey(propertyId));
  return v === "cloud" || v === "none" ? v : null;
}
export function setLodgeFallback(propertyId: number, v: SttFallback | null) {
  setSetting(lodgeKey(propertyId), v);
}
export function fallbackFor(propertyId?: number | null): SttFallback {
  return (propertyId ? lodgeFallback(propertyId) : null) ?? localStt().fallback;
}

/** Does this server's speech server transcribe this language for this kind of call? */
export function localHears(lang: string, purpose: "desk" | "receptionist"): boolean {
  const c = localStt();
  if (!c.on || !WHISPER_LANGS.has(lang)) return false;
  if (process.env[`STT_URL_${lang.toUpperCase()}`]?.trim()) return false; // a dedicated server for this language wins
  return c.scope === "all" || purpose === "desk";
}

/** http(s) only; no trailing slash. */
export function cleanUrl(u?: string | null): string {
  const s = (u ?? "").trim().replace(/\/+$/, "");
  return /^https?:\/\/[^\s/]+/i.test(s) ? s : "";
}
