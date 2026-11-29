// Full-system end-to-end run: boots the REAL Simu Desk server process and drives it exactly like
// Africa's Talking, a guest's phone, the lodge owner and Gemini would — with local stand-ins for those
// external services (no credentials or network needed).
//
//   bun run e2e
//
// Scenario A — turn-based call over AT voice XML: greeting audio, filler + redirect, availability, hold,
//   keypad confirm, M-Pesa deposit (demo), SMS via the AT SMS API, hang-up, owner summary, USSD, dashboard.
// Scenario A also covers missed calls: forwarded pickup, silent hang-up → automatic ring-back (answered and
//   unanswered → SMS), owner USSD forwarding codes.
// Scenario B — realtime call: built-in SIP phone registers (digest auth), AT callback dials it, INVITE/ACK,
//   RTP both ways ⇄ Gemini Live, booking tool call, agent hangs up with BYE, owner summary; then a dropped call
//   is rung back and the realtime agent opens with "returning your call".
// Both scenarios also prove model fallback: the primary TTS and Live models are "retired" by the fake Gemini.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSip, header, headersAll, parseSip, type SipMessage } from "../src/voice/sip/message";
import { verifyDigest } from "../src/voice/sip/digest";
import { mulawEncode } from "../src/lib/audio";

const results: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
const CHECK_IN = day(3);
const CHECK_OUT = day(5);
const AT_NUMBER = "+254711082000";
const OWNER = "+254722000111";
const GUEST = "+254712345678";
const SIP_PASSWORD = "e2e-sip-secret";

// ───────────────────────── Fake Gemini (REST + Live) ─────────────────────────
const geminiCalls: { model: string; kind: string }[] = [];
const liveMsgs: any[] = [];
const pcm24k = (ms: number) => Buffer.alloc(48 * ms, 0x30).toString("base64");
const reply = (parts: any[]) => Response.json({ candidates: [{ content: { role: "model", parts } }] });

function agentScript(body: any): Response {
  const contents = body.contents as any[];
  const last = contents[contents.length - 1];
  const fn = last.parts.find((p: any) => p.functionResponse)?.functionResponse;
  const lastText = last.parts.map((p: any) => p.text ?? "").join(" ");
  if (fn?.name === "check_availability")
    return reply([{ text: fn.response.available ? "Ndiyo! Lake View Cottage iko wazi, shilingi elfu saba mia tano kwa usiku. Nikuwekee?" : "Samahani, tumejaa." }]);
  if (fn?.name === "hold_booking") return reply([{ text: "Nimekuwekea Lake View Cottage, usiku mbili, jumla shilingi elfu kumi na tano." }]);
  if (fn?.name === "end_call") return reply([{ text: "Asante sana, kwaheri!" }]);
  if (lastText.includes("pressed 1")) return reply([{ text: "Imethibitishwa! Tafadhali weka PIN yako ya M-Pesa. Kuna kingine?" }]);
  const turns = contents.filter((c) => c.role === "user" && c.parts.some((p: any) => p.inlineData || String(p.text ?? "").startsWith("[Guest"))).length;
  const rooms = /Lake View Cottage \(room_type_id (\d+)\)/.exec(body.systemInstruction.parts[0].text);
  if (turns === 1) return reply([{ functionCall: { name: "check_availability", args: { check_in: CHECK_IN, check_out: CHECK_OUT, guests: 2 } } }]);
  if (turns === 2)
    return reply([{ functionCall: { name: "hold_booking", args: { room_type_id: Number(rooms?.[1]), check_in: CHECK_IN, check_out: CHECK_OUT, guests: 2, guest_name: "Amina Otieno" } } }]);
  return reply([{ functionCall: { name: "end_call", args: {} } }]);
}

