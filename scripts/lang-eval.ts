// Language evaluation against the real providers, on phone-quality audio. Results are stored as evidence
// (language_evidence) that drives each language's status in /admin/languages, plus a Markdown report in
// data/lang-eval/. Run it where the Simu Desk database lives (locally, or `docker compose exec app bun run lang-eval`).
//
//   bun run lang-eval                      all modes, Kinyarwanda, French, Swahili, English
//   bun run lang-eval rw fr                only those languages
//   bun run lang-eval rw --modes=clips     only real recordings from the review kit
//   options: --modes=synthetic,clips,tasks   --stt=gemini,gemini-transcribe,elevenlabs,openai-compatible   --snr=15
//
// Modes
//   synthetic  Gemini TTS speaks each test sentence → 8 kHz μ-law phone line (+ noise) → every available STT.
//              Catches broken voices and unsupported languages cheaply. It is machine-to-machine, so it NEVER
//              upgrades a language's status on its own (recorded as "eval-synthetic").
//   clips      Real recordings native speakers made in the review kit (data/review-clips) → phone line → STT.
//              The evidence that counts for speech recognition ("eval-real").
//   tasks      Scripted booking conversations through the real receptionist (Gemini + booking tools) on a
//              throw-away copy of the database: did it hold the right booking, in the right language?
//              Replies are saved for native speakers to rate in the review kit ("eval-text").
//
// Costs: roughly 1 TTS + 1–4 STT calls per sentence (~12 per language) and 4–6 model calls per conversation.
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "../src/config";
import * as dbm from "../src/db";
import { seedDemo } from "../src/seed";
import { properties } from "../src/repo";
import { synthesizePcm, parseWav, mediaDir } from "../src/ai/tts";
import { transcribeAudio } from "../src/ai/stt";
import { dropSession, getSession, runTurn } from "../src/ai/agent";
import { pcm16ToWav, int16ToBytes, bytesToB64 } from "../src/lib/audio";
import { addDays, today } from "../src/lib/util";
import { isDocumented, languageName } from "../src/lang/languages";
import { scribeKey, speechServer, type SttProvider } from "../src/lang/routing";
import { detectLanguage } from "../src/lang/detect";
import { cer, mean, p50, phoneChannel, slotRecall, wer, normalize } from "../src/lang/metrics";
import { SCENARIOS, UTTERANCES } from "../src/lang/corpus";
import { serializeSettings } from "../src/lang/settings";
import { recordEvidence, type Evidence } from "../src/lang/capability";
import { withUsage } from "../src/governance";

const args = process.argv.slice(2);
const opt = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const langs = args.filter((a) => !a.startsWith("--"));
const LANGS = langs.length ? langs : ["rw", "fr", "sw", "en"];
const MODES = (opt("modes") ?? "synthetic,clips,tasks").split(",");
const SNR = Number(opt("snr") ?? 15);
const wantStt = opt("stt")?.split(",") as SttProvider[] | undefined;

