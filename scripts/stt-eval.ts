// Speech-to-text accuracy on RECORDED CALLS (default: Swahili). Each provider Simu Desk can use hears the same
// recordings; the transcripts are scored against careful human transcripts. Use it to decide, with your own
// callers' audio, which provider to route a language to (Languages → routes, or STT_URL_<LANG>).
//
//   bun run stt-eval data/stt-eval/calls/manifest.csv                 every configured provider, Swahili
//   bun run stt-eval manifest.csv --stt=gemini,elevenlabs             only these
//   bun run stt-eval manifest.json --lang=sw --vocab="Kijani,Naivasha,Lake View"
//   bun run stt-eval --init data/stt-eval/calls                       write manifest.csv listing the audio there
//
// Manifest (CSV with a header row, or JSON array):
//   file        audio file, relative to the manifest (.wav .mp3 .ogg .oga .opus .m4a .webm .flac)
//   reference   exactly what was said, written by a fluent speaker (rows without one are skipped)
//   lang        optional, default --lang (sw)
//   slots       optional, booking details that must come out right, separated by | (e.g. Amina|15,000|Jumamosi)
//   note        optional
//
// Providers: gemini and gemini-transcribe (GEMINI_API_KEY), elevenlabs (ELEVENLABS_STT_KEY), openai-compatible
// (STT_URL_<LANG>, e.g. a Soniox, Intron or self-hosted Whisper/MMS server behind an OpenAI-style endpoint).
// The recordings are used as they are: they are already phone audio, so no line simulation is added.
//
// Privacy: call recordings and transcripts are personal data. The report stays on this machine (data/stt-eval/);
// only send recordings to providers your lodges' callers have agreed to (the same ones used on live calls).
// Cost: one transcription per recording per provider.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { config } from "../src/config";
import { transcribeAudio } from "../src/ai/stt";
import { scribeKey, speechServer, type SttProvider } from "../src/lang/routing";
import { languageName } from "../src/lang/languages";
import { markdownTable, parseManifest, rank, scoreProvider, type EvalItem, type EvalResult } from "../src/lang/stteval";

