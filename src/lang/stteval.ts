// Speech-to-text accuracy on recorded calls (scripts/stt-eval.ts): reading the manifest of recordings and their
// correct transcripts, and scoring each provider. Pure functions, so they are unit-tested (tests/stt-eval.test.ts).
import { cer, normalize, slotRecall, wer } from "./metrics";

export interface EvalItem {
  /** Audio file, relative to the manifest. */
  file: string;
  /** What was really said (a careful human transcript). */
  reference: string;
  lang: string;
  /** Details that must come out right: names, amounts, dates, phone numbers. */
  slots: string[];
  note: string;
}

export interface EvalResult {
  file: string;
  provider: string;
  /** null when the provider failed (or Simu Desk fell back to another provider). */
  hypothesis: string | null;
  ms: number;
  error?: string;
}

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and line breaks inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') (field += '"'), i++;
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") row.push(field), (field = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += c;
  }
  if (field !== "" || row.length) row.push(field), rows.push(row);
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

const splitSlots = (v: unknown) =>
  (Array.isArray(v) ? v.map(String) : String(v ?? "").split("|"))
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * Manifest: CSV with a header row (file, reference, and optionally lang, slots — separated by "|" — and note),
 * or JSON (an array of the same fields; slots may be an array). Rows without a reference are skipped: they are
 * recordings nobody has transcribed yet.
 */
export function parseManifest(text: string, kind: "csv" | "json", defaultLang = "sw"): { items: EvalItem[]; skipped: number } {
  let raw: Record<string, unknown>[];
  if (kind === "json") {
    const j = JSON.parse(text);
    raw = Array.isArray(j) ? j : Array.isArray(j?.items) ? j.items : [];
  } else {
    const [head, ...rows] = parseCsv(text);
    if (!head) return { items: [], skipped: 0 };
    const cols = head.map((h) => h.trim().toLowerCase());
    if (!cols.includes("file") || !cols.includes("reference")) throw new Error('The manifest needs a header row with at least "file" and "reference" columns.');
    raw = rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, r[i] ?? ""])));
  }
  let skipped = 0;
  const items: EvalItem[] = [];
  for (const r of raw) {
    const file = String(r.file ?? "").trim();
    const reference = String(r.reference ?? "").trim();
    if (!file) continue;
    if (!reference) {
      skipped++;
      continue;
    }
    items.push({ file, reference, lang: String(r.lang ?? "").trim() || defaultLang, slots: splitSlots(r.slots), note: String(r.note ?? "").trim() });
  }
  return { items, skipped };
}

export interface ProviderScore {
  provider: string;
  lang: string;
  files: number;
  failed: number;
  /** Word error rate over all words (total errors / total reference words): the headline number. */
  wer: number;
  /** Character error rate over all characters: fairer for long agglutinated words. */
  cer: number;
  /** Median per-recording WER: what a typical call looks like. */
  medianWer: number;
  /** Share of booking details (names, amounts, dates, numbers) heard exactly; null when no slots were given. */
  slotRecall: number | null;
  /** Median and slowest-tenth seconds per recording. */
  p50Ms: number;
  p90Ms: number;
}

const quantile = (xs: number[], q: number) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1) + 0.5))]!;
};

/**
 * Score one provider. A failed recording counts as every word wrong (an empty transcript), so a provider can't
 * look good by failing on the hard ones.
 */
export function scoreProvider(provider: string, lang: string, items: EvalItem[], results: EvalResult[]): ProviderScore {
  const byFile = new Map(results.filter((r) => r.provider === provider).map((r) => [r.file, r]));
  let words = 0;
  let wordErr = 0;
  let chars = 0;
  let charErr = 0;
  let hit = 0;
  let total = 0;
  let failed = 0;
  const perWer: number[] = [];
  const ms: number[] = [];
  for (const it of items) {
    const r = byFile.get(it.file);
    const hyp = r?.hypothesis ?? "";
    if (!r || r.hypothesis === null) failed++;
    else ms.push(r.ms);
    const w = normalize(it.reference).split(" ").filter(Boolean).length;
    const c = normalize(it.reference).replace(/ /g, "").length;
    const we = wer(it.reference, hyp);
    words += w;
    wordErr += we * w;
    chars += c;
    charErr += cer(it.reference, hyp) * c;
    perWer.push(we);
    const s = slotRecall(it.slots, hyp);
    hit += s.hit;
    total += s.total;
  }
  return {
    provider,
    lang,
    files: items.length,
    failed,
    wer: words ? wordErr / words : 0,
    cer: chars ? charErr / chars : 0,
    medianWer: quantile(perWer, 0.5),
    slotRecall: total ? hit / total : null,
    p50Ms: quantile(ms, 0.5),
    p90Ms: quantile(ms, 0.9),
  };
}

const pct = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);
const sec = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/** Best first: fewest booking details missed, then lowest WER. */
export function rank(scores: ProviderScore[]): ProviderScore[] {
  return [...scores].sort((a, b) => (b.slotRecall ?? -1) - (a.slotRecall ?? -1) || a.wer - b.wer || a.cer - b.cer);
}

export function markdownTable(scores: ProviderScore[]): string {
  const lines = ["| Provider | Recordings | Failed | WER | CER | Median WER | Booking details right | Time (median / slowest 10%) |", "|---|---:|---:|---:|---:|---:|---:|---|"];
  for (const s of rank(scores)) lines.push(`| ${s.provider} | ${s.files} | ${s.failed} | ${pct(s.wer)} | ${pct(s.cer)} | ${pct(s.medianWer)} | ${pct(s.slotRecall)} | ${sec(s.p50Ms)} / ${sec(s.p90Ms)} |`);
  return lines.join("\n");
}
