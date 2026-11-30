// The evaluation script runs end to end against a fake Gemini (TTS, transcription, receptionist) and stores
// evidence + replies for native review in the database it is pointed at. Also checks the metric helpers.
import { afterAll, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { rmSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { cer, normalize, phoneChannel, slotRecall, wer } from "../src/lang/metrics";

test("metrics: WER, CER (spaces ignored), booking-detail recall, phone line", () => {
  expect(wer("Ndashaka icyumba amajoro atatu", "ndashaka icyumba amajoro atatu")).toBe(0);
  expect(wer("one two three four", "one two four")).toBe(0.25);
  expect(cer("Murakoze cyane", "murakozecyane")).toBe(0);
  expect(cer("abcd", "abxd")).toBe(0.25);
  expect(normalize("Bonjour, ça va ?")).toBe("bonjour ça va");
  expect(slotRecall(["Uwase Diane", "0788 123 456"], "nitwa uwase diane, nimero 0788123456")).toEqual({ hit: 2, total: 2 });
  expect(slotRecall(["babiri"], "batatu")).toEqual({ hit: 0, total: 1 });
  const tone = Int16Array.from({ length: 24000 }, (_, i) => Math.round(8000 * Math.sin((i / 24000) * 2 * Math.PI * 300)));
  const line = phoneChannel(tone, 24000, { snrDb: 15 });
  expect(line.length).toBe(16000);
  expect(Math.max(...line)).toBeGreaterThan(4000); // speech survives the μ-law round trip
});

const dir = mkdtempSync(join(tmpdir(), "sd-langeval-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("lang-eval: synthetic + tasks for Kinyarwanda against a fake Gemini", async () => {
  const pcm = Buffer.from(Int16Array.from({ length: 12000 }, (_, i) => Math.round(6000 * Math.sin(i / 8))).buffer).toString("base64");
  const fake = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const body: any = await req.json();
      const say = (parts: any[]) => Response.json({ candidates: [{ content: { role: "model", parts } }] });
      if (url.pathname.includes("tts")) return say([{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm } }]);
      const lastUser = [...body.contents].reverse().find((c: any) => c.role === "user");
      const text = lastUser.parts.map((p: any) => p.text ?? "").join(" ");
      if (text.includes("Transcribe this phone audio")) return say([{ text: "rw\nMuraho, mufite icyumba cy'abantu babiri ku wa gatanu?" }]);
      const fn = lastUser.parts.find((p: any) => p.functionResponse)?.functionResponse;
      if (fn?.name === "check_availability") return say([{ text: "Yego, dufite icyumba. Mwitwa nde?" }]);
      if (fn?.name === "hold_booking") return say([{ text: "Nabafatiye icyumba amajoro abiri." }]);
      const dates = text.match(/\d{4}-\d{2}-\d{2}/g);
      if (dates?.length === 2) return say([{ functionCall: { name: "check_availability", args: { check_in: dates[0], check_out: dates[1], guests: 2 } } }]);
      const name = /(?:Nitwa|name is|Jina langu ni|m'appelle)\s+([A-Z][\wé]+ [A-Z][\wé]+)/.exec(text)?.[1];
      if (name) {
        const prior = body.contents.flatMap((c: any) => c.parts).find((p: any) => p.functionCall?.name === "check_availability")?.functionCall.args;
        return say([{ functionCall: { name: "hold_booking", args: { room_type_id: 1, check_in: prior.check_in, check_out: prior.check_out, guests: 2, guest_name: name } } }]);
      }
      return say([{ text: "Yego, ni byiza." }]);
    },
  });
  const dbPath = join(dir, "simu.sqlite");
  const proc = Bun.spawn([process.execPath, "scripts/lang-eval.ts", "rw", "--modes=synthetic,tasks"], {
    env: { ...process.env, NODE_ENV: "production", GEMINI_API_KEY: "test", GEMINI_API_BASE: `http://localhost:${fake.port}`, DATABASE_PATH: dbPath, TRANSLATE_API_KEY: "", STT_URL_RW: "" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  const out = await new Response(proc.stdout).text();
  fake.stop(true);
  if (code !== 0) throw new Error(out + (await new Response(proc.stderr).text()));
  expect(out).toContain("Kinyarwanda — synthetic");
  expect(out).toContain("| gemini |");
  expect(out).toContain("Kinyarwanda booking, two nights: held 2 night(s), 2 guest(s), “Uwase Diane” ✓");

  const db = new Database(dbPath);
  const ev = db.query<{ capability: string; metric: string; source: string; value: number }, []>("SELECT capability, metric, source, value FROM language_evidence WHERE lang = 'rw'").all();
  expect(ev.some((e) => e.capability === "stt" && e.source === "eval-synthetic")).toBe(true);
  // One scripted Kinyarwanda booking + the switch-to-English scenario.
  expect(ev.find((e) => e.capability === "task")).toMatchObject({ source: "eval-text" });
  const samples = db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM language_samples WHERE lang = 'rw'").get()!.n;
  expect(samples).toBeGreaterThan(3);
  db.close();
}, 60_000);
