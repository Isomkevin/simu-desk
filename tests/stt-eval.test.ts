// Speech-to-text accuracy on recorded calls: manifest parsing, scoring, and the script end to end against a
// stand-in speech server (OpenAI-style /v1/audio/transcriptions).
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { markdownTable, parseCsv, parseManifest, rank, scoreProvider } from "../src/lang/stteval";

test("CSV: quotes, commas and line breaks inside quotes, BOM, CRLF", () => {
  expect(parseCsv('﻿file,reference\r\n"a.wav","Habari, nataka chumba"\r\nb.wav,"Alisema ""sawa""\nkesho"\r\n')).toEqual([
    ["file", "reference"],
    ["a.wav", "Habari, nataka chumba"],
    ["b.wav", 'Alisema "sawa"\nkesho'],
  ]);
});

test("manifest: CSV and JSON, default language, slots, untranscribed rows skipped", () => {
  const csv = parseManifest("file,reference,slots\nx.mp3,Nataka chumba Jumamosi,Jumamosi|chumba\ny.mp3,,\n", "csv");
  expect(csv.skipped).toBe(1);
  expect(csv.items).toEqual([{ file: "x.mp3", reference: "Nataka chumba Jumamosi", lang: "sw", slots: ["Jumamosi", "chumba"], note: "" }]);
  const json = parseManifest(JSON.stringify([{ file: "z.wav", reference: "Hello", lang: "en", slots: ["Amina"] }]), "json");
  expect(json.items[0]).toMatchObject({ lang: "en", slots: ["Amina"] });
  expect(() => parseManifest("audio,text\na,b\n", "csv")).toThrow("file");
});

test("scoring: pooled WER over all words, failures count as all wrong, booking details, ranking", () => {
  const items = [
    { file: "1", reference: "nataka chumba kesho", lang: "sw", slots: ["kesho"], note: "" },
    { file: "2", reference: "watu wawili tu", lang: "sw", slots: ["wawili"], note: "" },
  ];
  const results = [
    { file: "1", provider: "a", hypothesis: "Nataka chumba, kesho!", ms: 900 },
    { file: "2", provider: "a", hypothesis: "watu wawili", ms: 1100 },
    { file: "1", provider: "b", hypothesis: "nataka chumba kesho", ms: 400 },
    { file: "2", provider: "b", hypothesis: null, ms: 20_000 },
  ];
  const a = scoreProvider("a", "sw", items, results);
  expect(a.wer).toBeCloseTo(1 / 6); // one word missing out of six
  expect(a.failed).toBe(0);
  expect(a.slotRecall).toBe(1);
  const b = scoreProvider("b", "sw", items, results);
  expect(b.failed).toBe(1);
  expect(b.wer).toBeCloseTo(3 / 6); // the failed recording's three words all count as wrong
  expect(b.slotRecall).toBe(0.5);
  expect(b.p50Ms).toBe(400); // latency only from recordings that worked
  expect(rank([b, a]).map((s) => s.provider)).toEqual(["a", "b"]);
  expect(markdownTable([a, b])).toContain("| a | 2 | 0 | 16.7% |");
});

// ── The script, end to end ──
const names: string[] = [];
const fake = Bun.serve({
  port: 0,
  async fetch(req) {
    const form = await req.formData();
    const f = form.get("file") as File;
    const name = f.name;
    names.push(name);
    const said = (await f.text()).trim(); // the "audio" is the words, so the stand-in can echo them with mistakes
    return Response.json({ text: name.endsWith(".mp3") ? said.replace("kesho", "keshoo") : said, language: "swahili" });
  },
});
afterAll(() => fake.stop(true));

// The stand-in server is on localhost: keep any outbound proxy out of the way.
const noProxy = (env: Record<string, string | undefined>) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(https?|all)_proxy$/i.test(k)));

test("bun run stt-eval: --init lists recordings; a run scores them and writes the report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "stt-eval-"));
  writeFileSync(join(dir, "call-1.mp3"), "nataka chumba kesho");
  writeFileSync(join(dir, "call-2.wav"), "watu wawili");
  writeFileSync(join(dir, "notes.txt"), "ignore me");
  // Async spawn: the stand-in server lives in this process and must keep answering while the script runs.
  const run = async (args: string[]) => {
    const proc = Bun.spawn(["bun", "scripts/stt-eval.ts", ...args], {
      env: { ...noProxy(process.env), GEMINI_API_KEY: "", ELEVENLABS_STT_KEY: "", STT_URL_SW: `http://localhost:${fake.port}`, DATABASE_PATH: ":memory:" },
      cwd: join(import.meta.dir, ".."),
      stdout: "pipe",
      stderr: "pipe",
    });
    return { exitCode: await proc.exited };
  };
  let r = await run(["--init", dir]);
  expect(r.exitCode).toBe(0);
  const manifest = readFileSync(join(dir, "manifest.csv"), "utf8");
  expect(manifest).toContain('"call-1.mp3",,sw,,');
  expect(manifest).not.toContain("notes.txt");
  expect((await run(["--init", dir])).exitCode).not.toBe(0); // never overwrites a manifest

  writeFileSync(join(dir, "manifest.csv"), 'file,reference,lang,slots,note\n"call-1.mp3",nataka chumba kesho,sw,kesho,\n"call-2.wav",watu wawili,sw,,\n');
  const out = join(dir, "out");
  r = await run([join(dir, "manifest.csv"), `--out=${out}`]);
  expect(r.exitCode).toBe(0);
  const report = readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".md"))!), "utf8");
  expect(report).toContain("| openai-compatible | 2 | 0 | 20.0% |"); // 1 wrong word out of 5
  expect(report).toContain("heard: nataka chumba keshoo");
  const json = JSON.parse(readFileSync(join(out, readdirSync(out).find((f) => f.endsWith(".json"))!), "utf8"));
  expect(json.results).toHaveLength(2);
  expect(names.sort()).toEqual(["turn.mp3", "turn.wav"]); // uploads named after their real format
}, 60_000);
