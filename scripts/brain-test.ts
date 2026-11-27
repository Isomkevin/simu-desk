// bun run brain-test — ring every voice brain with the same simulated booking calls and compare them.
//
//   bun run brain-test                          all brains of the first lodge (its own, else the server defaults)
//   bun run brain-test --lodge kijani --brains conn:2,env:gemini --scenarios book-sw --runs 3
//   bun run brain-test --text                   skip text-to-speech: the caller types (tests reasoning and tools only)
//
// Calls run against a copy of the database, so no real bookings, texts or M-Pesa prompts are made.
// Results are saved to the real database (brain_runs) and shown under Connections → Voice brain.
import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const flag = (name: string) => process.argv.includes(`--${name}`);

const realPath = resolve(process.env.DATABASE_PATH ?? "./data/simu-desk.sqlite");
if (!existsSync(realPath)) {
  console.error(`No database at ${realPath}. Set DATABASE_PATH or run Simu Desk once first.`);
  process.exit(1);
}

// Work on a copy (with its encryption key, so stored brain keys still decrypt).
const work = mkdtempSync(join(tmpdir(), "simu-brain-test-"));
const copyPath = join(work, "simu-desk.sqlite");
new Database(realPath, { readonly: true }).run(`VACUUM INTO '${copyPath.replace(/'/g, "''")}'`);
const keyFile = join(dirname(realPath), ".secret-key");
if (existsSync(keyFile)) copyFileSync(keyFile, join(work, ".secret-key"));
process.env.DATABASE_PATH = copyPath;
process.env.LOG_LEVEL ??= "warn";

const { config } = await import("../src/config");
config.at.apiKey = ""; // texts are logged, not sent
config.mpesa.mode = "demo"; // deposits are simulated
const { properties } = await import("../src/repo");
const { resolveBrains, serverBrains } = await import("../src/voice/brains");
const { runScenario, saveRun, scenarios } = await import("../src/voice/braintest");

const property = (arg("lodge") && properties.bySlug(arg("lodge")!)) || properties.all()[0];
if (!property) {
  console.error("No lodge found.");
  process.exit(1);
}
let brains = [...(await resolveBrains(property.id)), ...serverBrains()].filter((b, i, all) => all.findIndex((x) => x.id === b.id) === i && b.kind !== "vapi");
const wanted = arg("brains")?.split(",").map((s) => s.trim());
if (wanted) brains = brains.filter((b) => wanted.includes(b.id) || wanted.includes(b.kind));
if (!brains.length) {
  console.error("No voice brains to test. Connect one under Connections → Voice brain, or set GEMINI_API_KEY.");
  process.exit(1);
}
const wantedSc = arg("scenarios")?.split(",");
const list = scenarios(property).filter((s) => !wantedSc || wantedSc.includes(s.key));
const runs = Math.max(1, Number(arg("runs") ?? 1));
const voice = !flag("text") && !!config.ai.geminiApiKey;

console.log(`\nSimu Desk brain test — ${property.name}`);
console.log(`Caller: ${voice ? "speaks (Gemini text-to-speech, 8 kHz phone audio)" : "types its lines (text mode)"}; ${list.length} scenario(s) × ${runs} run(s) × ${brains.length} brain(s)\n`);

const realDb = new Database(realPath);
const rows: string[][] = [];
for (const brain of brains) {
  for (const sc of list) {
    for (let n = 0; n < runs; n++) {
      process.stdout.write(`  ${brain.label} · ${sc.title}${runs > 1 ? ` (#${n + 1})` : ""} … `);
      const r = await runScenario(property, brain, sc, { voice });
      saveRun(property.id, r, realDb);
      console.log(r.error ? `failed: ${r.error}` : `${sc.key.startsWith("book") ? (r.booked ? "booked" : "NOT booked") : "done"}, ${r.seconds}s`);
      rows.push([
        brain.label,
        sc.key,
        sc.key.startsWith("book") ? (r.booked ? "yes" : "no") : "-",
        r.firstAudioMs == null ? "-" : `${(r.firstAudioMs / 1000).toFixed(1)}s`,
        r.avgReplyMs == null ? "-" : `${(r.avgReplyMs / 1000).toFixed(1)}s`,
        `${r.toolCalls - r.toolErrors}/${r.toolCalls}`,
        String(r.turns),
      ]);
    }
  }
}
realDb.close();

const head = ["Brain", "Scenario", "Booked", "First words", "Reply", "Steps ok", "Turns"];
const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i]!)).join("  ");
console.log(`\n${line(head)}\n${widths.map((w) => "─".repeat(w)).join("  ")}\n${rows.map(line).join("\n")}\n`);
console.log("Saved. See Connections → Voice brain in the dashboard.");
process.exit(0);
