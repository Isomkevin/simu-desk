// Gemini Live context compression: sent by default, never allowed to cost a call, and can be switched off.
import { afterAll, afterEach, expect, test } from "bun:test";
import { GeminiLiveEngine } from "../src/voice/engines/gemini";
import type { EngineSetup } from "../src/voice/engines/types";

let refuseCompression = false;
let vagueRefusal = false;
const setups: any[] = [];
const fake = Bun.serve({
  port: 0,
  fetch(req, srv) {
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      if (!msg.setup) return;
      setups.push(msg.setup);
      if (refuseCompression && msg.setup.contextWindowCompression) return ws.close(1007, "Invalid JSON payload received. Unknown name");
      if (vagueRefusal && msg.setup.contextWindowCompression) return ws.close(1011, "Internal error");
      ws.send(JSON.stringify({ setupComplete: {} }));
    },
  },
});
process.env.GEMINI_LIVE_URL = `ws://localhost:${fake.port}/`;
afterEach(() => {
  setups.length = 0;
  refuseCompression = false;
  vagueRefusal = false;
  delete process.env.GEMINI_LIVE_COMPRESSION;
});
afterAll(() => {
  delete process.env.GEMINI_LIVE_URL;
  fake.stop(true);
});

const setup: EngineSetup = { prompt: "You are a receptionist.", firstMessage: "Hello", greetingInstruction: "[Greet]", tools: [] };

function connect(): Promise<{ ready: boolean; closed: string }> {
  const engine = new GeminiLiveEngine({ apiKey: "test-key", model: "gemini-3.8-live" });
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve({ ready: false, closed: "timeout" }), 4000);
    engine.start(setup, {
      onReady: () => (clearTimeout(t), engine.close(), resolve({ ready: true, closed: "" })),
      onAudio() {},
      onInterrupted() {},
      onTranscript() {},
      onTurnEnd() {},
      onToolCalls() {},
      onClosed: (reason) => (clearTimeout(t), resolve({ ready: false, closed: reason })),
    });
  });
}

test("asks for sliding-window compression by default", async () => {
  const r = await connect();
  expect(r.ready).toBe(true);
  expect(setups).toHaveLength(1);
  expect(setups[0].contextWindowCompression).toEqual({ slidingWindow: {} });
  // Everything else in the setup is unchanged.
  expect(setups[0].inputAudioTranscription).toEqual({});
  expect(setups[0].generationConfig.responseModalities).toEqual(["AUDIO"]);
});

test("a server that refuses compression still answers the call, on the same model", async () => {
  refuseCompression = true;
  const r = await connect();
  expect(r.ready).toBe(true);
  expect(setups).toHaveLength(2);
  expect(setups[0].contextWindowCompression).toBeDefined();
  expect(setups[1].contextWindowCompression).toBeUndefined();
  expect(setups[1].model).toBe(setups[0].model);
});

test("an unexplained refusal tries the other models first (keeping compression), then all of them without it", async () => {
  vagueRefusal = true;
  const r = await connect();
  expect(r.ready).toBe(true);
  const last = setups[setups.length - 1];
  expect(last.contextWindowCompression).toBeUndefined();
  // Every attempt before the last asked for compression, so a model that only refused for another reason keeps it.
  expect(setups.slice(0, -1).every((s) => s.contextWindowCompression)).toBe(true);
  expect(setups.length).toBeGreaterThanOrEqual(2);
});

test("GEMINI_LIVE_COMPRESSION=off leaves it out", async () => {
  process.env.GEMINI_LIVE_COMPRESSION = "off";
  const r = await connect();
  expect(r.ready).toBe(true);
  expect(setups[0].contextWindowCompression).toBeUndefined();
});
