// Gemini text-to-speech → 8 kHz telephone WAV files served from /media, cached by text.
import { hasGeminiKey } from "./keys";
import { meterTts } from "../governance";
import { mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { config } from "../config";
import { b64ToBytes, bytesToInt16, int16ToBytes, pcm16ToWav, resample } from "../lib/audio";
import { log } from "../lib/util";
import { generateWithFallback } from "./gemini";
import { routeFor, speechServer } from "../lang/routing";

export const mediaDir = join(dirname(config.databasePath === ":memory:" ? "./data/x" : config.databasePath), "media");
mkdirSync(mediaDir, { recursive: true });

const inflight = new Map<string, Promise<string | null>>();

function keyFor(text: string, lang: string): string {
  const r = lang ? routeFor(lang) : null;
  const voice = r?.tts === "openai-compatible" ? `oa:${speechServer.ttsUrl(lang)}:${speechServer.ttsVoice(lang)}` : `${config.ai.ttsModel}|${lang ? speechServer.geminiVoice(lang) : config.ai.ttsVoice}`;
  return new Bun.CryptoHasher("sha1").update(`v3|${lang}|${voice}|${text}`).digest("hex").slice(0, 20);
}

/** Test hook: replaces the speech provider (returns PCM16 + rate). */
let override: ((text: string, lang: string) => Promise<{ pcm: Int16Array; rate: number } | null>) | null = null;
export function setTtsOverride(fn: typeof override) {
  override = fn;
}

/**
 * Speech for `text` in `lang` as PCM16, from the language's voice route (src/lang/routing.ts):
 * Gemini TTS (auto-detects the language; voice per language with GEMINI_TTS_VOICE_<LANG>) or your own
 * OpenAI-compatible server at TTS_URL_<LANG>. Null when no voice is available.
 */
export async function synthesizePcm(text: string, lang = ""): Promise<{ pcm: Int16Array; rate: number } | null> {
  if (override) return override(text, lang);
  const route = lang ? routeFor(lang) : null;
  if (route?.tts === "openai-compatible") {
    try {
      return await viaOpenAICompatible(text, lang);
    } catch (err) {
      log.warn(`TTS server for ${lang} failed, trying Gemini`, String(err));
    }
  }
  if (!hasGeminiKey()) return null;
  const res = await generateWithFallback(
    "tts",
    {
      contents: [
        {
          role: "user",
          // Just the words: the current TTS models sometimes read a style instruction aloud ("Say warmly…").
          parts: [{ text }],
        },
      ],
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: lang ? speechServer.geminiVoice(lang) : config.ai.ttsVoice } } },
      },
    },
    { timeoutMs: 20_000, retries: 1 },
  );
  const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
  if (!part?.inlineData) throw new Error("no audio in TTS response");
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType)?.[1] ?? 24000);
  meterTts(text.length);
  return { pcm: bytesToInt16(b64ToBytes(part.inlineData.data)), rate };
}

async function viaOpenAICompatible(text: string, lang: string): Promise<{ pcm: Int16Array; rate: number }> {
  const url = speechServer.ttsUrl(lang);
  const res = await fetch(`${url.replace(/\/$/, "")}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(process.env.TTS_TOKEN ? { authorization: `Bearer ${process.env.TTS_TOKEN}` } : {}) },
    body: JSON.stringify({ model: speechServer.ttsModel(lang), input: text, voice: speechServer.ttsVoice(lang) || undefined, response_format: "wav", language: lang }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`TTS server HTTP ${res.status}`);
  const wav = parseWav(new Uint8Array(await res.arrayBuffer()));
  meterTts(text.length);
  return wav;
}

/** Returns the media file id (e.g. "ab12….wav") or null if TTS is unavailable. */
export async function synthesize(text: string, lang = ""): Promise<string | null> {
  if (config.voice.tts !== "gemini") return null;
  if (!override && !hasGeminiKey() && !(lang && speechServer.ttsUrl(lang))) return null;
  const id = `${keyFor(text, lang)}.wav`;
  const path = join(mediaDir, id);
  if (existsSync(path) && !override) return id; // tests (override set) always go through the provider
  if (inflight.has(id)) return inflight.get(id)!;
  const job = (async () => {
    try {
      const audio = await synthesizePcm(text, lang);
      if (!audio) return null;
      const pcm = resample(audio.pcm, audio.rate, 8000);
      await Bun.write(path, pcm16ToWav(int16ToBytes(pcm), 8000));
      return id; // cached phrases cost nothing after the first time
    } catch (err) {
      log.warn("TTS failed, falling back to <Say>", String(err));
      return null;
    } finally {
      inflight.delete(id);
    }
  })();
  inflight.set(id, job);
  return job;
}

/** PCM16 mono from a WAV file (any header layout). */
export function parseWav(buf: Uint8Array): { pcm: Int16Array; rate: number } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (String.fromCharCode(...buf.slice(0, 4)) !== "RIFF") return { pcm: bytesToInt16(buf), rate: 24000 };
  let rate = 24000;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = String.fromCharCode(...buf.slice(off, off + 4));
    const size = dv.getUint32(off + 4, true);
    if (id === "fmt ") rate = dv.getUint32(off + 12, true);
    if (id === "data") return { pcm: bytesToInt16(buf.slice(off + 8, off + 8 + size)), rate };
    off += 8 + size + (size % 2);
  }
  return { pcm: new Int16Array(0), rate };
}

export const mediaPath = (id: string) => join(mediaDir, id.replace(/[^\w.-]/g, ""));
