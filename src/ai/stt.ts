// Speech-to-text, routed per language (src/lang/routing.ts). Every provider returns the same shape, with its
// own language guess when it has one, so the call's language manager can weigh it against the words.
//
//   gemini             Gemini listens to the clip (utility model). Also names the language it heard.
//   gemini-transcribe  Gemini 3.5 Transcribe — dedicated STT for its ~82 listed languages (not Kinyarwanda).
//   elevenlabs         Scribe v2 (ELEVENLABS_STT_KEY) — 90+ languages (not Kinyarwanda).
//   openai-compatible  Your own server at STT_URL_<LANG>, e.g. Meta Omnilingual ASR (Apache 2.0, CER 4.4% on
//                      Kinyarwanda read speech) behind POST /v1/audio/transcriptions.
import { hasGeminiKey } from "./keys";
import { config } from "../config";
import { log } from "../lib/util";
import { meterSttSeconds } from "../governance";
import { language } from "../lang/languages";
import { routeFor, scribeKey, speechServer, type SttProvider } from "../lang/routing";
import { firstContent, generateContent, quickText, textOf } from "./gemini";

export interface SttResult {
  text: string;
  /** ISO code the provider heard, if it says. */
  lang?: string;
  confidence?: number;
  provider: SttProvider;
  ms: number;
}

export interface SttOptions {
  /** The language we expect (the call's current language). */
  lang: string;
  /** Languages the lodge offers; providers that accept hints get them. */
  candidates: string[];
  /** Names that must come out right: the lodge, rooms, places, the owner. */
  vocabulary?: string[];
  /** Force a provider (evaluation). */
  provider?: SttProvider;
}

type Audio = { mimeType: string; data: string };

/** Test hook. */
let override: ((audio: Audio, opts: SttOptions) => Promise<SttResult | null>) | null = null;
export function setSttOverride(fn: typeof override) {
  override = fn;
}

export async function transcribeAudio(audio: Audio, opts: SttOptions): Promise<SttResult | null> {
  if (override) return override(audio, opts);
  const provider = opts.provider ?? routeFor(opts.lang).stt;
  const t0 = Date.now();
  try {
    let r: Omit<SttResult, "provider" | "ms"> | null = null;
    if (provider === "openai-compatible") r = await viaOpenAICompatible(audio, opts);
    else if (provider === "elevenlabs") r = await viaScribe(audio, opts);
    else if (provider === "gemini-transcribe") r = await viaGeminiTranscribe(audio, opts);
    else r = await viaGemini(audio, opts);
    if (!r) return null;
    const out = { ...r, text: r.text.trim(), provider, ms: Date.now() - t0 };
    if (provider !== "gemini") meterSttSeconds(provider, estimateSeconds(audio));
    return out;
  } catch (err) {
    log.warn(`stt ${provider} failed (${opts.lang})`, String(err));
    // A dedicated server being down shouldn't drop the turn: Gemini listens instead.
    if (provider !== "gemini" && hasGeminiKey()) {
      const r = await viaGemini(audio, opts).catch(() => null);
      return r ? { ...r, provider: "gemini", ms: Date.now() - t0 } : null;
    }
    return null;
  }
}

const names = (codes: string[]) => codes.map((c) => `${language(c)?.name ?? c} (${c})`).join(", ");

async function viaGemini(audio: Audio, opts: SttOptions) {
  if (!hasGeminiKey()) return null;
  const vocab = opts.vocabulary?.filter(Boolean).slice(0, 40).join(", ");
  const raw = await quickText(
    `Transcribe this phone audio exactly as spoken, in the language(s) spoken. The caller probably speaks one of: ${names(opts.candidates)}; they may mix languages.` +
      (vocab ? ` Names that may come up: ${vocab}.` : "") +
      ` Reply with two lines. Line 1: the ISO 639-1 code of the main language spoken (or "und" if there is no speech or you can't tell). Line 2: the transcript, nothing else.`,
    [{ inlineData: audio }],
  );
  const [first = "", ...rest] = raw.replace(/^"|"$/g, "").split(/\r?\n/);
  const code = /^[a-z]{2,3}$/i.test(first.trim()) ? first.trim().toLowerCase() : "";
  const text = (code ? rest.join(" ") : raw).replace(/^line 2:\s*/i, "").trim();
  return { text, lang: code || undefined, confidence: code && code !== "und" ? 0.7 : 0 };
}

