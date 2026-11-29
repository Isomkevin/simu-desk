// The honest answer to "does Simu Desk speak X?": a status per language and per capability, computed from
// (1) what providers document (./languages.ts), (2) what we measured on phone-quality audio (scripts/lang-eval.ts)
// and (3) what native speakers said in the review kit. Nobody types a status in by hand.
//
//   Fully supported        proven on live calls, or measured AND reviewed by native speakers above the bars below
//   Supported, limitations every layer documented and nothing measured says otherwise, or measured but not yet reviewed
//   Experimental           a layer is undocumented / young (e.g. Kinyarwanda in Gemini's text models), or a measurement failed
//   Unsupported            no way to hear or no way to speak the language, or no phrase pack
import { db, nowIso } from "../db";
import { hasPack, PACKS } from "./phrases";
import { documented, LANGUAGES, language, type Capability, type LanguageDef } from "./languages";

export type Status = "full" | "limited" | "experimental" | "unsupported";
export type EvidenceKind = "stt" | "lid" | "task" | "slots" | "tts" | "reply" | "phrases" | "latency";
export type EvidenceSource = "eval-real" | "eval-synthetic" | "eval-text" | "review";

export interface Evidence {
  id: number;
  lang: string;
  capability: EvidenceKind;
  provider: string;
  metric: string;
  value: number;
  n: number;
  source: EvidenceSource;
  detail: string;
  created_at: string;
}

/** Bars a language must clear on phone-quality tests before it can be called Fully supported. */
export const BARS = {
  stt: { metric: "cer", max: 0.12, minN: 30, source: "eval-real" as const, label: "character error rate ≤ 12% on 30+ real phone clips" },
  lid: { metric: "accuracy", min: 0.9, minN: 30, label: "language identified correctly on 90%+ of turns" },
  task: { metric: "completion", min: 0.8, minN: 10, label: "80%+ of scripted booking calls completed" },
  slots: { metric: "accuracy", min: 0.95, minN: 10, label: "95%+ of dates, numbers and names captured exactly" },
  tts: { metric: "mos", min: 3.5, minN: 20, label: "native speakers rate the voice 3.5/5 or better (20+ ratings)" },
  reply: { metric: "mos", min: 3.5, minN: 20, label: "native speakers rate replies 3.5/5 or better (20+ ratings)" },
};

export function recordEvidence(e: Omit<Evidence, "id" | "created_at">) {
  db.query(
    `INSERT INTO language_evidence (lang, capability, provider, metric, value, n, source, detail, created_at)
     VALUES ($lang, $capability, $provider, $metric, $value, $n, $source, $detail, $created_at)`,
  ).run({ ...e, created_at: nowIso() });
}

export function evidenceFor(lang: string): Evidence[] {
  return db.query<Evidence, [string]>("SELECT * FROM language_evidence WHERE lang = ? ORDER BY id DESC").all(lang);
}

/** Latest measurement of a kind (optionally only from one source). */
function latest(ev: Evidence[], kind: EvidenceKind, metric: string, source?: EvidenceSource) {
  return ev.find((e) => e.capability === kind && e.metric === metric && (!source || e.source === source));
}

/** Native-speaker ratings aggregated from the review kit. */
export function reviewSummary(lang: string) {
  const row = (kind: string) =>
    db
      .query<{ n: number; natural: number | null; clear: number | null; wrong: number; reviewers: number }, [string, string]>(
        `SELECT COUNT(*) AS n, AVG(rating_natural) AS natural, AVG(rating_clear) AS clear,
                SUM(CASE WHEN correct = 0 THEN 1 ELSE 0 END) AS wrong, COUNT(DISTINCT reviewer) AS reviewers
         FROM language_reviews WHERE lang = ? AND item_kind = ?`,
      )
      .get(lang, kind) ?? { n: 0, natural: null, clear: null, wrong: 0, reviewers: 0 };
  return { tts: row("tts"), reply: row("reply"), phrase: row("phrase") };
}

export interface CapabilityView {
  capability: Capability | "lid";
  status: Status;
  provider: string;
  basis: string;
}

