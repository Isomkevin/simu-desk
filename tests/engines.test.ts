// Every streaming brain must hold a whole booking call the same way: greet, hear the caller, run a booking
// tool, say goodbye and hang up. These fakes speak each provider's real wire protocol.
import { afterAll, beforeAll, expect, test } from "bun:test";

const b64pcm = (samples: number, level = 1500) => Buffer.from(new Int16Array(samples).fill(level).buffer).toString("base64");
const dates = () => [new Date(Date.now() + 4 * 86400e3).toISOString().slice(0, 10), new Date(Date.now() + 6 * 86400e3).toISOString().slice(0, 10)];

// ── Fake OpenAI Realtime (GA event names) ──
const oaLog: any[] = [];
let oaAuth = "";
const fakeOpenAI = Bun.serve({
  port: 0,
  fetch(req, srv) {
    oaAuth = req.headers.get("authorization") ?? "";
    if (oaAuth !== "Bearer sk-good") return new Response("unauthorized", { status: 401 });
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    open(ws) {
      ws.send(JSON.stringify({ type: "session.created", session: {} }));
    },
    message(ws, m) {
      const msg = JSON.parse(String(m));
      oaLog.push(msg);
      const say = (text: string, ms: number) => {
        ws.send(JSON.stringify({ type: "response.output_audio.delta", delta: b64pcm(24 * ms) }));
        ws.send(JSON.stringify({ type: "response.output_audio_transcript.delta", delta: text }));
        ws.send(JSON.stringify({ type: "response.done", response: { output: [{ type: "message" }] } }));
      };
      if (msg.type === "session.update") ws.send(JSON.stringify({ type: "session.updated", session: msg.session }));
      else if (msg.type === "response.create" && oaLog.filter((x) => x.type === "response.create").length === 1) say("Habari! Karibu.", 300);
      else if (msg.type === "input_audio_buffer.append" && oaLog.filter((x) => x.type === "input_audio_buffer.append").length === 3) {
        const [d1, d2] = dates();
        ws.send(JSON.stringify({ type: "input_audio_buffer.speech_started" }));
        ws.send(JSON.stringify({ type: "conversation.item.input_audio_transcription.completed", transcript: "Do you have a room?" }));
        ws.send(JSON.stringify({ type: "response.function_call_arguments.done", call_id: "call_1", name: "check_availability", arguments: JSON.stringify({ check_in: d1, check_out: d2, guests: 2 }) }));
        ws.send(JSON.stringify({ type: "response.done", response: { output: [{ type: "function_call", call_id: "call_1", name: "check_availability", arguments: JSON.stringify({ check_in: d1, check_out: d2, guests: 2 }) }] } }));
      } else if (msg.type === "conversation.item.create" && msg.item?.type === "function_call_output") {
        const out = JSON.parse(msg.item.output);
        if (msg.item.call_id === "call_1" && out.available) {
          ws.send(JSON.stringify({ type: "response.function_call_arguments.done", call_id: "call_2", name: "end_call", arguments: "{}" }));
          ws.send(JSON.stringify({ type: "response.done", response: { output: [{ type: "function_call", call_id: "call_2", name: "end_call", arguments: "{}" }] } }));
        } else if (msg.item.call_id === "call_2") {
          setTimeout(() => say("Asante, kwaheri!", 200), 5);
        }
      }
    },
  },
});

// ── Fake ElevenLabs Agents ──
const elLog: any[] = [];
let elSignedAsked = 0;
let elevenPort = 0;
const fakeEleven = Bun.serve({
  port: 0,
  fetch(req, srv): Response | undefined {
    const url = new URL(req.url);
    if (url.pathname === "/v1/convai/conversation/get-signed-url") {
      elSignedAsked++;
      if (req.headers.get("xi-api-key") !== "el-good") return new Response("no", { status: 401 });
      return Response.json({ signed_url: `ws://localhost:${elevenPort}/v1/convai/conversation?agent_id=${url.searchParams.get("agent_id")}&token=t` });
    }
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      elLog.push(msg);
      if (msg.type === "conversation_initiation_client_data") {
        (ws as any).chunks = 0;
        ws.send(JSON.stringify({ type: "conversation_initiation_metadata", conversation_initiation_metadata_event: { conversation_id: "c1", agent_output_audio_format: "pcm_16000", user_input_audio_format: "pcm_16000" } }));
        ws.send(JSON.stringify({ type: "audio", audio_event: { audio_base_64: b64pcm(16 * 300), event_id: 1 } }));
        ws.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: "Habari! Karibu." } }));
        ws.send(JSON.stringify({ type: "ping", ping_event: { event_id: 7 } }));
      } else if (msg.user_audio_chunk && ++(ws as any).chunks === 2) {
        const [d1, d2] = dates();
        ws.send(JSON.stringify({ type: "user_transcript", user_transcription_event: { user_transcript: "Mna chumba?" } }));
        ws.send(JSON.stringify({ type: "client_tool_call", client_tool_call: { tool_name: "check_availability", tool_call_id: "e1", parameters: { check_in: d1, check_out: d2, guests: 2 } } }));
      } else if (msg.type === "client_tool_result" && msg.tool_call_id === "e1") {
        ws.send(JSON.stringify({ type: "client_tool_call", client_tool_call: { tool_name: "end_call", tool_call_id: "e2", parameters: {} } }));
      } else if (msg.type === "client_tool_result" && msg.tool_call_id === "e2") {
        ws.send(JSON.stringify({ type: "audio", audio_event: { audio_base_64: b64pcm(16 * 200), event_id: 2 } }));
        ws.send(JSON.stringify({ type: "agent_response", agent_response_event: { agent_response: "Asante, kwaheri!" } }));
      }
    },
  },
});

