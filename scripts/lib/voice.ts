// Gemini text-to-speech for recordings and tests: cached PCM16 files in record/voice, paced for free-tier limits
// (waits out a 429 with the delay Google gives). `rate` 16000 for a call's microphone, 24000 for voiceovers.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";

const KEY = process.env.GEMINI_API_KEY || "";
export const TTS_MODEL = process.env.BURN_TTS_MODEL || "gemini-2.5-flash-preview-tts";
const DIR = join(import.meta.dir, "..", "..", "record", "voice");
mkdirSync(DIR, { recursive: true });

export async function speak(text: string, voice: string, style: string, rate = 16000): Promise<Int16Array> {
  const id = createHash("sha1").update([TTS_MODEL, voice, style, text, rate].join("|")).digest("hex").slice(0, 16);
  const file = join(DIR, `${id}.pcm${rate / 1000}k`);
  if (existsSync(file)) {
    const b = readFileSync(file);
    return new Int16Array(b.buffer, b.byteOffset, b.byteLength >> 1);
  }
  if (!KEY) throw new Error("Set GEMINI_API_KEY to synthesize voices");
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${TTS_MODEL}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `${style}, read only the words between the quotation marks, nothing else:\n"${text}"` }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
      }),
    });
    const j: any = await res.json().catch(() => ({}));
    if (res.status === 429 || res.status === 503) {
      const m = JSON.stringify(j).match(/retry in ([\d.]+)s/i);
      const s = m ? Number(m[1]) + 1 : 25;
      console.log(`  (TTS busy, waiting ${Math.round(s)} s)`);
      await Bun.sleep(s * 1000);
      continue;
    }
    const b64 = j?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData)?.inlineData?.data;
    if (!b64) throw new Error(`TTS failed (${res.status}): ${JSON.stringify(j).slice(0, 300)}`);
    const raw = Buffer.from(b64, "base64");
    let pcm: Int16Array = new Int16Array(raw.buffer, raw.byteOffset, raw.byteLength >> 1);
    if (rate !== 24000) pcm = resample(pcm, 24000, rate);
    writeFileSync(file, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    return pcm;
  }
  throw new Error("TTS kept failing");
}

function resample(src: Int16Array, from: number, to: number): Int16Array {
  const out = new Int16Array(Math.floor((src.length * to) / from));
  const step = from / to;
  for (let k = 0; k < out.length; k++) {
    const x = k * step, a = Math.floor(x), f = x - a;
    out[k] = Math.round(src[a]! + ((src[Math.min(a + 1, src.length - 1)] ?? 0) - src[a]!) * f);
  }
  return out;
}