export interface LanguageStatus {
  code: string;
  name: string;
  status: Status;
  pipelines: { live: boolean; cascade: boolean; turn: boolean };
  capabilities: CapabilityView[];
  reasons: string[];
  phrasePackReviewed: boolean;
  nativeReviewed: boolean;
}

const levelFor = (def: LanguageDef, listed: boolean): Status => (!listed ? "unsupported" : def.production || def.highResource ? "full" : "experimental");

export function languageStatus(code: string): LanguageStatus | null {
  const def = language(code);
  if (!def) return null;
  const ev = evidenceFor(def.code);
  const reviews = reviewSummary(def.code);
  const reasons: string[] = [];
  const first = (cap: Capability) => documented(def.code, cap)[0];

  const stt = first("stt");
  const llmNative = documented(def.code, "llm").find((d) => d.provider === "gemini-text");
  const llmPivot = documented(def.code, "llm").find((d) => d.provider === "google-translate");
  const tts = first("tts");
  const live = first("live");
  const pipelines = { live: !!live, cascade: !!stt && !!(llmNative || llmPivot) && !!tts, turn: !!(stt || live) && !!tts };

  const caps: CapabilityView[] = [];
  const measuredStt = latest(ev, "stt", "cer", "eval-real");
  caps.push({
    capability: "stt",
    status: measuredStt && measuredStt.n >= BARS.stt.minN ? (measuredStt.value <= BARS.stt.max ? "full" : "experimental") : levelFor(def, !!stt),
    provider: measuredStt?.provider || stt?.provider || "",
    basis: measuredStt ? `Measured: ${(measuredStt.value * 100).toFixed(1)}% CER on ${measuredStt.n} phone clips (${measuredStt.provider})` : stt ? `Documented by ${stt.provider}${stt.note ? ` — ${stt.note}` : ""}` : "No provider found",
  });
  // Language ID measured on synthetic speech says little about real callers: only real or text evals count.
  const lid = ev.find((e) => e.capability === "lid" && e.metric === "accuracy" && e.source !== "eval-synthetic");
  caps.push({
    capability: "lid",
    status: lid && lid.n >= BARS.lid.minN ? (lid.value >= BARS.lid.min ? "full" : "experimental") : ["en", "sw", "rw", "fr"].includes(def.code) ? (def.production || def.highResource ? "full" : "limited") : "unsupported",
    provider: "simu-desk",
    basis: lid ? `Measured: ${(lid.value * 100).toFixed(0)}% of ${lid.n} turns` : ["en", "sw", "rw", "fr"].includes(def.code) ? "Built-in detector (lexicon + spelling), tested on Simu Desk's labelled set" : "Not in the built-in detector yet",
  });
  const replyReview = reviews.reply;
  caps.push({
    capability: "llm",
    status: llmNative ? levelFor(def, true) : llmPivot ? "limited" : "unsupported",
    provider: llmNative ? "gemini-text" : llmPivot ? "google-translate" : "",
    basis: llmNative
      ? `Documented by Gemini${replyReview.n ? `; native rating ${replyReview.natural?.toFixed(1)}/5 from ${replyReview.n} reviews` : ""}`
      : llmPivot
        ? `Gemini's text models don't list it: reason in English and translate with Cloud Translation${replyReview.n ? `; native rating ${replyReview.natural?.toFixed(1)}/5` : ""}`
        : "No provider found",
  });
  caps.push({
    capability: "tts",
    status: reviews.tts.n >= BARS.tts.minN ? ((reviews.tts.natural ?? 0) >= BARS.tts.min ? "full" : "experimental") : levelFor(def, !!tts),
    provider: tts?.provider || "",
    basis: reviews.tts.n ? `Native speakers: ${reviews.tts.natural?.toFixed(1)}/5 natural, ${reviews.tts.clear?.toFixed(1)}/5 clear (${reviews.tts.n} ratings)` : tts ? `Documented by ${tts.provider}${tts.note ? ` — ${tts.note}` : ""}` : "No voice found",
  });
  caps.push({
    capability: "live",
    status: levelFor(def, !!live),
    provider: live?.provider || "",
    basis: live ? `Documented by ${live.provider}${live.note ? ` — ${live.note}` : ""}` : "Not offered by any realtime model",
  });

  // ── Overall ──
  const nativeReviewed = reviews.tts.n >= BARS.tts.minN && reviews.reply.n >= BARS.reply.minN && (reviews.tts.natural ?? 0) >= BARS.tts.min && (reviews.reply.natural ?? 0) >= BARS.reply.min;
  const task = latest(ev, "task", "completion");
  const slots = latest(ev, "slots", "accuracy");
  const failed: string[] = [];
  if (measuredStt && measuredStt.n >= BARS.stt.minN && measuredStt.value > BARS.stt.max) failed.push(`speech recognition missed the bar (${(measuredStt.value * 100).toFixed(1)}% CER)`);
  if (task && task.n >= BARS.task.minN && task.value < BARS.task.min) failed.push(`only ${(task.value * 100).toFixed(0)}% of test bookings completed`);
  if (slots && slots.n >= BARS.slots.minN && slots.value < BARS.slots.min) failed.push(`booking details captured exactly only ${(slots.value * 100).toFixed(0)}% of the time`);
  if (reviews.tts.n >= BARS.tts.minN && (reviews.tts.natural ?? 0) < BARS.tts.min) failed.push(`native speakers rated the voice ${reviews.tts.natural?.toFixed(1)}/5`);
  if (reviews.reply.n >= BARS.reply.minN && (reviews.reply.natural ?? 0) < BARS.reply.min) failed.push(`native speakers rated replies ${reviews.reply.natural?.toFixed(1)}/5`);
  const measuredPass =
    !!measuredStt && measuredStt.n >= BARS.stt.minN && measuredStt.value <= BARS.stt.max && !!task && task.n >= BARS.task.minN && task.value >= BARS.task.min && (!slots || slots.value >= BARS.slots.min);

  let status: Status;
  if (!hasPack(def.code)) {
    status = "unsupported";
    reasons.push("No phrase pack yet (greetings, keypad prompts and texts).");
  } else if (!pipelines.live && !pipelines.cascade) {
    status = "unsupported";
    reasons.push("No provider can both hear and speak it.");
  } else if (def.production) {
    status = "full";
    reasons.push("In production on Simu Desk calls.");
  } else if (failed.length) {
    status = "experimental";
    reasons.push(...failed.map((f) => f[0]!.toUpperCase() + f.slice(1) + "."));
  } else if (measuredPass && nativeReviewed) {
    status = "full";
    reasons.push("Measured on phone audio and approved by native speakers.");
  } else if (measuredPass) {
    status = "limited";
    reasons.push("Measured on phone audio; waiting for native-speaker reviews.");
  } else if (def.highResource && pipelines.live && pipelines.cascade) {
    status = "limited";
    reasons.push("Every layer is documented by providers, but it hasn't been measured on Simu Desk calls yet.");
  } else {
    status = "experimental";
    if (!llmNative) reasons.push("Gemini's text models don't officially list it.");
    if (!measuredStt) reasons.push("Not yet measured on real phone audio.");
    if (!nativeReviewed) reasons.push("Not yet reviewed by native speakers.");
  }
  if (PACKS[def.code] && !PACKS[def.code]!.reviewed && status !== "unsupported") reasons.push("Fixed phrases were written without a native speaker and need review.");

  return {
    code: def.code,
    name: def.name,
    status,
    pipelines,
    capabilities: caps,
    reasons,
    phrasePackReviewed: !!PACKS[def.code]?.reviewed,
    nativeReviewed,
  };
}

export const allStatuses = () => LANGUAGES.map((l) => languageStatus(l.code)!);

export const STATUS_LABEL: Record<Status, string> = {
  full: "Fully supported",
  limited: "Supported with limitations",
  experimental: "Experimental",
  unsupported: "Unsupported",
};

/** Plain words for lodge owners. */
export const OWNER_LABEL: Record<Status, string> = {
  full: "Ready",
  limited: "Works, still being checked",
  experimental: "Being tested",
  unsupported: "Not available yet",
};