const args = process.argv.slice(2);
const opt = (name: string) => {
  const a = args.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3) : undefined;
};
const positional = args.filter((a) => !a.startsWith("--"));
const MIME: Record<string, string> = { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".opus": "audio/ogg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".webm": "audio/webm", ".flac": "audio/flac" };

if (args.includes("--init")) {
  const dir = resolve(positional[0] ?? "data/stt-eval/calls");
  if (!existsSync(dir)) throw new Error(`No folder ${dir}`);
  const files = readdirSync(dir).filter((f) => MIME[extname(f).toLowerCase()]).sort();
  const out = join(dir, "manifest.csv");
  if (existsSync(out)) throw new Error(`${out} already exists; not overwriting it.`);
  writeFileSync(out, ["file,reference,lang,slots,note", ...files.map((f) => `"${f.replace(/"/g, '""')}",,${opt("lang") ?? "sw"},,`)].join("\n") + "\n");
  console.log(`Wrote ${out} with ${files.length} recordings. Fill in the reference column (what was really said), then run:\n  bun run stt-eval ${out}`);
  process.exit(0);
}

const manifestPath = positional[0];
if (!manifestPath) {
  console.error("Usage: bun run stt-eval <manifest.csv|manifest.json> [--stt=gemini,elevenlabs] [--lang=sw] [--vocab=a,b]\n       bun run stt-eval --init <folder-with-recordings>");
  process.exit(2);
}
const LANG = opt("lang") ?? "sw";
const VOCAB = (opt("vocab") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const wanted = opt("stt")?.split(",").map((s) => s.trim()) as SttProvider[] | undefined;
const root = dirname(resolve(manifestPath));
const { items, skipped } = parseManifest(readFileSync(manifestPath, "utf8"), extname(manifestPath).toLowerCase() === ".json" ? "json" : "csv", LANG);
const missing = items.filter((i) => !existsSync(join(root, i.file)));
if (missing.length) console.warn(`Skipping ${missing.length} recording(s) not found: ${missing.slice(0, 5).map((m) => m.file).join(", ")}${missing.length > 5 ? "…" : ""}`);
const usable = items.filter((i) => existsSync(join(root, i.file)) && MIME[extname(i.file).toLowerCase()]);
if (!usable.length) {
  console.error(`No recordings with a reference transcript in ${manifestPath}${skipped ? ` (${skipped} still need one)` : ""}.`);
  process.exit(1);
}

function configured(lang: string): SttProvider[] {
  const all: SttProvider[] = [];
  if (config.ai.geminiApiKey) all.push("gemini", "gemini-transcribe");
  if (scribeKey()) all.push("elevenlabs");
  if (speechServer.sttUrl(lang)) all.push("openai-compatible");
  return wanted ? all.filter((p) => wanted.includes(p)) : all;
}

const langs = [...new Set(usable.map((i) => i.lang))];
const results: EvalResult[] = [];
const report: string[] = [
  `# Speech-to-text on recorded calls — ${new Date().toISOString().slice(0, 16).replace("T", " ")}`,
  "",
  `Manifest: ${basename(manifestPath)} · ${usable.length} recordings${skipped ? ` (${skipped} without a reference skipped)` : ""} · ${langs.map(languageName).join(", ")}`,
  "",
  "WER/CER: share of words/characters wrong (lower is better). Booking details: names, amounts and dates heard exactly — what decides whether a booking comes out right. A failed recording counts as all words wrong.",
  "",
];

for (const lang of langs) {
  const list = usable.filter((i) => i.lang === lang);
  const providers = configured(lang);
  console.log(`\n${languageName(lang)}: ${list.length} recordings · providers: ${providers.join(", ") || "none configured"}`);
  if (!providers.length) {
    report.push(`## ${languageName(lang)}`, "", "No provider configured (set GEMINI_API_KEY, ELEVENLABS_STT_KEY or STT_URL_" + lang.toUpperCase() + ").", "");
    continue;
  }
  for (const provider of providers) {
    let n = 0;
    for (const it of list) {
      const data = readFileSync(join(root, it.file)).toString("base64");
      const t0 = Date.now();
      const r = await transcribeAudio({ mimeType: MIME[extname(it.file).toLowerCase()]!, data }, { lang, candidates: [lang], vocabulary: VOCAB, provider }).catch((e) => {
        console.warn(`  ${provider} ${it.file}: ${e}`);
        return null;
      });
      // transcribeAudio quietly falls back to Gemini when a provider fails; that must not count for this provider.
      const ok = r && r.provider === provider;
      results.push({ file: it.file, provider, hypothesis: ok ? r.text : null, ms: ok ? r.ms : Date.now() - t0, ...(ok ? {} : { error: r ? `fell back to ${r.provider}` : "failed" }) });
      process.stdout.write(`\r  ${provider}: ${++n}/${list.length}`);
    }
    process.stdout.write("\n");
  }
  const scores = providers.map((p) => scoreProvider(p, lang, list, results));
  const table = markdownTable(scores);
  console.log(`\n${table}`);
  const best = rank(scores)[0]!;
  report.push(`## ${languageName(lang)}`, "", table, "", `Best on these recordings: **${best.provider}**.${list.length < 30 ? ` Only ${list.length} recordings: treat differences of a few points as noise; 50+ calls from different callers give a reliable answer.` : ""}`, "");
  // Worst recordings per provider, so a fluent speaker can see what goes wrong.
  report.push("<details><summary>Hardest recordings</summary>", "");
  for (const p of providers) {
    const mine = results.filter((r) => r.provider === p && list.some((i) => i.file === r.file));
    const worst = list
      .map((i) => ({ i, r: mine.find((r) => r.file === i.file) }))
      .map(({ i, r }) => ({ i, r, w: scoreProvider(p, lang, [i], r ? [r] : []).wer }))
      .sort((a, b) => b.w - a.w)
      .slice(0, 3);
    report.push(`**${p}**`, "");
    for (const { i, r, w } of worst) report.push(`- ${i.file} (WER ${(w * 100).toFixed(0)}%)  \n  said: ${i.reference}  \n  heard: ${r?.hypothesis ?? `(${r?.error ?? "failed"})`}`);
    report.push("");
  }
  report.push("</details>", "");
}

const outDir = resolve(opt("out") ?? "data/stt-eval");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
writeFileSync(join(outDir, `report-${stamp}.md`), report.join("\n"));
writeFileSync(join(outDir, `results-${stamp}.json`), JSON.stringify({ manifest: basename(manifestPath), items: usable as EvalItem[], results }, null, 2));
console.log(`\nReport: ${join(outDir, `report-${stamp}.md`)}`);
