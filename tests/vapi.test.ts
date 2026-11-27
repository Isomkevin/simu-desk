// Vapi hand-off end-to-end: AT INVITEs the SIP phone, Simu Desk calls the lodge's Vapi SIP number and relays
// RTP both ways; Vapi's webhooks get the prompt, run booking tools, and deliver the transcript. When Vapi is
// busy, the next brain (a fake Gemini) answers instead.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { buildSip, header, headersAll, parseSip, type SipMessage } from "../src/voice/sip/message";
import { mulawEncode } from "../src/lib/audio";

const sipLog: SipMessage[] = [];
let uaContact: { ip: string; port: number } | null = null;

// ── Fake AT registrar / proxy (no auth needed for this test) ──
const registrar = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(sock, buf, port, addr) {
      const raw = buf.toString();
      if (!raw.trim()) return;
      const m = parseSip(raw)!;
      sipLog.push(m);
      const reply = (status: string, extra: [string, string][] = []) => {
        const hs: [string, string][] = [...headersAll(m, "via").map((v): [string, string] => ["Via", v]), ["From", header(m, "from")], ["To", `${header(m, "to")};tag=srv1`], ["Call-ID", header(m, "call-id")], ["CSeq", header(m, "cseq")], ...extra];
        sock.send(buildSip(`SIP/2.0 ${status}`, hs), port, addr);
      };
      if (m.isRequest && m.method === "REGISTER") {
        const c = /<sip:[^@]+@([\d.]+):(\d+)/.exec(header(m, "contact"))!;
        uaContact = { ip: c[1]!, port: Number(c[2]) };
        return reply("200 OK", [["Contact", `${header(m, "contact")};expires=300`]]);
      }
      if (m.isRequest && m.method === "BYE") return reply("200 OK");
    },
  },
});

// ── Fake Vapi SIP endpoint ──
let vapiMode: "answer" | "busy" = "answer";
const vapiLog: SipMessage[] = [];
let vapiInvite: SipMessage | null = null;
let vapiUaAddr: { ip: string; port: number } | null = null;
let voicedAtVapi = 0;
const vapiMedia = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(_s, buf) {
      if (buf[1]! & 0x7f) return;
      if (buf.subarray(12).some((b) => b !== 0xff && b !== 0x7f)) voicedAtVapi++;
    },
  },
});
const vapiSip = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(sock, buf, port, addr) {
      const raw = buf.toString();
      if (!raw.trim()) return;
      const m = parseSip(raw)!;
      vapiLog.push(m);
      vapiUaAddr = { ip: addr, port };
      const reply = (status: string, extra: [string, string][] = [], body = "") => {
        const hs: [string, string][] = [...headersAll(m, "via").map((v): [string, string] => ["Via", v]), ["From", header(m, "from")], ["To", `${header(m, "to")};tag=vapi1`], ["Call-ID", header(m, "call-id")], ["CSeq", header(m, "cseq")], ...extra];
        sock.send(buildSip(`SIP/2.0 ${status}`, hs, body), port, addr);
      };
      if (m.isRequest && m.method === "INVITE") {
        vapiInvite = m;
        reply("100 Trying");
        if (vapiMode === "busy") return reply("486 Busy Here");
        const sdp = ["v=0", "o=Vapi 1 1 IN IP4 127.0.0.1", "s=Vapi", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${vapiMedia.port} RTP/AVP 0 101`, "a=rtpmap:0 PCMU/8000", "a=rtpmap:101 telephone-event/8000", ""].join("\r\n");
        setTimeout(() => reply("200 OK", [["Contact", `<sip:vapi@127.0.0.1:${vapiSip.port}>`], ["Content-Type", "application/sdp"]], sdp), 50);
      }
      if (m.isRequest && m.method === "BYE") reply("200 OK");
    },
  },
});

// ── Fake Gemini (backup brain) ──
let geminiSetups = 0;
const fakeGemini = Bun.serve({
  port: 0,
  fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })),
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      if (msg.setup) {
        geminiSetups++;
        ws.send(JSON.stringify({ setupComplete: {} }));
      } else if (msg.clientContent) {
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(9600, 0x22).toString("base64") } }] }, outputTranscription: { text: "Habari!" }, turnComplete: true } }));
      }
    },
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties } = await import("../src/repo");
const { voiceConnections } = await import("../src/voice/brains");
const { startSipPhone, stopSipPhone, sipStatus } = await import("../src/voice/sip/ua");
const vapi = await import("../src/voice/handoff/vapi");

const HOOK_KEY = "hookkey123";
let slug = "";

beforeAll(async () => {
  process.env.GEMINI_LIVE_URL = `ws://localhost:${fakeGemini.port}/`;
  process.env.VAPI_SIP_PROXY = `127.0.0.1:${vapiSip.port}`;
  process.env.VAPI_REPORT_WAIT_MS = "200";
  Object.assign(config.sip, { username: "agent1.lesom_AT", password: "x", domain: "ke.sip.africastalking.com", proxy: "127.0.0.1", port: registrar.port, localPort: 0, publicIp: "127.0.0.1", stun: "", expires: 300 });
  dbm.resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  const p = properties.all()[0]!;
  slug = p.slug;
  await voiceConnections.add(p.id, "vapi", { sipUri: "sip:simudesk-test@sip.vapi.ai", hookKey: HOOK_KEY, phoneNumberId: "pn_1", model: "openai/gpt-4o" }, "vapi-private-key");
  await voiceConnections.add(p.id, "gemini", {}, "gemini-key");
  await startSipPhone();
  for (let i = 0; i < 40 && !sipStatus()?.registered; i++) await Bun.sleep(25);
});
afterAll(() => {
  stopSipPhone();
  for (const k of ["GEMINI_LIVE_URL", "VAPI_SIP_PROXY", "VAPI_REPORT_WAIT_MS"]) delete process.env[k];
  registrar.close();
  vapiSip.close();
  vapiMedia.close();
  fakeGemini.stop(true);
});

const atMedia = await Bun.udpSocket({ hostname: "127.0.0.1", socket: { data() {} } });
let voicedAtGuest = 0;
let guestPackets = 0;
const guestMedia = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(_s, buf) {
      guestPackets++;
      if ((buf[1]! & 0x7f) !== 8) return;
      if (buf.subarray(12).some((b) => b !== 0xd5 && b !== 0x55)) voicedAtGuest++; // A-law silence is 0xd5/0x55
    },
  },
});