elevenPort = fakeEleven.port!;
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties } = await import("../src/repo");
const { LiveSession } = await import("../src/voice/live");
type Brain = import("../src/voice/brains").Brain;

beforeAll(() => {
  process.env.OPENAI_REALTIME_URL = `ws://localhost:${fakeOpenAI.port}/v1/realtime`;
  process.env.ELEVENLABS_API_BASE = `http://localhost:${fakeEleven.port}`;
  process.env.VOICE_CONNECT_TIMEOUT_MS = "3000";
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterAll(() => {
  for (const k of ["OPENAI_REALTIME_URL", "ELEVENLABS_API_BASE", "VOICE_CONNECT_TIMEOUT_MS"]) delete process.env[k];
  fakeOpenAI.stop(true);
  fakeEleven.stop(true);
});

const brain = (kind: Brain["kind"], apiKey: string, settings: Record<string, string> = {}): Brain => ({ id: `t:${kind}`, kind, label: kind, settings, apiKey, source: "lodge" });

async function runCall(sessionId: string, brains: Brain[]) {
  const property = properties.all()[0]!;
  let audioMs = 0;
  let hungUp = false;
  const events: string[] = [];
  const live = new LiveSession({
    property,
    sessionId,
    callerPhone: "+254712345678",
    provider: "test",
    mode: "realtime-test",
    brains,
    sink: { play: (pcm, rate) => (audioMs += (pcm.length / rate) * 1000), clear() {}, hangup: () => (hungUp = true) },
    onEvent: (e) => events.push(`${e.type}:${e.text}`),
  });
  live.start();
  const caller = setInterval(() => live.pushAudio(new Int16Array(1600).fill(900), 16000), 50);
  for (let i = 0; i < 100 && !hungUp; i++) await Bun.sleep(30);
  clearInterval(caller);
  live.close();
  await Bun.sleep(20);
  const row = dbm.db.query<any, [string]>("SELECT * FROM calls WHERE session_id = ?").get(sessionId);
  return { audioMs, hungUp, events, row, transcript: JSON.parse(row.transcript) as { role: string; text: string }[] };
}

test("OpenAI Realtime: session.update with tools, greeting, tool round-trip, goodbye and hang-up", async () => {
  const r = await runCall("eng-openai", [brain("openai", "sk-good")]);
  expect(oaAuth).toBe("Bearer sk-good");
  const su = oaLog.find((m) => m.type === "session.update");
  expect(su.session.type).toBe("realtime");
  expect(su.session.audio.input.format).toEqual({ type: "audio/pcm", rate: 24000 });
  expect(su.session.tools.map((t: any) => t.name)).toContain("hold_booking");
  expect(su.session.tools[0].parameters.type).toBe("object");
  const out = oaLog.find((m) => m.type === "conversation.item.create" && m.item?.call_id === "call_1");
  expect(JSON.parse(out.item.output).available).toBe(true);
  expect(r.hungUp).toBe(true);
  expect(r.audioMs).toBeGreaterThan(400);
  expect(r.transcript.some((l) => l.role === "guest" && l.text.includes("room"))).toBe(true);
  expect(r.transcript.some((l) => l.role === "agent" && l.text.includes("kwaheri"))).toBe(true);
  expect(r.row.engine).toContain("OpenAI");
  expect(r.row.tool_calls).toBe(2);
  expect(r.row.tool_errors).toBe(0);
  expect(r.row.first_audio_ms).toBeGreaterThanOrEqual(0);
  const usage = dbm.db.query<any, []>("SELECT * FROM usage_events WHERE session_id = 'eng-openai' AND category = 'ai_voice'").get();
  expect(usage.item).toBe("openai");
  expect(usage.cost_kes).toBeGreaterThan(0);
}, 10000);

test("ElevenLabs Agents: signed URL, prompt override, client tools, ping/pong, hang-up", async () => {
  const r = await runCall("eng-eleven", [brain("elevenlabs", "el-good", { agentId: "agent_x", language: "sw" })]);
  expect(elSignedAsked).toBeGreaterThan(0);
  const init = elLog.find((m) => m.type === "conversation_initiation_client_data");
  expect(init.conversation_config_override.agent.prompt.prompt).toContain("Kijani");
  expect(init.conversation_config_override.agent.language).toBe("sw");
  expect(elLog.some((m) => m.type === "pong" && m.event_id === 7)).toBe(true);
  const res = elLog.find((m) => m.type === "client_tool_result" && m.tool_call_id === "e1");
  expect(JSON.parse(res.result).available).toBe(true);
  expect(res.is_error).toBe(false);
  expect(r.hungUp).toBe(true);
  expect(r.audioMs).toBeGreaterThan(400);
  expect(r.transcript.some((l) => l.role === "guest" && l.text.includes("chumba"))).toBe(true);
  expect(r.row.engine).toContain("ElevenLabs");
}, 10000);

test("failover: a brain with a bad key never answers, the next one takes the call", async () => {
  const r = await runCall("eng-failover", [brain("openai", "sk-bad"), brain("elevenlabs", "el-good", { agentId: "agent_x" })]);
  expect(r.hungUp).toBe(true);
  expect(r.row.engine).toContain("ElevenLabs");
  expect(r.events.filter((e) => e.startsWith("brain:")).length).toBe(2);
}, 15000);