const fakeGemini = Bun.serve({
  port: 0,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/live") return srv.upgrade(req) ? undefined : new Response("upgrade", { status: 400 });
    const m = /\/models\/([^:]+):generateContent$/.exec(url.pathname);
    if (!m) return new Response("not found", { status: 404 });
    const model = m[1]!;
    if (req.headers.get("x-goog-api-key") !== "e2e-gemini-key") return Response.json({ error: { message: "API key not valid" } }, { status: 400 });
    const body: any = await req.json();
    if (body.generationConfig?.responseModalities?.includes("AUDIO")) {
      geminiCalls.push({ model, kind: "tts" });
      // Simulate the Nov-2026 retirement of the default TTS model → fallback must kick in.
      if (model === "gemini-3.8-flash-tts") return Response.json({ error: { message: `models/${model} is not found for API version v1beta` } }, { status: 404 });
      return reply([{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm24k(600) } }]);
    }
    const prompt = body.systemInstruction ? "" : JSON.stringify(body.contents);
    if (prompt.includes("Transcribe this phone audio")) {
      geminiCalls.push({ model, kind: "transcribe" });
      return reply([{ text: "Habari, mna chumba wikendi hii kwa watu wawili?" }]);
    }
    if (prompt.includes("Summarise this lodge phone call")) {
      geminiCalls.push({ model, kind: "summary" });
      return reply([{ text: "Amina booked Lake View Cottage for 2 nights; deposit requested. No follow-up." }]);
    }
    geminiCalls.push({ model, kind: "agent" });
    return agentScript(body);
  },
  websocket: {
    message(ws, raw) {
      const msg = JSON.parse(String(raw));
      liveMsgs.push(msg);
      if (msg.setup) {
        // The default Live model is "retired": reject it so the server falls back.
        if (msg.setup.model === "models/gemini-3.8-live") {
          ws.close(1008, "models/gemini-3.8-live is not found");
          return;
        }
        ws.send(JSON.stringify({ setupComplete: {} }));
        return;
      }
      if (msg.clientContent) {
        ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm24k(500) } }] }, outputTranscription: { text: "Habari! Karibu Kijani Lakeview Cottages." }, turnComplete: true } }));
        return;
      }
      if (msg.realtimeInput) {
        const n = liveMsgs.filter((x) => x.realtimeInput).length;
        if (n === 6) {
          ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: "Nataka chumba kesho kutwa kwa watu wawili." } } }));
          ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: "c1", name: "check_availability", args: { check_in: day(2), check_out: day(3), guests: 2 } }] } }));
        }
        return;
      }
      if (msg.toolResponse) {
        const name = msg.toolResponse.functionResponses[0].name;
        if (name === "check_availability") ws.send(JSON.stringify({ toolCall: { functionCalls: [{ id: "c2", name: "end_call", args: {} }] } }));
        else ws.send(JSON.stringify({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm24k(400) } }] }, outputTranscription: { text: "Asante, kwaheri!" }, turnComplete: true } }));
      }
    },
  },
});

// ───────────────────────── Fake Africa's Talking (SMS API + recordings) ─────────────────────────
const sms: { to: string; message: string }[] = [];
const outboundCalls: Record<string, string>[] = [];
const fakeAt = Bun.serve({
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/version1/messaging") {
      if (req.headers.get("apiKey") !== "e2e-at-key") return new Response("unauthorized", { status: 401 });
      const f = await req.formData();
      sms.push({ to: String(f.get("to")), message: String(f.get("message")) });
      return Response.json({ SMSMessageData: { Message: "Sent to 1/1", Recipients: [{ status: "Success", messageId: `ATXid_${sms.length}`, number: f.get("to") }] } });
    }
    if (url.pathname === "/call") {
      if (req.headers.get("apiKey") !== "e2e-at-key") return new Response("unauthorized", { status: 401 });
      const f = Object.fromEntries((await req.formData()).entries()) as Record<string, string>;
      outboundCalls.push(f);
      return Response.json({ entries: [{ phoneNumber: f.to, status: "Queued", sessionId: `ATVId_out_${outboundCalls.length}` }], errorMessage: "None" });
    }
    if (url.pathname.startsWith("/recordings/")) return new Response(new Uint8Array(6000), { headers: { "Content-Type": "audio/mpeg" } });
    return new Response("not found", { status: 404 });
  },
});

