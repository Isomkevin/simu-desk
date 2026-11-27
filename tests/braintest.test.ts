// The brain-comparison harness: a scripted caller books through a (fake) OpenAI Realtime brain in text mode,
// and the run is scored and stored.
import { afterAll, beforeAll, expect, test } from "bun:test";

let pendingRoom = 0;
const fake = Bun.serve({
  port: 0,
  fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })),
  websocket: {
    open(ws) {
      ws.send(JSON.stringify({ type: "session.created" }));
    },
    message(ws, m) {
      const msg = JSON.parse(String(m));
      const say = (text: string) => {
        ws.send(JSON.stringify({ type: "response.output_audio.delta", delta: Buffer.alloc(4800).toString("base64") }));
        ws.send(JSON.stringify({ type: "response.output_audio_transcript.delta", delta: text }));
        ws.send(JSON.stringify({ type: "response.done", response: { output: [] } }));
      };
      const call = (id: string, name: string, args: unknown) =>
        ws.send(JSON.stringify({ type: "response.done", response: { output: [{ type: "function_call", call_id: id, name, arguments: JSON.stringify(args) }] } }));
      if (msg.type === "session.update") return ws.send(JSON.stringify({ type: "session.updated" }));
      if (msg.type === "conversation.item.create" && msg.item.type === "message") {
        const text: string = msg.item.content[0].text;
        if (text.includes("Connection") || text.includes("Greet") || !text.includes("guest says")) return; // greeting handled on response.create
        const d1 = new Date(Date.now() + 14 * 86400e3).toISOString().slice(0, 10);
        const d2 = new Date(Date.now() + 16 * 86400e3).toISOString().slice(0, 10);
        if (/book a room/.test(text)) (ws as any).next = () => call("a", "check_availability", { check_in: d1, check_out: d2, guests: 2 });
        else if (/hold it/.test(text)) (ws as any).next = () => call("h", "hold_booking", { room_type_id: pendingRoom, check_in: d1, check_out: d2, guests: 2, guest_name: "Grace Wanjiru" });
        else if (/confirm/.test(text)) (ws as any).next = () => call("c", "confirm_booking", {});
        else (ws as any).next = () => say("Karibu tena.");
        return;
      }
      if (msg.type === "response.create") {
        const next = (ws as any).next;
        (ws as any).next = null;
        return next ? next() : say("Habari! Karibu. How can I help?");
      }
      if (msg.type === "conversation.item.create" && msg.item.type === "function_call_output") {
        const out = JSON.parse(msg.item.output);
        if (msg.item.call_id === "a") {
          pendingRoom = out.rooms[0].room_type_id;
          (ws as any).next = () => say("We have the Lake View Cottage. Shall I hold it?");
        } else if (msg.item.call_id === "h") (ws as any).next = () => say("Held. Shall I confirm?");
        else (ws as any).next = () => say("Confirmed. Asante!");
      }
    },
  },
});

const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties } = await import("../src/repo");
const bt = await import("../src/voice/braintest");

beforeAll(() => {
  process.env.OPENAI_REALTIME_URL = `ws://localhost:${fake.port}/`;
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterAll(() => {
  delete process.env.OPENAI_REALTIME_URL;
  fake.stop(true);
});

test("scripted caller books, the run is scored and saved", async () => {
  const p = properties.all()[0]!;
  const sc = bt.scenarios(p).find((s) => s.key === "book-en")!;
  const r = await bt.runScenario(p, { id: "t", kind: "openai", label: "OpenAI Realtime", settings: {}, apiKey: "k", source: "lodge" }, sc, { replyTimeoutMs: 3000 });
  expect(r.error).toBe("");
  expect(r.mode).toBe("text");
  expect(r.turns).toBe(3);
  expect(r.toolCalls).toBe(3);
  expect(r.toolErrors).toBe(0);
  expect(r.booked).toBe(true);
  expect(r.avgReplyMs).not.toBeNull();
  bt.saveRun(p.id, r);
  const scores = bt.brainScores(p.id);
  expect(scores[0]!.brain).toBe("OpenAI Realtime (text)");
  expect(scores[0]!.bookedPct).toBe(100);
  expect(scores[0]!.stepSuccessPct).toBe(100);
}, 20000);
