// Measurement helpers for language evaluation: error rates, booking-detail recall, and a phone-line simulator.
import { mulawDecode, mulawEncode, resample } from "../lib/audio";

/** Lowercase, strip punctuation (keeping letters with accents and apostrophes inside words), collapse spaces. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFC")
    .replace(/[’`]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}' ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function edits<T>(a: T[], b: T[]): number {
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** Word error rate of `hyp` against `ref` (0 = perfect; can exceed 1 with many insertions). */
export function wer(ref: string, hyp: string): number {
  const r = normalize(ref).split(" ").filter(Boolean);
  const h = normalize(hyp).split(" ").filter(Boolean);
  return r.length ? edits(r, h) / r.length : h.length ? 1 : 0;
}

/**
 * Character error rate, spaces ignored. Better than WER for agglutinative languages like Kinyarwanda,
 * where one long word carries what English says in four.
 */
export function cer(ref: string, hyp: string): number {
  const r = [...normalize(ref).replace(/ /g, "")];
  const h = [...normalize(hyp).replace(/ /g, "")];
  return r.length ? edits(r, h) / r.length : h.length ? 1 : 0;
}

/** Share of booking details (names, numbers, days) that survived exactly. */
export function slotRecall(slots: string[] | undefined, hyp: string): { hit: number; total: number } {
  if (!slots?.length) return { hit: 0, total: 0 };
  const h = normalize(hyp);
  const digits = h.replace(/\D/g, "");
  let hit = 0;
  for (const s of slots) {
    const n = normalize(s);
    const sd = n.replace(/\D/g, "");
    if (h.includes(n) || (sd.length >= 6 && digits.includes(sd))) hit++;
  }
  return { hit, total: slots.length };
}

/**
 * What a phone call does to audio: 8 kHz G.711 μ-law (Africa's Talking SIP), optional background noise at a
 * signal-to-noise ratio in dB, then back to `outRate` for the speech-to-text provider.
 */
export function phoneChannel(pcm: Int16Array, rate: number, opts: { snrDb?: number; outRate?: number; seed?: number } = {}): Int16Array {
  let x = resample(pcm, rate, 8000);
  if (opts.snrDb !== undefined) {
    let power = 0;
    for (const v of x) power += v * v;
    power /= Math.max(1, x.length);
    const noiseRms = Math.sqrt(power / 10 ** (opts.snrDb / 10));
    let s = opts.seed ?? 7;
    const rand = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
    x = Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v + rand() * noiseRms * 1.73))));
  }
  const line = mulawDecode(mulawEncode(x));
  return resample(line, 8000, opts.outRate ?? 16000);
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export const p50 = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};