function rtpSender(sock: typeof atMedia, port: number, level: number) {
  let seq = 1;
  const frame = mulawEncode(new Int16Array(160).fill(level));
  return setInterval(() => {
    const pkt = new Uint8Array(172);
    const v = new DataView(pkt.buffer);
    pkt[0] = 0x80;
    v.setUint16(2, seq++);
    v.setUint32(4, seq * 160);
    v.setUint32(8, 0x4321);
    pkt.set(frame, 12);
    sock.send(pkt, port, "127.0.0.1");
  }, 20);
}

async function atCalls(sessionId: string, callId: string, mediaPort: number) {
  await app.request("/voice/africastalking", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ sessionId, isActive: "1", callerNumber: "+254712345678", destinationNumber: "+254711082000", direction: "Inbound" }),
  });
  const sdp = ["v=0", "o=AT 1 1 IN IP4 127.0.0.1", "s=AT", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${mediaPort} RTP/AVP 8 0 101`, "a=rtpmap:8 PCMA/8000", "a=rtpmap:0 PCMU/8000", "a=rtpmap:101 telephone-event/8000", ""].join("\r\n");
  registrar.send(
    buildSip(
      `INVITE sip:agent1.lesom_AT@${uaContact!.ip}:${uaContact!.port} SIP/2.0`,
      [
        ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bK${callId}`],
        ["From", `<sip:+254712345678@ke.sip.africastalking.com>;tag=atf1`],
        ["To", `<sip:agent1.lesom_AT@ke.sip.africastalking.com>`],
        ["Call-ID", callId],
        ["CSeq", "1 INVITE"],
        ["Contact", `<sip:at@127.0.0.1:${registrar.port}>`],
        ["Content-Type", "application/sdp"],
      ],
      sdp,
    ),
    uaContact!.port,
    uaContact!.ip,
  );
  for (let i = 0; i < 80 && !sipLog.some((m) => !m.isRequest && m.status === 200 && header(m, "call-id") === callId); i++) await Bun.sleep(25);
  const ok = sipLog.find((m) => !m.isRequest && m.status === 200 && header(m, "call-id") === callId)!;
  registrar.send(
    buildSip(`ACK sip:agent1.lesom_AT@${uaContact!.ip}:${uaContact!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKack${callId}`],
      ["From", `<sip:+254712345678@ke.sip.africastalking.com>;tag=atf1`],
      ["To", header(ok, "to")],
      ["Call-ID", callId],
      ["CSeq", "1 ACK"],
    ]),
    uaContact!.port,
    uaContact!.ip,
  );
  return Number(/m=audio (\d+)/.exec(ok.body)![1]);
}