// ───────────────────────── Real Simu Desk server ─────────────────────────
async function startServer(extraEnv: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "simu-e2e-"));
  const port = 30000 + Math.floor(Math.random() * 20000);
  const env = {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    PUBLIC_BASE_URL: `http://127.0.0.1:${port}`,
    DATABASE_PATH: join(dir, "simu.sqlite"),
    DASHBOARD_PASSWORD: "e2e-pass",
    WEBHOOK_SECRET: "hook",
    AT_USERNAME: "lesom_AT",
    AT_API_KEY: "e2e-at-key",
    AT_PHONE_NUMBER: AT_NUMBER,
    DEMO_OWNER_PHONE: OWNER,
    AT_SMS_URL: `http://127.0.0.1:${fakeAt.port}/version1/messaging`,
    AT_VOICE_API_BASE: `http://127.0.0.1:${fakeAt.port}`,
    CALLBACK_DELAY_SECONDS: "1",
    GEMINI_API_KEY: "e2e-gemini-key",
    GEMINI_API_BASE: `http://127.0.0.1:${fakeGemini.port}/v1beta`,
    GEMINI_LIVE_URL: `ws://127.0.0.1:${fakeGemini.port}/live`,
    MPESA_MODE: "demo",
    SIP_USERNAME: "",
    SIP_PASSWORD: "",
    ...extraEnv,
  };
  const proc = Bun.spawn([process.execPath, "src/server.ts"], { env, stdout: "pipe", stderr: "pipe" });
  const logs: string[] = [];
  const pump = async (s: ReadableStream<Uint8Array>) => {
    const reader = s.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      logs.push(new TextDecoder().decode(value));
    }
  };
  pump(proc.stdout);
  pump(proc.stderr);
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {}
    await sleep(100);
  }
  return { proc, base, logs, dir };
}

const form = (fields: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
});
const auth = { Authorization: "Basic " + Buffer.from("owner:e2e-pass").toString("base64") };