async function viaGeminiTranscribe(audio: Audio, opts: SttOptions) {
  const def = language(opts.lang);
  const res = await generateContent(
    process.env.GEMINI_TRANSCRIBE_MODEL || "gemini-3.5-transcribe",
    {
      contents: [{ role: "user", parts: [{ inlineData: audio }] }],
      generationConfig: {
        audioTranscriptionConfig: {
          languageCodes: [...new Set([def?.bcp47, ...opts.candidates.map((c) => language(c)?.bcp47)].filter(Boolean))],
          ...(opts.vocabulary?.length ? { customVocabulary: opts.vocabulary.slice(0, 100) } : {}),
        },
      },
    } as any,
    { timeoutMs: 15_000 },
  );
  return { text: textOf(firstContent(res)) };
}

/** Name the upload after its real format: servers pick the decoder (and the multipart type) from the extension. */
const EXT: Record<string, string> = { "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/webm": "webm", "audio/flac": "flac" };
const uploadName = (mimeType: string) => `turn.${EXT[mimeType.split(";")[0]!.trim().toLowerCase()] ?? "wav"}`;

async function viaScribe(audio: Audio, opts: SttOptions) {
  const key = scribeKey();
  if (!key) throw new Error("ELEVENLABS_STT_KEY is not set");
  const form = new FormData();
  form.append("model_id", process.env.ELEVENLABS_STT_MODEL || "scribe_v2");
  form.append("file", new Blob([Buffer.from(audio.data, "base64")], { type: audio.mimeType }), uploadName(audio.mimeType));
  if (opts.candidates.length === 1) form.append("language_code", opts.lang);
  if (opts.vocabulary?.length) for (const k of opts.vocabulary.slice(0, 100)) form.append("keyterms", k.slice(0, 50));
  const res = await fetch(`${process.env.ELEVENLABS_API_BASE || "https://api.elevenlabs.io"}/v1/speech-to-text`, {
    method: "POST",
    headers: { "xi-api-key": key },
    body: form,
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Scribe HTTP ${res.status}`);
  const j = (await res.json()) as { text?: string; language_code?: string; language_probability?: number };
  return { text: j.text ?? "", lang: iso1(j.language_code), confidence: j.language_probability };
}

async function viaOpenAICompatible(audio: Audio, opts: SttOptions) {
  const url = speechServer.sttUrl(opts.lang) || process.env.STT_URL?.trim();
  if (!url) throw new Error(`no speech server for ${opts.lang} (set STT_URL_${opts.lang.toUpperCase()})`);
  const form = new FormData();
  form.append("file", new Blob([Buffer.from(audio.data, "base64")], { type: audio.mimeType }), uploadName(audio.mimeType));
  form.append("model", speechServer.sttModel(opts.lang));
  form.append("language", opts.lang);
  form.append("response_format", "verbose_json");
  if (opts.vocabulary?.length) form.append("prompt", opts.vocabulary.slice(0, 40).join(", "));
  const res = await fetch(`${url.replace(/\/$/, "")}/v1/audio/transcriptions`, {
    method: "POST",
    body: form,
    headers: process.env.STT_TOKEN ? { authorization: `Bearer ${process.env.STT_TOKEN}` } : {},
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`speech server HTTP ${res.status}`);
  const j = (await res.json()) as { text?: string; language?: string };
  // A server that only knows one language (e.g. a Kinyarwanda model) reports that language for everything:
  // leave detection to the text detector by not echoing the language we asked for.
  return { text: j.text ?? "", lang: j.language && iso1(j.language) !== opts.lang ? iso1(j.language) : undefined };
}

const ISO3: Record<string, string> = { eng: "en", swa: "sw", swh: "sw", kin: "rw", fra: "fr", fre: "fr", run: "rn", lug: "lg", hau: "ha", yor: "yo", ibo: "ig", zul: "zu", xho: "xh", amh: "am", som: "so", wol: "wo", sna: "sn", lin: "ln" };
function iso1(code?: string): string | undefined {
  if (!code) return undefined;
  const c = code.toLowerCase().split(/[-_]/)[0]!;
  if (c.length === 2) return c;
  if (ISO3[c]) return ISO3[c];
  return { english: "en", swahili: "sw", kinyarwanda: "rw", french: "fr" }[c];
}

/** Rough duration from size: 8 kHz 16-bit WAV ≈ 16 kB/s, MP3 ≈ 4 kB/s. */
function estimateSeconds(audio: Audio): number {
  const bytes = (audio.data.length * 3) / 4;
  return audio.mimeType.includes("wav") ? bytes / 16000 : bytes / 4000;
}