const hook = (body: unknown, key = HOOK_KEY) =>
  app.request(`/hooks/vapi?p=${slug}&key=${key}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("webhooks refuse a wrong key", async () => {
  expect((await hook({ message: { type: "status-update" } }, "nope")).status).toBe(403);
});

test("AT call is handed to Vapi over SIP; audio relayed both ways; webhooks book and report", async () => {
  const uaMediaPort = await atCalls("ATVId_vapi_1", "at-vapi-1@127.0.0.1", guestMedia.port);
  for (let i = 0; i < 80 && !vapiLog.some((m) => m.method === "ACK"); i++) await Bun.sleep(25);
  expect(vapiInvite).not.toBeNull();
  expect(vapiInvite!.uri).toBe("sip:simudesk-test@sip.vapi.ai");
  expect(header(vapiInvite!, "x-simu-session")).toBe("ATVId_vapi_1");
  expect(vapiInvite!.body).toContain("PCMU/8000");
  expect(vapiLog.some((m) => m.method === "ACK")).toBe(true);

  // Guest talks (A-law leg) → Vapi hears it (μ-law leg); Vapi talks → guest hears it.
  const vapiPort = Number(/m=audio (\d+)/.exec(vapiInvite!.body)![1]);
  const g = rtpSender(guestMedia, uaMediaPort, 2000);
  const v = rtpSender(vapiMedia, vapiPort, 1500);
  await Bun.sleep(600);
  clearInterval(g);
  clearInterval(v);
  expect(voicedAtVapi).toBeGreaterThan(5);
  expect(guestPackets).toBeGreaterThan(10);
  expect(voicedAtGuest).toBeGreaterThan(5);

  // Vapi asks for the assistant: today's prompt, greeting and our tools.
  const call = { id: "vapi-call-1", phoneCallProviderDetails: { sip: { headers: { "x-simu-session": "ATVId_vapi_1" } } } };
  const ar = (await (await hook({ message: { type: "assistant-request", call } })).json()) as any;
  expect(ar.assistant.firstMessage).toContain("Kijani");
  expect(ar.assistant.model.provider).toBe("openai");
  expect(ar.assistant.model.messages[0].content).toContain("+254712345678");
  expect(ar.assistant.model.tools.map((t: any) => t.function.name)).toContain("hold_booking");
  expect(ar.assistant.server.url).toContain(`key=${HOOK_KEY}`);

  // A tool call runs in the same booking engine.
  const d1 = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10);
  const d2 = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
  const tc = (await (await hook({ message: { type: "tool-calls", call, toolCallList: [{ id: "tc1", type: "function", function: { name: "check_availability", arguments: { check_in: d1, check_out: d2, guests: 2 } } }] } })).json()) as any;
  expect(tc.results[0].toolCallId).toBe("tc1");
  expect(JSON.parse(tc.results[0].result).available).toBe(true);

  // Vapi hangs up; the guest's leg is closed with a BYE.
  vapiSip.send(
    buildSip(`BYE sip:simudesk@${vapiUaAddr!.ip}:${vapiUaAddr!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${vapiSip.port};branch=z9hG4bKvbye`],
      ["From", `${header(vapiInvite!, "to")};tag=vapi1`],
      ["To", header(vapiInvite!, "from")],
      ["Call-ID", header(vapiInvite!, "call-id")],
      ["CSeq", "2 BYE"],
    ]),
    vapiUaAddr!.port,
    vapiUaAddr!.ip,
  );
  for (let i = 0; i < 40 && !sipLog.some((m) => m.isRequest && m.method === "BYE" && header(m, "call-id") === "at-vapi-1@127.0.0.1"); i++) await Bun.sleep(25);
  expect(sipLog.some((m) => m.isRequest && m.method === "BYE" && header(m, "call-id") === "at-vapi-1@127.0.0.1")).toBe(true);

  // End-of-call report fills the transcript.
  await hook({
    message: {
      type: "end-of-call-report",
      call,
      summary: "Guest asked about two nights; available.",
      artifact: { messages: [{ role: "bot", message: "Habari! Karibu Kijani." }, { role: "user", message: "Mna chumba kesho kutwa?" }] },
    },
  });
  const row = dbm.db.query<any, []>("SELECT * FROM calls WHERE session_id = 'ATVId_vapi_1'").get();
  expect(row.mode).toBe("handoff-vapi");
  expect(row.engine).toBe("vapi");
  expect(row.tool_calls).toBe(1);
  const lines = JSON.parse(row.transcript);
  expect(lines.some((l: any) => l.role === "guest" && l.text.includes("chumba"))).toBe(true);
  expect(lines.some((l: any) => l.role === "system" && l.text.startsWith("check_availability"))).toBe(true);
  await Bun.sleep(50);
  expect(dbm.db.query<any, []>("SELECT summary FROM calls WHERE session_id = 'ATVId_vapi_1'").get().summary).toBe("Guest asked about two nights; available.");
  expect(vapi._bridges.size).toBe(0);
}, 15000);

test("when Vapi is busy, the backup brain answers the call", async () => {
  vapiMode = "busy";
  const before = geminiSetups;
  const ackBefore = vapiLog.filter((m) => m.method === "ACK").length;
  await atCalls("ATVId_vapi_2", "at-vapi-2@127.0.0.1", atMedia.port);
  for (let i = 0; i < 80 && geminiSetups === before; i++) await Bun.sleep(25);
  expect(geminiSetups).toBe(before + 1);
  expect(vapiLog.filter((m) => m.method === "ACK").length).toBe(ackBefore + 1); // the 486 was ACKed
  const row = dbm.db.query<any, []>("SELECT * FROM calls WHERE session_id = 'ATVId_vapi_2'").get();
  expect(row.mode).toBe("realtime-sip");
}, 10000);

test("reportLines understands Vapi's plain transcript too", () => {
  expect(vapi.reportLines({ transcript: "AI: Hello\nUser: Hi there" })).toEqual([
    { role: "agent", text: "Hello" },
    { role: "guest", text: "Hi there" },
  ]);
});

test("one-click setup creates a SIP number pointing back here; check spots a bad key", async () => {
  const seen: any[] = [];
  const api = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      seen.push({ method: req.method, path: url.pathname, auth: req.headers.get("authorization"), body: req.method === "POST" ? await req.json() : null });
      if (req.headers.get("authorization") !== "Bearer good") return Response.json({ message: "Invalid Key" }, { status: 401 });
      if (req.method === "POST" && url.pathname === "/phone-number") return Response.json({ id: "pn_9", sipUri: seen.at(-1).body.sipUri, server: seen.at(-1).body.server });
      if (url.pathname === "/phone-number/pn_9") return Response.json({ id: "pn_9", sipUri: "sip:x@sip.vapi.ai", server: { url: `${config.publicBaseUrl}/hooks/vapi?p=a&key=b` } });
      return Response.json([]);
    },
  });
  process.env.VAPI_API_BASE = `http://localhost:${api.port}`;
  try {
    const p = properties.all()[0]!;
    const r = await vapi.provisionVapi("good", p);
    expect(r.phoneNumberId).toBe("pn_9");
    expect(r.sipUri).toMatch(/^sip:simudesk-[a-z0-9-]+@sip\.vapi\.ai$/);
    const post = seen.find((s) => s.method === "POST")!;
    expect(post.body.provider).toBe("vapi");
    expect(post.body.server.url).toBe(`${config.publicBaseUrl}/hooks/vapi?p=${p.slug}&key=${r.hookKey}`);
    const brain = { id: "x", kind: "vapi" as const, label: "Vapi", settings: { phoneNumberId: "pn_9" }, apiKey: "good", source: "lodge" as const };
    expect((await vapi.vapiCheck(brain)).ok).toBe(true);
    await expect(vapi.vapiCheck({ ...brain, apiKey: "bad" })).rejects.toThrow("rejected the API key");
  } finally {
    delete process.env.VAPI_API_BASE;
    api.stop(true);
  }
});