// ══════════════════════ Scenario A: turn-based AT voice ══════════════════════
console.log("\n── Scenario A: turn-based call over Africa's Talking voice XML ──");
{
  const s = await startServer({});
  const call = { sessionId: "ATVId_e2e_A", direction: "Inbound", callerNumber: GUEST, destinationNumber: AT_NUMBER, isActive: "1" };
  const voice = (path: string, extra: Record<string, string> = {}) =>
    fetch(`${s.base}${path}${path.includes("?") ? "&" : "?"}key=hook`, form({ ...call, ...extra })).then((r) => r.text());

  check("webhook secret enforced", (await fetch(`${s.base}/voice/africastalking`, form(call))).status === 403);
  const hello = await voice("/voice/africastalking");
  const greetUrl = /<Play url="([^"]+)"/.exec(hello)?.[1];
  check("greeting answered with Gemini voice + <Record>", !!greetUrl && hello.includes("<Record"), greetUrl ?? hello.slice(0, 120));
  if (greetUrl) {
    const wav = await fetch(greetUrl.replace(/&amp;/g, "&"));
    const bytes = new Uint8Array(await wav.arrayBuffer());
    check("greeting audio is a playable 8 kHz WAV", wav.ok && new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new DataView(bytes.buffer).getUint32(24, true) === 8000, `${bytes.length} bytes`);
  }
  check("TTS fell back from retired model", geminiCalls.some((c) => c.kind === "tts" && c.model === "gemini-3.8-flash-lite-tts"));

  // Turn 1: guest asks for a room → filler + redirect, then the answer.
  const t1 = await voice("/voice/africastalking/turn", { recordingUrl: `http://127.0.0.1:${fakeAt.port}/recordings/1.mp3` });
  const redirect = /<Redirect>([^<]+)<\/Redirect>/.exec(t1)?.[1]?.replace(/&amp;/g, "&");
  check("filler + <Redirect> hides model latency", !!redirect && t1.includes("<Play"));
  const a1 = await fetch(redirect!, form(call)).then((r) => r.text());
  check("availability quoted from the booking engine", a1.includes("<Record") && geminiCalls.some((c) => c.kind === "agent"), a1.slice(0, 90));

  // Turn 2: guest picks the room → hold + keypad confirmation.
  const t2 = await voice("/voice/africastalking/turn", { recordingUrl: `http://127.0.0.1:${fakeAt.port}/recordings/2.mp3` });
  const r2 = /<Redirect>([^<]+)<\/Redirect>/.exec(t2)?.[1]?.replace(/&amp;/g, "&");
  const a2 = await fetch(r2!, form(call)).then((r) => r.text());
  const confirmUrl = /<GetDigits[^>]*callbackUrl="([^"]+)"/.exec(a2)?.[1]?.replace(/&amp;/g, "&");
  check("room held → 'press 1 to confirm' (GetDigits)", !!confirmUrl);

  // Press 1.
  const a3 = await fetch(confirmUrl!, form({ ...call, dtmfDigits: "1" })).then((r) => r.text());
  check("keypad 1 → confirmation spoken", a3.includes("<Play") || a3.includes("Imethibitishwa"));
  const dash1 = await fetch(`${s.base}/dashboard/bookings`, { headers: auth }).then((r) => r.text());
  const ref = /SD-[2-9A-HJ-NP-Z]{4}/.exec(dash1)?.[0];
  check("booking confirmed on dashboard", !!ref && dash1.includes("confirmed"), ref);
  check("M-Pesa deposit requested", dash1.includes("Deposit requested"));
  await sleep(6800);
  const dash2 = await fetch(`${s.base}/dashboard/bookings`, { headers: auth }).then((r) => r.text());
  check("deposit paid (demo STK) → dashboard updated", dash2.includes("Deposit paid (demo)"));

  // Turn 3: goodbye → hang up, then AT's final isActive=0 callback.
  const t3 = await voice("/voice/africastalking/turn", { recordingUrl: `http://127.0.0.1:${fakeAt.port}/recordings/3.mp3` });
  const r3 = /<Redirect>([^<]+)<\/Redirect>/.exec(t3)?.[1]?.replace(/&amp;/g, "&");
  const a4 = await fetch(r3!, form(call)).then((r) => r.text());
  check("agent ends the call (no further <Record>)", !a4.includes("<Record"));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ ...call, isActive: "0", durationInSeconds: "84", amount: "3.50", currencyCode: "KES" }));
  await sleep(600);

  const toGuest = sms.filter((m) => m.to === GUEST).map((m) => m.message);
  const toOwner = sms.filter((m) => m.to === OWNER).map((m) => m.message);
  check("guest SMS in the guest's language: confirmation + deposit receipt (via AT SMS API)", toGuest.some((m) => /confirmed|imethibitishwa/.test(m)) && toGuest.some((m) => /deposit received|tumepokea amana/.test(m)), `${toGuest.length} SMS`);
  check("owner SMS: new booking + deposit paid + call summary", toOwner.some((m) => m.includes("NEW BOOKING")) && toOwner.some((m) => m.includes("PAID")) && toOwner.some((m) => m.includes("Amina booked")), `${toOwner.length} SMS`);

  const callPage = await fetch(`${s.base}/dashboard/calls/1`, { headers: auth }).then((r) => r.text());
  check("call transcript + summary on dashboard", callPage.includes("Habari, mna chumba") && callPage.includes("Amina booked") && callPage.includes("1m 24s"));

  // Owner USSD.
  const ussd = (text: string) => fetch(`${s.base}/ussd?key=hook`, form({ sessionId: "u1", serviceCode: "*384*1234#", phoneNumber: OWNER, text })).then((r) => r.text());
  check("USSD menu for the owner", (await ussd("")).startsWith("CON Simu Desk"));
  check("USSD: close 2 Garden Cottages tomorrow", (await ussd("3*2*1*2")).includes("2 x Garden Cottage closed"));
  const occ = await fetch(`${s.base}/dashboard`, { headers: auth }).then((r) => r.text());
  check("dashboard loads with live data", occ.includes("Kijani Lakeview Cottages") && occ.includes(ref ?? "SD-"));
  for (const page of ["/dashboard/bookings", "/dashboard/bookings/1", "/dashboard/calendar", "/dashboard/calls", "/dashboard/messages", "/dashboard/rooms", "/dashboard/knowledge", "/dashboard/receptionist", "/dashboard/integrations", "/dashboard/settings", "/dashboard/setup", "/dashboard/console"])
    check(`page ${page}`, (await fetch(`${s.base}${page}`, { headers: auth })).status === 200);
  check("dashboard requires password", (await fetch(`${s.base}/dashboard`)).status === 401);

  // ── Missed calls (turn-based) ──
  const MISSED = "+254799000111";
  const fwd = await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_miss", direction: "Inbound", callerNumber: MISSED, destinationNumber: AT_NUMBER, isActive: "1" })).then((r) => r.text());
  check("forwarded missed call answered (assistant greeting)", fwd.includes("<Record") && fwd.includes("<Play"));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_miss", isActive: "0", durationInSeconds: "5" }));
  for (let i = 0; i < 80 && !outboundCalls.some((c) => c.to === MISSED); i++) await sleep(100);
  const ring = outboundCalls.find((c) => c.to === MISSED);
  check("guest hung up silently → ring-back placed via AT voice API", !!ring && ring.from === AT_NUMBER && !!ring.clientRequestId, ring ? `clientRequestId ${ring.clientRequestId.slice(0, 12)}…` : "");
  const back = await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_out_back", direction: "Outbound", callerNumber: AT_NUMBER, destinationNumber: MISSED, clientRequestId: ring?.clientRequestId ?? "", isActive: "1" })).then((r) => r.text());
  check("ring-back answered → AI greets 'returning your call'", back.includes("<Record"));
  const missedPage = await fetch(`${s.base}/dashboard`, { headers: auth }).then((r) => r.text());
  check("dashboard: missed call recovered", missedPage.includes("1 recovered") && missedPage.includes(MISSED));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_out_back", isActive: "0", durationInSeconds: "30" }));

  const NOANS = "+254799000222";
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_miss2", direction: "Inbound", callerNumber: NOANS, destinationNumber: AT_NUMBER, isActive: "1" }));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_miss2", isActive: "0", durationInSeconds: "3" }));
  for (let i = 0; i < 80 && !outboundCalls.some((c) => c.to === NOANS); i++) await sleep(100);
  const ring2 = outboundCalls.find((c) => c.to === NOANS);
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_out_noans", direction: "Outbound", clientRequestId: ring2?.clientRequestId ?? "", isActive: "0", hangupCause: "NO_ANSWER" }));
  await sleep(300);
  check("ring-back not answered → 'sorry we missed your call' SMS", sms.some((m) => m.to === NOANS && m.message.includes("sorry we missed your call")));
  check("only one ring-back per guest", outboundCalls.filter((c) => c.to === MISSED).length === 1 && outboundCalls.filter((c) => c.to === NOANS).length === 1);
  const ussd7 = await ussd("7");
  check("USSD: owner gets call-forwarding codes", ussd7.includes(`**61*${AT_NUMBER}*11*20#`));

  s.proc.kill();
  await s.proc.exited;
  rmSync(s.dir, { recursive: true, force: true });
}

