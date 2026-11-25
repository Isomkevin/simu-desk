// Built-in SIP phone end-to-end against a fake Africa's Talking SIP server and a fake Gemini Live:
// digest REGISTER (+ NAT re-register), AT callback <Dial>s the SIP phone, INVITE/200/ACK with SDP,
// RTP both ways, tool call into the booking engine, agent hangs up with BYE.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { buildSip, header, headersAll, parseSip, type SipMessage } from "../src/voice/sip/message";
import { verifyDigest } from "../src/voice/sip/digest";
import { mulawEncode } from "../src/lib/audio";

const PASSWORD = "s3cret-sip";
const sipLog: SipMessage[] = [];
let uaContact: { ip: string; port: number } | null = null;

// ── Fake AT registrar / proxy ──
const registrar = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(sock, buf, port, addr) {
      const raw = buf.toString();
      if (!raw.trim()) return;
      const m = parseSip(raw)!;
      sipLog.push(m);
      const reply = (status: string, extra: [string, string][] = []) => {
        const via = headersAll(m, "via").map((v, i) => (i === 0 ? `${v.replace(/;rport(?!=)/, `;rport=${port}`)};received=${addr}` : v));
        const hs: [string, string][] = [...via.map((v): [string, string] => ["Via", v]), ["From", header(m, "from")], ["To", `${header(m, "to")};tag=srv1`], ["Call-ID", header(m, "call-id")], ["CSeq", header(m, "cseq")], ...extra];
        sock.send(buildSip(`SIP/2.0 ${status}`, hs), port, addr);
      };
      if (m.isRequest && m.method === "REGISTER") {
        const auth = header(m, "authorization");
        if (!auth) return reply("401 Unauthorized", [["WWW-Authenticate", 'Digest realm="ke.sip.africastalking.com", nonce="abc123", qop="auth", algorithm=MD5']]);
        if (!verifyDigest(auth, PASSWORD, "REGISTER")) return reply("403 Forbidden");
        const c = /<sip:[^@]+@([\d.]+):(\d+)/.exec(header(m, "contact"))!;
        uaContact = { ip: c[1]!, port: Number(c[2]) };
        return reply("200 OK", [["Contact", `${header(m, "contact")};expires=300`]]);
      }
      if (m.isRequest && m.method === "BYE") return reply("200 OK");
    },
  },
});

// ── Fake Gemini Live ──
const gemini: any[] = [];
let geminiAudioIn = 0;
const fakeGemini = Bun.serve({
  port: 0,
  fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("no", { status: 400 })),
  websocket: {
    message(ws, m) {
      const msg = JSON.parse(String(m));
      gemini.push(msg);
      const audio = (ms: number) => ({ inlineData: { mimeType: "audio/pcm;rate=24000", data: Buffer.alloc(48 * ms, 0x22).toString("base64") } });
      if (msg.setup) ws.send(JSON.stringify({ setupComplete: {} }));
      else if (msg.clientContent) {
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [audio(400)] }, outputTranscription: { text: "Habari! Karibu Kijani." } } }));
        ws.send(JSON.stringify({ serverContent: { turnComplete: true } }));
      } else if (msg.realtimeInput) {
        geminiAudioIn++;
        if (geminiAudioIn === 5) {
          const d1 = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10);
          const d2 = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
          ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: "Mna chumba kesho kutwa?" } } }));
          ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: "t1", name: "check_availability", args: { check_in: d1, check_out: d2, guests: 2 } }] } }));
        }
      } else if (msg.toolResponse) {
        const name = msg.toolResponse.functionResponses[0].name;
        if (name === "check_availability") ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: "t2", name: "end_call", args: {} }] } }));
        else ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [audio(200)] }, outputTranscription: { text: "Asante, kwaheri!" }, turnComplete: true } }));
      }
    },
  },
});

// ── Fake AT media (RTP) ──
let rtpFromUa = 0;
let voicedFromUa = 0;
const media = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(_s, buf) {
      rtpFromUa++;
      if (buf[1]! & 0x7f) return;
      const payload = buf.subarray(12);
      if (payload.some((b) => b !== 0xff && b !== 0x7f)) voicedFromUa++;
    },
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { resetDatabase } = dbm;
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { startSipPhone, stopSipPhone, sipStatus } = await import("../src/voice/sip/ua");

beforeAll(async () => {
  process.env.GEMINI_LIVE_URL = `ws://localhost:${fakeGemini.port}/`;
  config.ai.geminiApiKey = "test-key";
  Object.assign(config.sip, { username: "agent1.lesom_AT", password: PASSWORD, domain: "ke.sip.africastalking.com", proxy: "127.0.0.1", port: registrar.port, localPort: 0, publicIp: "", stun: "", expires: 300 });
  resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  await startSipPhone();
});
afterAll(() => {
  stopSipPhone();
  config.ai.geminiApiKey = "";
  delete process.env.GEMINI_LIVE_URL;
  registrar.close();
  media.close();
  fakeGemini.stop(true);
});