type Row = Omit<Evidence, "id" | "created_at">;
const evidence: Row[] = [];
const samples: { lang: string; text: string; context: string }[] = [];
const report: string[] = [`# Simu Desk language evaluation — ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, "", `Languages: ${LANGS.map(languageName).join(", ")} · modes: ${MODES.join(", ")} · phone line: 8 kHz μ-law, SNR ${SNR} dB`, ""];
const log = (s = "") => {
  console.log(s);
  report.push(s);
};

function sttProviders(lang: string): SttProvider[] {
  const all: SttProvider[] = [];
  if (config.ai.geminiApiKey) all.push("gemini");
  if (config.ai.geminiApiKey && isDocumented(lang, "stt", "gemini-transcribe")) all.push("gemini-transcribe");
  if (scribeKey() && isDocumented(lang, "stt", "elevenlabs-scribe")) all.push("elevenlabs");
  if (speechServer.sttUrl(lang)) all.push("openai-compatible");
  return wantStt ? all.filter((p) => wantStt.includes(p)) : all;
}

const wavB64 = (pcm: Int16Array, rate = 16000) => bytesToB64(pcm16ToWav(int16ToBytes(pcm), rate));

interface SttScore {
  cer: number[];
  wer: number[];
  slotsHit: number;
  slotsTotal: number;
  lidOk: number;
  ms: number[];
  empty: number;
  worst: { ref: string; hyp: string; cer: number }[];
}
const blank = (): SttScore => ({ cer: [], wer: [], slotsHit: 0, slotsTotal: 0, lidOk: 0, ms: [], empty: 0, worst: [] });

async function scoreStt(lang: string, provider: SttProvider, items: { ref: string; slots?: string[]; pcm: Int16Array }[], score: SttScore) {
  for (const it of items) {
    const r = await transcribeAudio({ mimeType: "audio/wav", data: wavB64(it.pcm) }, { lang, candidates: [lang, "en"], provider }).catch(() => null);
    const hyp = r?.text ?? "";
    if (!hyp) score.empty++;
    const c = cer(it.ref, hyp);
    score.cer.push(c);
    score.wer.push(wer(it.ref, hyp));
    const s = slotRecall(it.slots, hyp);
    score.slotsHit += s.hit;
    score.slotsTotal += s.total;
    if (detectLanguage(hyp).lang === lang || r?.lang === lang) score.lidOk++;
    if (r) score.ms.push(r.ms);
    score.worst.push({ ref: it.ref, hyp, cer: c });
  }
  score.worst = score.worst.sort((a, b) => b.cer - a.cer).slice(0, 3);
}

function sttTable(lang: string, scores: Map<SttProvider, SttScore>, source: "eval-synthetic" | "eval-real") {
  log(`| STT provider | CER | WER | Booking details kept | Language identified | Empty | p50 latency |`);
  log(`|---|---|---|---|---|---|---|`);
  for (const [provider, s] of scores) {
    const n = s.cer.length;
    log(`| ${provider} | ${(mean(s.cer) * 100).toFixed(1)}% | ${(mean(s.wer) * 100).toFixed(1)}% | ${s.slotsTotal ? `${s.slotsHit}/${s.slotsTotal}` : "–"} | ${s.lidOk}/${n} | ${s.empty} | ${Math.round(p50(s.ms))} ms |`);
    evidence.push({ lang, capability: "stt", provider, metric: "cer", value: mean(s.cer), n, source, detail: `WER ${(mean(s.wer) * 100).toFixed(1)}%` });
    evidence.push({ lang, capability: "lid", provider, metric: "accuracy", value: n ? s.lidOk / n : 0, n, source, detail: "" });
    if (s.slotsTotal) evidence.push({ lang, capability: "slots", provider, metric: "accuracy", value: s.slotsHit / s.slotsTotal, n: s.slotsTotal, source, detail: "from transcripts" });
    if (s.ms.length) evidence.push({ lang, capability: "latency", provider: `stt:${provider}`, metric: "latency_ms", value: p50(s.ms), n: s.ms.length, source, detail: "p50" });
  }
  for (const [provider, s] of scores) for (const w of s.worst.filter((x) => x.cer > 0.15)) log(`- ${provider} worst: “${w.ref}” → “${w.hyp || "(nothing)"}” (${(w.cer * 100).toFixed(0)}% CER)`);
}

async function synthetic(lang: string) {
  const items: { ref: string; slots?: string[]; pcm: Int16Array }[] = [];
  const ttsMs: number[] = [];
  for (const u of UTTERANCES.filter((x) => x.lang === lang)) {
    const t0 = Date.now();
    const audio = await synthesizePcm(u.text, lang).catch((e) => (console.warn(`  TTS failed: ${e}`), null));
    if (!audio) continue;
    ttsMs.push(Date.now() - t0);
    items.push({ ref: u.text, slots: u.slots, pcm: phoneChannel(audio.pcm, audio.rate, { snrDb: SNR }) });
  }
  log(`### ${languageName(lang)} — synthetic (TTS → phone line → STT)`);
  if (!items.length) return log("No voice produced any audio for this language.\n");
  log(`Voice: ${items.length} sentences, p50 ${Math.round(p50(ttsMs))} ms per sentence.`);
  evidence.push({ lang, capability: "latency", provider: "tts:gemini", metric: "latency_ms", value: p50(ttsMs), n: ttsMs.length, source: "eval-synthetic", detail: "p50" });
  const scores = new Map<SttProvider, SttScore>();
  for (const p of sttProviders(lang)) {
    const s = blank();
    await scoreStt(lang, p, items, s);
    scores.set(p, s);
  }
  sttTable(lang, scores, "eval-synthetic");
  log("");
}

async function clips(lang: string) {
  const rows = dbm.db.query<{ prompt_key: string; reference: string; file: string; reviewer: string }, [string]>("SELECT prompt_key, reference, file, reviewer FROM review_clips WHERE lang = ?").all(lang);
  log(`### ${languageName(lang)} — real recordings (review kit → phone line → STT)`);
  if (!rows.length) return log(`No recordings yet. Create a review link in /admin/languages and ask native speakers to record.\n`);
  const dir = join(mediaDir, "..", "review-clips");
  const items: { ref: string; slots?: string[]; pcm: Int16Array }[] = [];
  for (const r of rows) {
    const path = join(dir, r.file);
    if (!existsSync(path)) continue;
    const wav = parseWav(new Uint8Array(readFileSync(path)));
    items.push({ ref: r.reference, slots: UTTERANCES.find((u) => u.key === r.prompt_key)?.slots, pcm: phoneChannel(wav.pcm, wav.rate, {}) });
  }
  log(`${items.length} clips from ${new Set(rows.map((r) => r.reviewer)).size} speakers.`);
  const scores = new Map<SttProvider, SttScore>();
  for (const p of sttProviders(lang)) {
    const s = blank();
    await scoreStt(lang, p, items, s);
    scores.set(p, s);
  }
  sttTable(lang, scores, "eval-real");
  log("");
}

