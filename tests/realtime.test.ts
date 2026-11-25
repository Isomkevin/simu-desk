// Realtime bridge: a fake phone provider stream ⇄ a fake Gemini Live server. Checks setup, audio both ways,
// tool calls hitting the booking engine, transcripts, and barge-in (clear).
import { afterAll, beforeAll, expect, test } from "bun:test";

const live: any[] = [];
const fakeGemini = Bun.serve({
  port: 0,
  fetch(req, srv) {
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      live.push(msg);
      if (msg.setup) ws.send(JSON.stringify({ setupComplete: {} }));
      if (msg.clientContent) {
        // Greet: 24 kHz PCM audio + transcription, then ask to check availability.
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(4800).toString("base64") } }] }, outputTranscription: { text: "Habari, karibu!" } } }));
        ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: "Mna chumba kesho?" }, turnComplete: true } }));
        const d = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
        const d2 = new Date(Date.now() + 4 * 86400e3).toISOString().slice(0, 10);
        ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: "c1", name: "check_availability", args: { check_in: d, check_out: d2, guests: 2 } }] } }));
      }
      if (msg.toolResponse) ws.send(JSON.stringify({ serverContent: { interrupted: true } }));
    },
  },
});

const dbm = await import("../src/db");
const { resetDatabase } = dbm;
const { seedDemo } = await import("../src/seed");
const { realtimeHandlers } = await import("../src/voice/realtime");
const { config } = await import("../src/config");
type RealtimeData = import("../src/voice/realtime").RealtimeData;

let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  process.env.GEMINI_LIVE_URL = `ws://localhost:${fakeGemini.port}/`;
  config.ai.geminiApiKey = "test-key";
  resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  server = Bun.serve<RealtimeData>({
    port: 0,
    fetch(req, srv) {
      const url = new URL(req.url);
      return srv.upgrade(req, { data: { provider: "sautikit", query: Object.fromEntries(url.searchParams) } }) ? undefined : new Response("x");
    },
    websocket: realtimeHandlers,
  });
});
afterAll(() => {
  config.ai.geminiApiKey = "";
  delete process.env.GEMINI_LIVE_URL;
  server.stop(true);
  fakeGemini.stop(true);
});

test("media stream ⇄ Gemini Live with tools", async () => {
  const out: any[] = [];
  const ws = new WebSocket(`ws://localhost:${server.port}/realtime/sautikit`);
  ws.onmessage = (e) => out.push(JSON.parse(String(e.data)));
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ event: "start", streamSid: "MZ1", start: { callSid: "rt-1", from: "+254712345678", to: "+254711082000", mediaFormat: { encoding: "audio/x-mulaw", sampleRate: 8000 } } }));
  for (let i = 0; i < 4; i++) // 4 × 20 ms frames → one batched 60 ms+ chunk to Gemini
    ws.send(JSON.stringify({ event: "media", streamSid: "MZ1", media: { payload: Buffer.alloc(160, 0xff).toString("base64") } }));
  await Bun.sleep(500);

  const setup = live.find((m) => m.setup)?.setup;
  expect(setup.model).toStartWith("models/");
  expect(setup.tools[0].functionDeclarations.map((f: any) => f.name)).toContain("confirm_booking");
  expect(live.some((m) => m.realtimeInput?.audio?.mimeType === "audio/pcm;rate=16000")).toBe(true);
  const tr = live.find((m) => m.toolResponse)?.toolResponse.functionResponses[0];
  expect(tr.name).toBe("check_availability");
  expect(tr.response.available).toBe(true);
  // Audio back to the caller as µ-law frames, then a clear on barge-in.
  const media = out.filter((m) => m.event === "media");
  expect(media.length).toBeGreaterThan(0);
  expect(Buffer.from(media[0].media.payload, "base64").length).toBe(160);
  expect(out.some((m) => m.event === "clear")).toBe(true);

  ws.send(JSON.stringify({ event: "stop" }));
  await Bun.sleep(200);
  const call = dbm.db.query<any, []>("SELECT * FROM calls WHERE session_id = 'rt-1'").get();
  expect(call.mode).toBe("realtime");
  expect(call.caller).toBe("+254712345678");
  const lines = JSON.parse(call.transcript).map((l: any) => l.role);
  expect(lines).toContain("guest");
  expect(lines).toContain("agent");
  expect(call.status).toBe("completed");
});