test("Tool API: OpenAPI description, key check, and a hold kept across calls with one call_id", async () => {
  const { toolApiKey } = await import("../src/voice/handoff/toolapi");
  const p = properties.all()[0]!;
  const spec = (await (await app.request(`/api/tools/${p.slug}/openapi.json`)).json()) as any;
  expect(Object.keys(spec.paths)).toContain(`/api/tools/${p.slug}/hold_booking`);
  const post = (tool: string, body: unknown, key = toolApiKey(p)) =>
    app.request(`/api/tools/${p.slug}/${tool}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  expect((await post("check_availability", { args: {} }, "wrong")).status).toBe(401);
  expect((await post("nope", { args: {} })).status).toBe(404);
  const d1 = new Date(Date.now() + 10 * 86400e3).toISOString().slice(0, 10);
  const d2 = new Date(Date.now() + 12 * 86400e3).toISOString().slice(0, 10);
  const avail = (await (await post("check_availability", { call_id: "r1", caller: "0712345678", args: { check_in: d1, check_out: d2, guests: 2 } })).json()) as any;
  expect(avail.available).toBe(true);
  const room = avail.rooms[0].room_type_id;
  const hold = (await (await post("hold_booking", { call_id: "r1", args: { room_type_id: room, check_in: d1, check_out: d2, guests: 2, guest_name: "Juma" } })).json()) as any;
  expect(hold.error).toBeUndefined();
  const confirm = (await (await post("confirm_booking", { call_id: "r1", args: {} })).json()) as any;
  expect(confirm.error).toBeUndefined();
  const row = dbm.db.query<any, []>(`SELECT * FROM calls WHERE session_id = 'api-${p.id}-r1'`).get();
  expect(row.caller).toBe("+254712345678");
  expect(row.booking_id).toBeTruthy();
});
