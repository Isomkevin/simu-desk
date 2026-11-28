// Gemini text-to-speech → 8 kHz telephone WAV files served from /media, cached by text.
import { meterTts } from "../governance";
import { mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { config } from "../config";
import { b64ToBytes, bytesToInt16, int16ToBytes, pcm16ToWav, resample } from "../lib/audio";
import { log } from "../lib/util";
import { generateWithFallback } from "./gemini";

export const mediaDir = join(dirname(config.databasePath === ":memory:" ? "./data/x" : config.databasePath), "media");
mkdirSync(mediaDir, { recursive: true });

const inflight = new Map<string, Promise<string | null>>();

function keyFor(text: string): string {
  return new Bun.CryptoHasher("sha1").update(`v2|${config.ai.ttsModel}|${config.ai.ttsVoice}|${text}`).digest("hex").slice(0, 20);
}

/** Returns the media file id (e.g. "ab12….wav") or null if TTS is unavailable. */
export async function synthesize(text: string): Promise<string | null> {
  if (!config.ai.geminiApiKey || config.voice.tts !== "gemini") return null;
  const id = `${keyFor(text)}.wav`;
  const path = join(mediaDir, id);
  if (existsSync(path)) return id;
  if (inflight.has(id)) return inflight.get(id)!;
  const job = (async () => {
    try {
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
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: config.ai.ttsVoice } } },
          },
        },
        { timeoutMs: 20_000, retries: 1 },
      );
      const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
      if (!part?.inlineData) throw new Error("no audio in TTS response");
      const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType)?.[1] ?? 24000);
      const pcm = resample(bytesToInt16(b64ToBytes(part.inlineData.data)), rate, 8000);
      await Bun.write(path, pcm16ToWav(int16ToBytes(pcm), 8000));
      meterTts(text.length); // cached phrases cost nothing after the first time
      return id;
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

export const mediaPath = (id: string) => join(mediaDir, id.replace(/[^\w.-]/g, ""));
