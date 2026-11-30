// The self-hosted sidecar (deploy/voice-local/server.py) against Simu Desk's real adapter: a whole call with
// stub speech-to-text, language model and text-to-speech services. Skipped when Python or its two packages
// (websockets, httpx) aren't installed.
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";

let available = false;
try {
  const py = Bun.spawnSync(["python3", "-c", "import websockets, httpx"], { stderr: "ignore" });
  available = py.exitCode === 0;
} catch {
  available = false;
}

const llmCalls: any[] = [];
const stub = Bun.serve({
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/v1/audio/transcriptions") {
      const form = await req.formData();
      const f = form.get("file") as File;
      return Response.json({ text: f && f.size > 1000 ? "Do you have a room this weekend?" : "" });
    }
    if (url.pathname === "/v1/chat/completions") {
      const body = (await req.json()) as any;
      llmCalls.push(body);
      const last = body.messages.at(-1);
      const say = (content: string) => Response.json({ choices: [{ message: { role: "assistant", content } }] });
      const call = (name: string, args: unknown) => Response.json({ choices: [{ message: { role: "assistant", content: "", tool_calls: [{ id: `c_${name}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
      if (last.role === "user" && /room/.test(last.content)) {
        const d1 = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
        const d2 = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 10);
        return call("check_availability", { check_in: d1, check_out: d2, guests: 2 });
      }
      if (last.role === "tool" && last.tool_call_id === "c_check_availability") return call("end_call", {});
      if (last.role === "tool") return say("Asante, kwaheri!");
      return say("Habari! Karibu Kijani.");
    }
    if (url.pathname === "/v1/audio/speech") {
      const a = new Int16Array(24000 * 0.4);
      for (let i = 0; i < a.length; i++) a[i] = Math.round(3000 * Math.sin(i / 7));
      return new Response(a.buffer, { headers: { "Content-Type": "audio/pcm" } });
    }
    return new Response("not found", { status: 404 });
  },
});

let sidecar: ReturnType<typeof Bun.spawn> | null = null;
const port = 18765 + Math.floor(Math.random() * 500);
afterAll(() => {
  sidecar?.kill();
  stub.stop(true);
});

test.skipIf(!available)("self-hosted sidecar: greeting, caller speech, booking tool, goodbye", async () => {
  const base = `http://127.0.0.1:${stub.port}`;
  sidecar = Bun.spawn(["python3", "-I", join(import.meta.dir, "../deploy/voice-local/server.py")], {
    env: { ...process.env, PORT: String(port), LOCAL_VOICE_TOKEN: "tok", STT_URL: base, LLM_URL: base, TTS_URL: base, SILENCE_MS: "400", LOG_LEVEL: "WARNING" },
    stdout: "ignore",
    stderr: "inherit",
  });
  for (let i = 0; i < 50; i++) {
    const ok = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok).catch(() => false);
    if (ok) break;
    await Bun.sleep(100);
  }
  const dbm = await import("../src/db");
  const { seedDemo } = await import("../src/seed");
  const { properties } = await import("../src/repo");
  const { LiveSession } = await import("../src/voice/live");
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });

  let audioMs = 0;
  let hungUp = false;
  const live = new LiveSession({
    property: properties.all()[0]!,
    sessionId: "local-1",
    callerPhone: "+254712345678",
    provider: "test",
    mode: "realtime-test",
    brains: [{ id: "t:local", kind: "local", label: "Self-hosted", settings: { url: `ws://127.0.0.1:${port}` }, apiKey: "tok", source: "lodge" }],
    sink: { play: (pcm, rate) => (audioMs += (pcm.length / rate) * 1000), clear() {}, hangup: () => (hungUp = true) },
  });
  live.start();
  // Wait for the greeting, then speak for 600 ms and go quiet.
  for (let i = 0; i < 60 && audioMs < 300; i++) await Bun.sleep(50);
  expect(audioMs).toBeGreaterThan(300);
  const loud = new Int16Array(1600).map((_, i) => Math.round(6000 * Math.sin(i / 5)));
  for (let i = 0; i < 6; i++) live.pushAudio(loud, 16000), await Bun.sleep(100);
  const quiet = new Int16Array(1600);
  for (let i = 0; i < 80 && !hungUp; i++) live.pushAudio(quiet, 16000), await Bun.sleep(50);
  live.close();

  expect(hungUp).toBe(true);
  const first = llmCalls[0];
  expect(first.messages[0].content).toContain("Kijani");
  expect(first.tools.map((t: any) => t.function.name)).toContain("hold_booking");
  const row = dbm.db.query<any, []>("SELECT * FROM calls WHERE session_id = 'local-1'").get();
  const lines = JSON.parse(row.transcript);
  expect(lines.some((l: any) => l.role === "guest" && l.text.includes("room"))).toBe(true);
  expect(lines.some((l: any) => l.role === "system" && l.text.startsWith("check_availability") && l.text.includes('"available":true'))).toBe(true);
  expect(row.engine).toContain("Self-hosted");
  expect(row.tool_calls).toBe(2);
}, 20000);