test("registers with digest auth", async () => {
  for (let i = 0; i < 20 && !sipStatus()?.registered; i++) await Bun.sleep(50);
  expect(sipStatus()?.registered).toBe(true);
  const regs = sipLog.filter((m) => m.method === "REGISTER");
  expect(regs.length).toBeGreaterThanOrEqual(2);
  expect(header(regs[1]!, "authorization")).toContain('username="agent1.lesom_AT"');
  expect(uaContact).not.toBeNull();
});

test("AT callback dials the SIP phone; INVITE answered; RTP ⇄ Gemini; agent hangs up", async () => {
  const res = await app.request("/voice/africastalking", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ sessionId: "ATVId_sip_1", isActive: "1", callerNumber: "+254712345678", destinationNumber: "+254711082000", direction: "Inbound" }),
  });
  const xml = await res.text();
  expect(xml).toContain('<Dial phoneNumbers="agent1.lesom_AT@ke.sip.africastalking.com"');

  // AT now INVITEs the registered SIP phone.
  const callId = "at-call-1@127.0.0.1";
  const sdp = ["v=0", "o=AT 1 1 IN IP4 127.0.0.1", "s=AT", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${media.port} RTP/AVP 0 8 101`, "a=rtpmap:0 PCMU/8000", "a=rtpmap:8 PCMA/8000", "a=rtpmap:101 telephone-event/8000", "a=sendrecv", ""].join("\r\n");
  const invite = buildSip(
    `INVITE sip:agent1.lesom_AT@${uaContact!.ip}:${uaContact!.port} SIP/2.0`,
    [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKinv1`],
      ["Record-Route", `<sip:127.0.0.1:${registrar.port};lr>`],
      ["From", `<sip:+254712345678@ke.sip.africastalking.com>;tag=atf1`],
      ["To", `<sip:agent1.lesom_AT@ke.sip.africastalking.com>`],
      ["Call-ID", callId],
      ["CSeq", "1 INVITE"],
      ["Contact", `<sip:at@127.0.0.1:${registrar.port}>`],
      ["Content-Type", "application/sdp"],
    ],
    sdp,
  );
  registrar.send(invite, uaContact!.port, uaContact!.ip);
  for (let i = 0; i < 40 && !sipLog.some((m) => !m.isRequest && m.status === 200 && m.method === "INVITE"); i++) await Bun.sleep(25);
  const ok = sipLog.find((m) => !m.isRequest && m.status === 200 && m.method === "INVITE")!;
  expect(ok).toBeDefined();
  expect(header(ok, "to")).toContain("tag=");
  expect(ok.body).toContain("m=audio");
  expect(ok.body).toContain("PCMU/8000");
  expect(headersAll(ok, "record-route").length).toBe(1);
  registrar.send(
    buildSip(`ACK sip:agent1.lesom_AT@${uaContact!.ip}:${uaContact!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKack1`],
      ["From", `<sip:+254712345678@ke.sip.africastalking.com>;tag=atf1`],
      ["To", header(ok, "to")],
      ["Call-ID", callId],
      ["CSeq", "1 ACK"],
    ]),
    uaContact!.port,
    uaContact!.ip,
  );

  // Caller audio: 20 ms PCMU frames to the UA's media port from the SDP answer.
  const port = Number(/m=audio (\d+)/.exec(ok.body)![1]);
  let seq = 1;
  const frame = mulawEncode(new Int16Array(160).fill(1200));
  const sender = setInterval(() => {
    const pkt = new Uint8Array(172);
    const v = new DataView(pkt.buffer);
    pkt[0] = 0x80;
    pkt[1] = 0;
    v.setUint16(2, seq++);
    v.setUint32(4, seq * 160);
    v.setUint32(8, 0x1234);
    pkt.set(frame, 12);
    media.send(pkt, port, "127.0.0.1");
  }, 20);

  // Wait for the agent to say goodbye and hang up (BYE to the proxy).
  for (let i = 0; i < 160 && !sipLog.some((m) => m.isRequest && m.method === "BYE"); i++) await Bun.sleep(50);
  clearInterval(sender);

  expect(gemini.find((m) => m.setup)).toBeDefined();
  expect(geminiAudioIn).toBeGreaterThanOrEqual(5);
  expect(rtpFromUa).toBeGreaterThan(20);
  expect(voicedFromUa).toBeGreaterThan(10); // greeting audio actually reached the caller
  const tool = gemini.find((m) => m.toolResponse?.functionResponses?.[0]?.name === "check_availability");
  expect(tool.toolResponse.functionResponses[0].response.available).toBe(true);
  const bye = sipLog.find((m) => m.isRequest && m.method === "BYE")!;
  expect(bye).toBeDefined();
  expect(bye.uri).toBe(`sip:at@127.0.0.1:${registrar.port}`);
  expect(header(bye, "route")).toContain(`127.0.0.1:${registrar.port}`);
  expect(header(bye, "to")).toContain("tag=atf1");

  await Bun.sleep(100);
  const call = dbm.db.query<any, []>("SELECT * FROM calls WHERE session_id = 'ATVId_sip_1'").get();
  expect(call.mode).toBe("realtime-sip");
  expect(call.caller).toBe("+254712345678");
  expect(call.status).toBe("completed");
  const roles = JSON.parse(call.transcript).map((l: any) => l.role);
  expect(roles).toContain("agent");
  expect(roles).toContain("guest");
}, 15000);