async function tasks(lang: string) {
  const list = SCENARIOS.filter((s) => s.lang === lang);
  log(`### ${languageName(lang)} — booking conversations (text, real receptionist)`);
  if (!list.length) return log("No scripted conversations for this language.\n");
  let done = 0;
  let slotOk = 0;
  let slotN = 0;
  let langOk = 0;
  let langN = 0;
  const turnMs: number[] = [];
  for (const sc of list) {
    dbm.resetDatabase(":memory:");
    const pid = seedDemo({ atNumber: "+250788100200", ownerPhone: "+250788300400" });
    properties.update(pid, { country: "RW", currency: "RWF", languages: serializeSettings({ enabled: [...new Set([sc.lang, "en", "fr"])], primary: sc.lang, menu: "off", greetings: {}, glossary: "" }) });
    const p = properties.byId(pid)!;
    const id = `eval-${sc.key}-${Date.now()}`;
    const session = getSession(id, p, "+250788111222", "phone");
    const ci = addDays(today(), 10);
    const co = addDays(ci, sc.expect.nights);
    let expectLang = sc.lang;
    for (const raw of sc.turns) {
      const text = raw.replace("{checkin}", ci).replace("{checkout}", co);
      if (/english/i.test(text)) expectLang = "en";
      const t0 = Date.now();
      const r = await withUsage({ propertyId: pid, sessionId: id, test: true }, () => runTurn(session, { text })).catch((e) => ({ reply: `(error: ${e})`, lang: sc.lang }) as any);
      turnMs.push(Date.now() - t0);
      const d = detectLanguage(r.reply);
      langN++;
      if (d.lang === expectLang || d.lang === "und") langOk++;
      samples.push({ lang: expectLang, text: r.reply, context: `${sc.title}: guest said “${text}”` });
    }
    const b = dbm.db.query<{ nights: number; guests: number; guest_name: string }, []>("SELECT nights, guests, guest_name FROM bookings ORDER BY id DESC LIMIT 1").get();
    const ok = { nights: b?.nights === sc.expect.nights, guests: b?.guests === sc.expect.guests, name: !!b && normalize(b.guest_name).includes(normalize(sc.expect.name).split(" ")[0]!) };
    slotN += 3;
    slotOk += Object.values(ok).filter(Boolean).length;
    if (b && ok.nights && ok.guests && ok.name) done++;
    log(`- ${sc.title}: ${b ? `held ${b.nights} night(s), ${b.guests} guest(s), “${b.guest_name}”` : "no booking"} ${b && ok.nights && ok.guests && ok.name ? "✓" : "✗"}`);
    dropSession(id);
  }
  log(`Completed ${done}/${list.length} · booking details ${slotOk}/${slotN} · replies in the right language ${langOk}/${langN} · p50 turn ${Math.round(p50(turnMs))} ms`);
  log(`(These conversations were written by the Simu Desk team${list.some((s) => !s.reviewed) ? "; the non-English/Swahili ones still need native review" : ""}.)\n`);
  evidence.push({ lang, capability: "task", provider: "gemini", metric: "completion", value: done / list.length, n: list.length, source: "eval-text", detail: `replies in language ${langOk}/${langN}` });
  evidence.push({ lang, capability: "slots", provider: "gemini", metric: "accuracy", value: slotOk / slotN, n: slotN, source: "eval-text", detail: "booking fields" });
  evidence.push({ lang, capability: "latency", provider: "agent-turn", metric: "latency_ms", value: p50(turnMs), n: turnMs.length, source: "eval-text", detail: "p50 text turn incl. tools" });
}

async function main() {
  if ((MODES.includes("synthetic") || MODES.includes("tasks")) && !config.ai.geminiApiKey) {
    console.error("GEMINI_API_KEY is not set. Put it in .env (synthetic and tasks modes need it), or run --modes=clips with STT_URL_<LANG>.");
    process.exit(1);
  }
  console.log(`Simu Desk language evaluation: ${LANGS.join(", ")} (${MODES.join(", ")}). STT providers per language: ${LANGS.map((l) => `${l}=${sttProviders(l).join("+") || "none"}`).join(" ")}\n`);
  for (const lang of LANGS) {
    if (MODES.includes("clips")) await clips(lang); // reads the real database: run before tasks swap it
  }
  for (const lang of LANGS) if (MODES.includes("synthetic")) await synthetic(lang);
  for (const lang of LANGS) if (MODES.includes("tasks")) await tasks(lang);

  // Back to the real database to keep the evidence and the replies for native review.
  dbm.resetDatabase(config.databasePath);
  for (const e of evidence) recordEvidence(e);
  const ins = dbm.db.query("INSERT INTO language_samples (lang, kind, context, text, source, created_at) VALUES (?, 'reply', ?, ?, 'lang-eval', ?)");
  for (const s of samples) if (s.text && !s.text.startsWith("(error")) ins.run(s.lang, s.context, s.text, new Date().toISOString());
  const dir = join(mediaDir, "..", "lang-eval");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}.md`);
  await Bun.write(file, report.join("\n") + "\n");
  console.log(`\nSaved ${evidence.length} measurements and ${samples.length} replies for native review. Report: ${file}`);
  console.log("Open /admin/languages to see each language's status update.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
