// Which services handle each language. Language is an interaction layer: booking tools, rules and data are the
// same whatever is spoken; only hearing, reasoning-language and speaking change.
//
//   realtime (SIP) calls:  pipeline "live"    → one speech-to-speech model (Gemini Live) hears, thinks and speaks
//                          pipeline "cascade" → speech-to-text → Gemini (+ tools) → text-to-speech, inside Simu Desk
//   turn-based calls:      stt → agent (native, or "pivot": reason in English through Cloud Translation) → tts
//
// Defaults come from what providers document plus which keys/servers are configured. The operator can pin a
// route per language in the admin panel (server setting "lang.route.<code>"), e.g. after an evaluation shows
// Kinyarwanda is clearer through a self-hosted Omnilingual ASR server than through Gemini Live.
import { localHears, localStt } from "../ai/localstt";
import { config } from "../config";
import { getSetting, setSetting } from "../governance";
import { isDocumented, language } from "./languages";

export type SttProvider = "gemini" | "gemini-transcribe" | "elevenlabs" | "openai-compatible";
export type TtsProvider = "gemini" | "openai-compatible";

export interface Route {
  lang: string;
  pipeline: "live" | "cascade";
  stt: SttProvider;
  llm: "native" | "pivot";
  tts: TtsProvider;
  /** Why each choice was made (shown to the operator). */
  reasons: string[];
}

const envFor = (name: string, lang: string) => process.env[`${name}_${lang.toUpperCase()}`]?.trim() || "";

export const speechServer = {
  sttUrl: (lang: string) => envFor("STT_URL", lang),
  sttModel: (lang: string) => envFor("STT_MODEL", lang) || "omniASR_LLM_1B_v2",
  ttsUrl: (lang: string) => envFor("TTS_URL", lang),
  ttsModel: (lang: string) => envFor("TTS_MODEL", lang) || "tts-1",
  ttsVoice: (lang: string) => envFor("TTS_VOICE", lang),
  geminiVoice: (lang: string) => envFor("GEMINI_TTS_VOICE", lang) || config.ai.ttsVoice,
};

export const translateKey = () => process.env.TRANSLATE_API_KEY?.trim() || "";
export const scribeKey = () => process.env.ELEVENLABS_STT_KEY?.trim() || "";

export function savedRoute(lang: string): Partial<Route> {
  try {
    return JSON.parse(getSetting(`lang.route.${lang}`) || "{}");
  } catch {
    return {};
  }
}

export function saveRoute(lang: string, r: Partial<Pick<Route, "pipeline" | "stt" | "llm" | "tts">>) {
  const clean = Object.fromEntries(Object.entries(r).filter(([, v]) => v));
  setSetting(`lang.route.${lang}`, Object.keys(clean).length ? JSON.stringify(clean) : null);
}

export function routeFor(lang: string): Route {
  const code = language(lang)?.code ?? "en";
  const reasons: string[] = [];
  const pinned = savedRoute(code);

  // Hearing
  let stt: SttProvider = "gemini";
  if (speechServer.sttUrl(code)) {
    stt = "openai-compatible";
    reasons.push(`Speech-to-text: your speech server (${speechServer.sttUrl(code)}).`);
  } else if (localHears(code, "receptionist")) {
    stt = "openai-compatible";
    reasons.push(`Speech-to-text: this server's own Whisper server (${localStt().url}); the AI receptionist hears through it too.`);
  } else if (isDocumented(code, "stt", "gemini-audio")) {
    reasons.push("Speech-to-text: Gemini listens to the audio directly (documented).");
  } else {
    reasons.push("Speech-to-text: Gemini listens directly, but it doesn't document this language. Set STT_URL_" + code.toUpperCase() + " to a speech server (e.g. Omnilingual ASR) for a documented path.");
  }

  // Reasoning language
  let llm: Route["llm"] = "native";
  if (!isDocumented(code, "llm", "gemini-text")) {
    if (translateKey()) {
      llm = "pivot";
      reasons.push("Reasoning: in English, translated to and from the guest's language with Cloud Translation (Gemini's text models don't list it).");
    } else reasons.push("Reasoning: Gemini replies in the language directly, which it doesn't officially list. Set TRANSLATE_API_KEY to reason in English and translate instead.");
  }

  // Speaking
  let tts: TtsProvider = "gemini";
  if (speechServer.ttsUrl(code)) {
    tts = "openai-compatible";
    reasons.push(`Voice: your speech server (${speechServer.ttsUrl(code)}).`);
  } else if (isDocumented(code, "tts", "gemini-tts")) reasons.push("Voice: Gemini text-to-speech (documented).");
  else reasons.push("Voice: no documented voice; Gemini text-to-speech will try.");

  // Realtime pipeline
  let pipeline: Route["pipeline"] = isDocumented(code, "live", "gemini-live") ? "live" : "cascade";
  // A dedicated speech server is a deliberate choice: realtime calls should use it too.
  if (stt === "openai-compatible" || llm === "pivot") pipeline = "cascade";
  reasons.push(pipeline === "live" ? "Realtime calls: Gemini Live (speech to speech)." : "Realtime calls: Simu Desk's cascade (hear → think → speak).");

  const r: Route = { lang: code, pipeline, stt, llm, tts, reasons };
  if (pinned.pipeline) r.pipeline = pinned.pipeline;
  if (pinned.stt) r.stt = pinned.stt;
  if (pinned.llm) r.llm = pinned.llm;
  if (pinned.tts) r.tts = pinned.tts;
  if (Object.keys(pinned).length) r.reasons.push(`Pinned by the operator: ${JSON.stringify(pinned)}.`);
  return r;
}