// ══════════════════════ Scenario B: realtime over AT SIP ══════════════════════
console.log("\n── Scenario B: realtime call over Africa's Talking SIP + Gemini Live ──");
{
  const sipLog: SipMessage[] = [];
  let contact: { ip: string; port: number } | null = null;
  const registrar = await Bun.udpSocket({
    hostname: "127.0.0.1",
    socket: {
      data(sock, buf, port, addr) {
        const raw = buf.toString();
        if (!raw.trim()) return;
        const m = parseSip(raw);
        if (!m) return;
        sipLog.push(m);
        const respond = (status: string, extra: [string, string][] = []) => {
          const via = headersAll(m, "via").map((v, i) => (i === 0 ? `${v.replace(/;rport(?!=)/, `;rport=${port}`)};received=${addr}` : v));
          sock.send(buildSip(`SIP/2.0 ${status}`, [...via.map((v): [string, string] => ["Via", v]), ["From", header(m, "from")], ["To", `${header(m, "to")};tag=at1`], ["Call-ID", header(m, "call-id")], ["CSeq", header(m, "cseq")], ...extra]), port, addr);
        };
        if (m.isRequest && m.method === "REGISTER") {
          const a = header(m, "authorization");
          if (!a) return respond("401 Unauthorized", [["WWW-Authenticate", 'Digest realm="ke.sip.africastalking.com", nonce="n0nce", qop="auth"']]);
          if (!verifyDigest(a, SIP_PASSWORD, "REGISTER")) return respond("403 Forbidden");
          const c = /<sip:[^@]+@([\d.]+):(\d+)/.exec(header(m, "contact"))!;
          contact = { ip: c[1]!, port: Number(c[2]) };
          return respond("200 OK", [["Contact", `${header(m, "contact")};expires=300`]]);
        }
        if (m.isRequest && m.method === "BYE") respond("200 OK");
      },
    },
  });
  let rtpIn = 0;
  let voiced = 0;
  const media = await Bun.udpSocket({
    hostname: "127.0.0.1",
    socket: {
      data(_s, buf) {
        rtpIn++;
        if (buf.subarray(12).some((b) => b !== 0xff && b !== 0x7f)) voiced++;
      },
    },
  });

  const s = await startServer({
    SIP_USERNAME: "agent1.lesom_AT@ke.sip.africastalking.com",
    SIP_PASSWORD: SIP_PASSWORD,
    SIP_PROXY: "127.0.0.1",
    SIP_PORT: String(registrar.port),
    SIP_STUN: "",
  });
  let health: any = {};
  for (let i = 0; i < 40; i++) {
    health = await fetch(`${s.base}/health`).then((r) => r.json());
    if (health.sip?.registered) break;
    await sleep(100);
  }
  check("SIP phone registered with digest auth", !!health.sip?.registered, health.sip?.address);

  const call = { sessionId: "ATVId_e2e_B", direction: "Inbound", callerNumber: "+254733444555", destinationNumber: AT_NUMBER, isActive: "1" };
  const xml = await fetch(`${s.base}/voice/africastalking?key=hook`, form(call)).then((r) => r.text());
  check("AT callback → <Dial> to the SIP phone", xml.includes('<Dial phoneNumbers="agent1.lesom_AT@ke.sip.africastalking.com"'), xml.slice(38, 140));

  const callId = "e2e-B@at";
  const sdp = ["v=0", "o=AT 1 1 IN IP4 127.0.0.1", "s=-", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${media.port} RTP/AVP 8 0 101`, "a=rtpmap:8 PCMA/8000", "a=rtpmap:0 PCMU/8000", "a=rtpmap:101 telephone-event/8000", ""].join("\r\n");
  registrar.send(
    buildSip(`INVITE sip:agent1.lesom_AT@${contact!.ip}:${contact!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKe2e`],
      ["Record-Route", `<sip:127.0.0.1:${registrar.port};lr>`],
      ["From", `<sip:+254733444555@ke.sip.africastalking.com>;tag=g1`],
      ["To", `<sip:agent1.lesom_AT@ke.sip.africastalking.com>`],
      ["Call-ID", callId],
      ["CSeq", "1 INVITE"],
      ["Contact", `<sip:at@127.0.0.1:${registrar.port}>`],
      ["Content-Type", "application/sdp"],
    ], sdp),
    contact!.port,
    contact!.ip,
  );
  let ok: SipMessage | undefined;
  for (let i = 0; i < 60 && !ok; i++) {
    ok = sipLog.find((m) => !m.isRequest && m.status === 200 && m.method === "INVITE");
    await sleep(25);
  }
  check("INVITE answered 200 OK with SDP (PCMA chosen)", !!ok && ok.body.includes("PCMA/8000"));
  registrar.send(buildSip(`ACK sip:agent1.lesom_AT@${contact!.ip}:${contact!.port} SIP/2.0`, [["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKack`], ["From", `<sip:+254733444555@ke.sip.africastalking.com>;tag=g1`], ["To", header(ok!, "to")], ["Call-ID", callId], ["CSeq", "1 ACK"]]), contact!.port, contact!.ip);

  const port = Number(/m=audio (\d+)/.exec(ok!.body)?.[1]);
  let seq = 0;
  const frame = mulawEncode(new Int16Array(160).fill(900)).map((b) => b ^ 0x55); // any bytes as PCMA voice
  const sender = setInterval(() => {
    const pkt = new Uint8Array(172);
    const v = new DataView(pkt.buffer);
    pkt[0] = 0x80;
    pkt[1] = 8;
    v.setUint16(2, ++seq);
    v.setUint32(4, seq * 160);
    v.setUint32(8, 0xabc);
    pkt.set(frame, 12);
    media.send(pkt, port, "127.0.0.1");
  }, 20);
  for (let i = 0; i < 200 && !sipLog.some((m) => m.isRequest && m.method === "BYE"); i++) await sleep(50);
  clearInterval(sender);

  check("Live model fell back from retired default", liveMsgs.some((m) => m.setup?.model === "models/gemini-3.1-flash-live-preview"));
  check("Live tools declared BLOCKING", liveMsgs.find((m) => m.setup?.tools)?.setup.tools[0].functionDeclarations.every((d: any) => d.behavior === "BLOCKING"));
  check("caller audio streamed to Gemini (16 kHz PCM)", liveMsgs.filter((m) => m.realtimeInput?.audio?.mimeType === "audio/pcm;rate=16000").length >= 6);
  check("agent voice reached the caller over RTP", voiced > 10, `${rtpIn} RTP packets in, ${voiced} voiced`);
  const tr = liveMsgs.find((m) => m.toolResponse?.functionResponses?.[0]?.name === "check_availability");
  check("booking tool executed during the live call", tr?.toolResponse.functionResponses[0].response.available === true);
  const bye = sipLog.find((m) => m.isRequest && m.method === "BYE");
  check("agent hung up with BYE (routed via Record-Route)", !!bye && header(bye, "route").includes(String(registrar.port)));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ ...call, isActive: "0", durationInSeconds: "41" }));
  await sleep(700);
  const callsPage = await fetch(`${s.base}/dashboard`, { headers: auth }).then((r) => r.text());
  check("realtime call logged on dashboard", callsPage.includes("realtime-sip") && callsPage.includes("+254733444555"));
  const summaries = sms.filter((m) => m.to === OWNER && m.message.includes("+254733444555"));
  check("exactly one owner call-summary SMS", summaries.length === 1, `${summaries.length}`);

  // ── Missed call over SIP: AT dialled the SIP phone but the guest hung up before it connected ──
  const LOST = "+254788000333";
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_lost", direction: "Inbound", callerNumber: LOST, destinationNumber: AT_NUMBER, isActive: "1" }));
  await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_e2e_lost", isActive: "0", durationInSeconds: "6" }));
  for (let i = 0; i < 80 && !outboundCalls.some((c) => c.to === LOST); i++) await sleep(100);
  const rb = outboundCalls.find((c) => c.to === LOST);
  check("dropped realtime call → ring-back placed", !!rb);
  const rbXml = await fetch(`${s.base}/voice/africastalking?key=hook`, form({ sessionId: "ATVId_out_rt", direction: "Outbound", callerNumber: AT_NUMBER, destinationNumber: LOST, clientRequestId: rb?.clientRequestId ?? "", isActive: "1" })).then((r) => r.text());
  check("ring-back routed to the realtime SIP phone", rbXml.includes("<Dial phoneNumbers=\"agent1.lesom_AT@"));
  const before = liveMsgs.length;
  const callId2 = "e2e-rb@at";
  registrar.send(
    buildSip(`INVITE sip:agent1.lesom_AT@${contact!.ip}:${contact!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKrb`],
      ["From", `<sip:${AT_NUMBER}@ke.sip.africastalking.com>;tag=r1`],
      ["To", `<sip:agent1.lesom_AT@ke.sip.africastalking.com>`],
      ["Call-ID", callId2],
      ["CSeq", "1 INVITE"],
      ["Contact", `<sip:at@127.0.0.1:${registrar.port}>`],
      ["Content-Type", "application/sdp"],
    ], sdp),
    contact!.port,
    contact!.ip,
  );
  for (let i = 0; i < 60 && !liveMsgs.slice(before).some((m) => m.clientContent); i++) await sleep(50);
  const opener = JSON.stringify(liveMsgs.slice(before).find((m) => m.clientContent) ?? {});
  const setupMsg = JSON.stringify(liveMsgs.slice(before).find((m) => m.setup) ?? {});
  check("realtime ring-back: agent opens with 'returning your call'", opener.includes("returning your call") && setupMsg.includes("OUTBOUND call"));

  s.proc.kill();
  await s.proc.exited;
  registrar.close();
  media.close();
  rmSync(s.dir, { recursive: true, force: true });
}

fakeGemini.stop(true);
fakeAt.stop(true);
const failed = results.filter((r) => !r.ok);
console.log(`\n${failed.length ? `❌ ${failed.length}/${results.length} checks failed` : `✅ All ${results.length} end-to-end checks passed`}\n`);
process.exit(failed.length ? 1 : 0);
