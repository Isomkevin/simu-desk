// Simu Desk live showcase: run the REAL product on http://localhost:3000 and watch it work end to end.
//
//   bun run showcase            (opens the dashboard in your browser)
//   bun run showcase --no-open  (don't open a browser)
//   bun run showcase --tunnel   (also put the demo on a public https:// address, e.g. for judges' phones;
//                                add --ngrok to use ngrok; visitors sign in as "owner" + DASHBOARD_PASSWORD)
//
// The real Simu Desk server runs exactly as in production, with a fresh demo database. Stand-ins play
// the outside world — Africa's Talking (voice callbacks, SIP + RTP, SMS, ring-back API), the guests' phones,
// the lodge owner's USSD phone, and a scripted "stand-in AI" in place of Gemini (no keys or credit needed).
// Every booking, SMS, transcript, payment and ring-back you see on the dashboard is produced by the real code.
// After the scenes, the server keeps running so you can explore the dashboard and the Test console.
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { buildSip, header, headersAll, parseSip, type SipMessage } from "../src/voice/sip/message";
import { verifyDigest } from "../src/voice/sip/digest";
import { mulawEncode } from "../src/lib/audio";
import { INSTALL_HELP, reachable, startTunnel, TunnelError, wantsNgrok, type Tunnel } from "./tunnel-lib";

const args = process.argv.slice(2);
/** True if nothing can bind the port (another showcase or server is using it). */
function portTaken(port: number): boolean {
  try {
    Bun.serve({ port, hostname: "0.0.0.0", fetch: () => new Response("") }).stop(true);
    return false;
  } catch {
    return true;
  }
}
let PORT = Number(args.includes("--port") ? args[args.indexOf("--port") + 1] : 3000);
if (!args.includes("--port")) for (let i = 0; i < 10 && portTaken(PORT); i++) PORT++;
const OPEN = !args.includes("--no-open");
const FAST = args.includes("--fast"); // shorter pauses (used in CI)
const TUNNEL = args.includes("--tunnel") || args.includes("--ngrok");
const BASE = `http://localhost:${PORT}`;
const AT_NUMBER = "+254711082000";
const OWNER = "+254722000111";
const SIP_PASSWORD = "showcase-sip";

// Timestamped trace of every stand-in request (data/showcase-trace.log), for diagnosing slow machines.
import { appendFileSync, writeFileSync } from "node:fs";
const TRACE = join(process.cwd(), "data", "showcase-trace.log");
try {
  mkdirSync(join(process.cwd(), "data"), { recursive: true });
  writeFileSync(TRACE, `showcase ${new Date().toISOString()} ${process.platform} bun ${Bun.version} args=${args.join(" ")}\n`);
} catch {}
const trace = (s: string) => {
  try {
    appendFileSync(TRACE, `${new Date().toISOString()} ${s}\n`);
  } catch {}
};
const traced = (name: string, handler: (req: Request, srv: any) => any) => async (req: Request, srv: any) => {
  const t = performance.now();
  const path = new URL(req.url).pathname;
  trace(`${name} ← ${req.method} ${path}`);
  try {
    return await handler(req, srv);
  } finally {
    trace(`${name} → ${path} ${Math.round(performance.now() - t)}ms`);
  }
};
setInterval(
  (() => {
    let last = performance.now();
    return () => {
      const n = performance.now();
      if (n - last > 500) trace(`EVENT LOOP STALL ${Math.round(n - last)}ms`);
      last = n;
    };
  })(),
  200,
);

const c = { dim: "\x1b[2m", bold: "\x1b[1m", green: "\x1b[32m", cyan: "\x1b[36m", yellow: "\x1b[33m", mag: "\x1b[35m", reset: "\x1b[0m" };
const say = (who: string, text: string, color = c.cyan) => console.log(`   ${color}${who}${c.reset} ${text}`);
const scene = (n: string, title: string) => console.log(`\n${c.bold}${c.mag}━━ ${n}  ${title}${c.reset}`);
const note = (t: string) => console.log(`   ${c.dim}${t}${c.reset}`);
const ok = (t: string) => console.log(`   ${c.green}✔ ${t}${c.reset}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, FAST ? Math.min(ms, 300) : ms));
const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
const nextFriday = () => {
  const d = new Date();
  const add = ((5 - d.getDay() + 7) % 7) || 7;
  return day(add);
};

// ─────────────────────────── Stand-in AI (in place of Gemini) ───────────────────────────
// Text "audio": the fake AT recording server encodes what the guest said into the recording bytes,
// so the real server's audio pipeline runs unchanged and the stand-in AI can "hear" it.
const decodeSpeech = (b64: string) => Buffer.from(b64, "base64").toString("utf8").replace(/\0+$/g, "").trim();
const speechBytes = (text: string) => {
  const b = Buffer.alloc(4000);
  b.write(text, "utf8");
  return b;
};
const pcm = (ms: number) => {
  // Soft tone so the generated WAV files are real, audible audio.
  const n = 24 * ms;
  const buf = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin(i / 7) * 2500 * Math.sin((i / n) * Math.PI)), i * 2);
  return buf.toString("base64");
};
const reply = (parts: any[]) => Response.json({ candidates: [{ content: { role: "model", parts } }] });

function roomIds(system: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of system.matchAll(/- ([^(]+) \(room_type_id (\d+)\)/g)) out[m[1]!.trim().toLowerCase()] = Number(m[2]);
  return out;
}
function faqAnswer(system: string, text: string): string | null {
  if (/direction|location|where are you|wapi|get there|fika/i.test(text)) return /Directions: ([^\n]+)/.exec(system)?.[1] ?? null;
  const keys: [RegExp, RegExp][] = [
    [/breakfast|kiamsha|chakula/i, /breakfast/i],
    [/wifi|internet/i, /wifi/i],
    [/park/i, /parking/i],
    [/pet|mbwa|paka/i, /pets/i],
    [/pick ?up|airport/i, /pickup/i],
    [/cancel policy|cancellation/i, /cancellation/i],
    [/activit|boat|hell'?s gate/i, /activities/i],
  ];
  for (const [ask, q] of keys) {
    if (!ask.test(text)) continue;
    const m = new RegExp(`Q: [^\\n]*${q.source}[^\\n]*\\nA: ([^\\n]+)`, "i").exec(system);
    if (m) return m[1]!;
  }
  return null;
}
function guestText(parts: any[]): string {
  return parts
    .map((p) => (p.inlineData ? decodeSpeech(p.inlineData.data) : String(p.text ?? "").replace(/^\[Guest said\]: /, "")))
    .filter((t) => t && !t.startsWith("[The guest's spoken turn"))
    .join(" ");
}
function lastCall(contents: any[], name: string): any {
  for (let i = contents.length - 1; i >= 0; i--) {
    const fc = contents[i].parts?.find((p: any) => p.functionCall?.name === name)?.functionCall;
    if (fc) return fc.args;
  }
  return null;
}
function lastResult(contents: any[], name: string): any {
  for (let i = contents.length - 1; i >= 0; i--) {
    const fr = contents[i].parts?.find((p: any) => p.functionResponse?.name === name)?.functionResponse;
    if (fr) return fr.response;
  }
  return null;
}
const spell = (ref: string) => ref.replace("-", "").split("").join(" ");

function standInAgent(body: any): Response {
  const system: string = body.systemInstruction.parts[0].text;
  const contents: any[] = body.contents;
  const last = contents[contents.length - 1];
  const fr = last.parts.find((p: any) => p.functionResponse)?.functionResponse;
  if (fr) {
    const r = fr.response;
    if (r.error) return reply([{ text: `Samahani — ${r.error}` }]);
    switch (fr.name) {
      case "check_availability": {
        if (!r.available) return reply([{ text: "Samahani, tumejaa siku hizo. Ungependa nikuangalie tarehe nyingine?" }]);
        const list = r.rooms.map((x: any) => `${x.name} kwa ${x.price_per_night} kwa usiku`).join(", ");
        return reply([{ text: `Ndiyo, tuna nafasi! ${list}. Ungependa ipi, na jina lako ni nani?` }]);
      }
      case "hold_booking":
        return reply([{ text: `Sawa! Nimekuwekea ${r.summary_to_read_back}` }]);
      case "confirm_booking":
        return reply([{ text: `Imethibitishwa! Nambari yako ni ${spell(r.reference)}. ${r.deposit_note}` }]);
      case "end_call":
        return reply([{ text: "Asante sana kwa kupiga simu. Karibu sana, kwaheri!" }]);
      case "transfer_to_owner":
        return reply([{ text: "Nimempa mwenye lodge ujumbe wako, atakupigia hivi karibuni." }]);
      default:
        return reply([{ text: "Sawa." }]);
    }
  }
  const raw = last.parts.map((p: any) => p.text ?? "").join(" ");
  const pressed = /Guest pressed 1\. Booking (SD-\w+) is CONFIRMED/.exec(raw);
  if (pressed) return reply([{ text: `Asante! Booking ${spell(pressed[1]!)} imethibitishwa. Ombi la M-Pesa limetumwa kwa simu yako — weka PIN yako. Kuna kingine?` }]);
  if (/OUTBOUND call/.test(system) && contents.filter((x) => x.role === "user").length === 1 && !guestText(last.parts))
    return reply([{ text: "Habari, tunarudisha simu yako. Ninaweza kukusaidia vipi?" }]);

  const said = guestText(last.parts);
  const t = said.toLowerCase();
  const rooms = roomIds(system);
  const pickRoom = Object.keys(rooms).find((name) => t.includes(name.split(" ")[0]!));
  const name = /(?:jina langu ni|jina ni|my name is|name is)\s+([a-z' ]+?)(?:[.,!]|$| na | and )/i.exec(said)?.[1]?.trim();
  const held = lastResult(contents, "hold_booking");
  const confirmed = lastResult(contents, "confirm_booking");

  if (/(asante|kwaheri|bye|that'?s all|hakuna)/.test(t) && !/chumba|room/.test(t)) return reply([{ functionCall: { name: "end_call", args: {} } }]);
  if (held && !confirmed && /(ndiyo|yes|thibitisha|confirm|sawa)/.test(t))
    return reply([{ functionCall: { name: "confirm_booking", args: { booking_id: held.booking_id } } }]);
  if (pickRoom && (name || /nataka|book|i'?ll take|nichukue/.test(t))) {
    const dates = lastCall(contents, "check_availability") ?? { check_in: nextFriday(), check_out: day(0) };
    if (!name) return reply([{ text: "Sawa! Booking iwe kwa jina gani?" }]);
    return reply([{ functionCall: { name: "hold_booking", args: { room_type_id: rooms[pickRoom], check_in: dates.check_in, check_out: dates.check_out, guests: dates.guests ?? 2, guest_name: name.replace(/\b\w/g, (m) => m.toUpperCase()) } } }]);
  }
  if (/chumba|room|nafasi|available|vacan|book/.test(t)) {
    let check_in = nextFriday();
    let nights = 2;
    if (/kesho|tomorrow/.test(t)) (check_in = day(1)), (nights = 1);
    else if (/leo|tonight|today/.test(t)) (check_in = day(0)), (nights = 1);
    const guests = /watu watatu|three|3 people/.test(t) ? 3 : /watu wanne|four|4 people/.test(t) ? 4 : /mmoja|one person|1 person/.test(t) ? 1 : 2;
    const out = new Date(Date.parse(check_in + "T00:00:00Z") + nights * 86400e3).toISOString().slice(0, 10);
    return reply([{ functionCall: { name: "check_availability", args: { check_in, check_out: out, guests } } }]);
  }
  const faq = faqAnswer(system, said);
  if (faq) return reply([{ text: `${faq} Kuna kingine naweza kukusaidia nacho?` }]);
  if (/owner|mwenye|discount|punguzo|complain/.test(t)) return reply([{ functionCall: { name: "transfer_to_owner", args: { reason: said.slice(0, 120) } } }]);
  return reply([{ text: "Naweza kukusaidia kuangalia nafasi, kufanya booking, au kujibu maswali kuhusu lodge. Ungependa nini?" }]);
}

function standInUtility(body: any): Response {
  const text = JSON.stringify(body.contents);
  if (text.includes("Transcribe this phone audio")) {
    const audio = body.contents[0].parts.find((p: any) => p.inlineData);
    return reply([{ text: audio ? decodeSpeech(audio.inlineData.data) : "" }]);
  }
  const convo: string = body.contents[0].parts.map((p: any) => p.text ?? "").join(" ");
  const ref = /SD-[2-9A-HJ-NP-Z]{4}|S D [\w ]{7}/.exec(convo)?.[0];
  const firstGuest = /Guest: ([^\n]+)/.exec(convo)?.[1] ?? "";
  if (/imethibitishwa|confirmed/i.test(convo)) return reply([{ text: `Guest booked a room${ref ? ` (${ref.replace(/ /g, "")})` : ""}; M-Pesa deposit requested, SMS sent. No follow-up needed.` }]);
  if (!firstGuest.trim()) return reply([{ text: "Caller hung up before speaking. Simu Desk will ring them back." }]);
  return reply([{ text: `Guest asked: "${firstGuest.slice(0, 120)}" — answered by the desk. No follow-up needed.` }]);
}

// ─────────────────────────── Stand-in Gemini server ───────────────────────────
interface LiveState {
  inputs: number;
  step: number;
  heldId?: number;
  rooms: Record<string, number>;
}
const live = new WeakMap<object, LiveState>();
const liveScript = (st: LiveState) => [
  { guest: "Habari! Mna chumba Lake View kesho kwa watu wawili?", tool: { name: "check_availability", args: { check_in: day(1), check_out: day(2), guests: 2 } } },
  { guest: "Sawa, nataka Lake View. Jina langu ni Amina Otieno.", tool: { name: "hold_booking", args: { room_type_id: st.rooms["lake view cottage"], check_in: day(1), check_out: day(2), guests: 2, guest_name: "Amina Otieno" } } },
  { guest: "Ndiyo, thibitisha tafadhali.", tool: () => ({ name: "confirm_booking", args: { booking_id: st.heldId } }) },
  { guest: "Asante sana, kwaheri!", tool: { name: "end_call", args: {} } },
];
const liveSpeech: Record<string, (r: any) => string> = {
  check_availability: (r) => `Ndiyo! Lake View Cottage iko wazi kesho, ${r.rooms?.find((x: any) => /lake/i.test(x.name))?.price_per_night ?? ""} kwa usiku. Jina lako ni nani?`,
  hold_booking: (r) => `Nimekuwekea ${r.summary_to_read_back} Nithibitishe?`,
  confirm_booking: (r) => `Imethibitishwa! Nambari yako ni ${spell(r.reference)}. ${r.deposit_note}`,
  end_call: () => "Asante Amina, karibu sana. Kwaheri!",
};

const gemini = Bun.serve({
  port: 0,
  fetch: traced("gemini", async (req, srv) => {
    const url = new URL(req.url);
    if (url.pathname === "/live") return srv.upgrade(req) ? undefined : new Response("upgrade", { status: 400 });
    if (!/:generateContent$/.test(url.pathname)) return new Response("not found", { status: 404 });
    const body: any = await req.json();
    if (body.generationConfig?.responseModalities?.includes("AUDIO")) return reply([{ inlineData: { mimeType: "audio/L16;codec=pcm;rate=24000", data: pcm(700) } }]);
    return body.systemInstruction ? standInAgent(body) : standInUtility(body);
  }),
  websocket: {
    open(ws) {
      live.set(ws, { inputs: 0, step: 0, rooms: {} });
    },
    message(ws, raw) {
      const st = live.get(ws)!;
      const msg = JSON.parse(String(raw));
      const send = (m: unknown) => ws.send(JSON.stringify(m));
      const speak = (text: string, ms = 900) =>
        send({ serverContent: { modelTurn: { parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: pcm(ms) } }] }, outputTranscription: { text }, turnComplete: true } });
      if (msg.setup) {
        st.rooms = roomIds(msg.setup.systemInstruction.parts[0].text);
        send({ setupComplete: {} });
      } else if (msg.clientContent) {
        const greet = /"([^"]+)"/.exec(msg.clientContent.turns[0].parts[0].text)?.[1] ?? "Habari! Karibu.";
        speak(greet, 1500);
      } else if (msg.realtimeInput) {
        st.inputs++;
        const script = liveScript(st);
        if (st.step < script.length && st.inputs === 25 + st.step * 35) {
          const s = script[st.step]!;
          const tool = typeof s.tool === "function" ? s.tool() : s.tool;
          send({ serverContent: { inputTranscription: { text: s.guest } } });
          send({ toolCall: { functionCalls: [{ id: `t${st.step}`, name: tool.name, args: tool.args }] } });
        }
      } else if (msg.toolResponse) {
        const r = msg.toolResponse.functionResponses[0];
        if (r.name === "hold_booking") st.heldId = r.response.booking_id;
        speak(liveSpeech[r.name]?.(r.response) ?? "Sawa.", 1200);
        st.step++;
      }
    },
  },
});

// ─────────────────────────── Stand-in Africa's Talking ───────────────────────────
const smsOut: { to: string; message: string }[] = [];
const ringBacks: Record<string, string>[] = [];
const at = Bun.serve({
  port: 0,
  fetch: traced("at", async (req) => {
    const url = new URL(req.url);
    if (url.pathname === "/version1/messaging") {
      const f = await req.formData();
      smsOut.push({ to: String(f.get("to")), message: String(f.get("message")) });
      return Response.json({ SMSMessageData: { Message: "Sent to 1/1", Recipients: [{ status: "Success", messageId: `ATXid_${smsOut.length}`, number: f.get("to") }] } });
    }
    if (url.pathname === "/call") {
      const f = Object.fromEntries((await req.formData()).entries()) as Record<string, string>;
      ringBacks.push(f);
      return Response.json({ entries: [{ phoneNumber: f.to, status: "Queued", sessionId: `ATVId_rb_${ringBacks.length}` }], errorMessage: "None" });
    }
    if (url.pathname === "/rec") return new Response(speechBytes(url.searchParams.get("say") ?? ""), { headers: { "Content-Type": "audio/mpeg" } });
    return new Response("not found", { status: 404 });
  }),
});

// SIP registrar / proxy + caller media for the realtime scene.
const sipLog: SipMessage[] = [];
let sipContact: { ip: string; port: number } | null = null;
const registrar = await Bun.udpSocket({
  hostname: "127.0.0.1",
  socket: {
    data(sock, buf, port, addr) {
      const m = parseSip(buf.toString());
      if (!m) return;
      sipLog.push(m);
      const respond = (status: string, extra: [string, string][] = []) => {
        const via = headersAll(m, "via").map((v, i) => (i === 0 ? `${v.replace(/;rport(?!=)/, `;rport=${port}`)};received=${addr}` : v));
        sock.send(buildSip(`SIP/2.0 ${status}`, [...via.map((v): [string, string] => ["Via", v]), ["From", header(m, "from")], ["To", `${header(m, "to")};tag=at1`], ["Call-ID", header(m, "call-id")], ["CSeq", header(m, "cseq")], ...extra]), port, addr);
      };
      if (m.isRequest && m.method === "REGISTER") {
        const a = header(m, "authorization");
        if (!a) return respond("401 Unauthorized", [["WWW-Authenticate", 'Digest realm="ke.sip.africastalking.com", nonce="showcase", qop="auth"']]);
        if (!verifyDigest(a, SIP_PASSWORD, "REGISTER")) return respond("403 Forbidden");
        const cm = /<sip:[^@]+@([\d.]+):(\d+)/.exec(header(m, "contact"))!;
        sipContact = { ip: cm[1]!, port: Number(cm[2]) };
        return respond("200 OK", [["Contact", `${header(m, "contact")};expires=300`]]);
      }
      if (m.isRequest && m.method === "BYE") respond("200 OK");
    },
    error() {},
  },
});
let rtpIn = 0;
const media = await Bun.udpSocket({ hostname: "127.0.0.1", socket: { data: () => void rtpIn++, error() {} } });

// ─────────────────────────── Start the real server ───────────────────────────
// A fresh demo database each run. If another showcase still has it open (Windows locks open files),
// use a folder of our own instead of failing.
let dataDir = join(process.cwd(), "data", "showcase");
try {
  rmSync(dataDir, { recursive: true, force: true });
} catch {
  dataDir = join(process.cwd(), "data", `showcase-${PORT}-${Date.now()}`);
}
mkdirSync(dataDir, { recursive: true });
console.log(`\n${c.bold}Simu Desk — live showcase${c.reset}`);
note("Real Simu Desk server + stand-ins for Africa's Talking, the phones and Gemini (scripted, no keys needed).");
const server = Bun.spawn([process.execPath, "src/server.ts"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(PORT),
    PUBLIC_BASE_URL: BASE,
    DASHBOARD_AUTH: "off",
    SHOWCASE: "1",
    DATABASE_PATH: join(dataDir, "showcase.sqlite"),
    WEBHOOK_SECRET: "",
    AT_USERNAME: "lesom_AT",
    AT_API_KEY: "showcase",
    AT_PHONE_NUMBER: AT_NUMBER,
    DEMO_OWNER_PHONE: OWNER,
    AT_SMS_URL: `http://127.0.0.1:${at.port}/version1/messaging`,
    AT_VOICE_API_BASE: `http://127.0.0.1:${at.port}`,
    GEMINI_API_KEY: "showcase",
    GEMINI_API_BASE: `http://127.0.0.1:${gemini.port}/v1beta`,
    GEMINI_LIVE_URL: `ws://127.0.0.1:${gemini.port}/live`,
    MPESA_MODE: "demo",
    CALLBACK_DELAY_SECONDS: "6",
    CALENDAR_SYNC_MINUTES: "0",
    SIP_USERNAME: "agent1.lesom_AT@ke.sip.africastalking.com",
    SIP_PASSWORD,
    SIP_PROXY: "127.0.0.1",
    SIP_PORT: String(registrar.port),
    SIP_STUN: "",
    SIP_PUBLIC_IP: "127.0.0.1",
  },
  stdout: "ignore",
  stderr: "inherit",
});
let tunnel: Tunnel | null = null;
const shutdown = () => {
  tunnel?.stop();
  server.kill();
  gemini.stop(true);
  at.stop(true);
  registrar.close();
  media.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

for (let i = 0; i < 100; i++) {
  try {
    if ((await fetch(`${BASE}/health`)).ok) break;
  } catch {}
  await Bun.sleep(100);
}
let health: any = {};
for (let i = 0; i < 50 && !health.sip?.registered; i++) {
  health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => ({}));
  await Bun.sleep(100);
}
ok(`Server running on ${BASE} · SIP phone ${health.sip?.registered ? "registered" : "not registered"} (${health.sip?.address ?? "-"})`);
console.log(`\n   ${c.bold}👉 Open ${BASE}/dashboard${c.reset}  ${c.dim}(watch it update live)${c.reset}`);
const PASSWORD = process.env.DASHBOARD_PASSWORD || "simu-desk";
if (TUNNEL) {
  const ngrok = wantsNgrok(args);
  note(`Opening a public address with ${ngrok ? "ngrok" : process.env.TUNNEL_TOKEN ? "your Cloudflare named tunnel" : "a cloudflared quick tunnel"}…`);
  try {
    trace("tunnel starting");
    tunnel = await startTunnel(PORT, ngrok, dataDir);
    trace(`tunnel up ${tunnel.url}`);
    // The server keeps calling the stand-ins on localhost; the dashboard shows the public address in its links.
    await fetch(`${BASE}/debug/public-url`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: tunnel.url }) }).catch(() => {});
    console.log(`\n   ${c.bold}🌍 Public: ${tunnel.url}/dashboard${c.reset}  ${c.dim}(a new address can take a minute to start answering; checked after the scenes)${c.reset}`);
    note(`Anyone with the link signs in as "owner", password "${PASSWORD}"${PASSWORD === "simu-desk" ? " (the default: set DASHBOARD_PASSWORD in .env to change it)" : ""}.`);
    note("On this laptop, localhost needs no password. Open the public link on your phone or share it with the judges.");
  } catch (e) {
    console.log(`\n   ${c.yellow}⚠ No public address: ${e instanceof TunnelError ? e.message : String(e)}${c.reset}`);
    if (!(e instanceof TunnelError)) note(INSTALL_HELP);
    note("The showcase carries on locally.");
  }
}
if (OPEN) {
  const url = `${BASE}/dashboard`;
  const cmd = process.platform === "win32" ? [process.env.ComSpec ?? "C:\\Windows\\System32\\cmd.exe", "/c", "start", "", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  try {
    Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" });
  } catch {}
}
await sleep(6000);

// ─────────────────────────── Helpers that act like Africa's Talking ───────────────────────────
const post = async (path: string, fields: Record<string, string>) => {
  const t = performance.now();
  trace(`showcase → server ${path}`);
  const r = await (await fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) })).text();
  trace(`showcase ← server ${path} ${Math.round(performance.now() - t)}ms`);
  return r;
};
const unxml = (s: string) => s.replace(/&amp;/g, "&").replace(/&apos;/g, "'").replace(/&quot;/g, '"');
const redirectOf = (xml: string) => unxml(/<Redirect>([^<]+)<\/Redirect>/.exec(xml)?.[1] ?? "");
const confirmOf = (xml: string) => unxml(/<GetDigits[^>]*callbackUrl="([^"]+)"/.exec(xml)?.[1] ?? "");
/** One guest turn over AT voice XML: record → (filler + redirect) → answer. */
async function guestTurn(call: Record<string, string>, text: string): Promise<string> {
  say("Guest:", text, c.yellow);
  const t = await post("/voice/africastalking/turn", { ...call, recordingUrl: `http://127.0.0.1:${at.port}/rec?say=${encodeURIComponent(text)}` });
  const r = redirectOf(t);
  const xml = r ? await fetch(r, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(call) }).then((x) => x.text()) : t;
  await showAgent(call.sessionId!);
  return xml;
}
const seen = new Map<string, number>();
/** Print what the agent (and the booking tools) did since last time, from the transcript the server stored. */
async function showAgent(sessionId: string) {
  const res = await fetch(`${BASE}/debug/transcript/${encodeURIComponent(sessionId)}`).catch(() => null);
  if (!res?.ok) return;
  const lines: { role: string; text: string }[] = await res.json();
  for (const l of lines.slice(seen.get(sessionId) ?? 0)) {
    if (l.role === "agent") say("Simu Desk:", l.text, c.cyan);
    else if (l.role === "system") note(`⚙ ${l.text.slice(0, 110)}`);
  }
  seen.set(sessionId, lines.length);
}

// ═══════════════════════════ Scene 1: turn-based call ═══════════════════════════
trace("SCENE 1 start");
scene("1/6", "A guest calls the lodge (turn-based voice over Africa's Talking)");
note("Brian dials the lodge number. AT posts the call to Simu Desk; Simu Desk answers with voice XML.");
{
  const call = { sessionId: "ATVId_showcase_1", direction: "Inbound", callerNumber: "+254712345678", destinationNumber: AT_NUMBER, isActive: "1" };
  await fetch(`${BASE}/debug/realtime/off`, { method: "POST" });
  await post("/voice/africastalking", call);
  await showAgent(call.sessionId);
  await sleep(2500);
  await guestTurn(call, "Habari! Mna chumba wikendi hii kwa watu wawili?");
  await sleep(3000);
  const holdXml = await guestTurn(call, "Nataka Garden Cottage. Jina langu ni Brian Mwangi.");
  await sleep(2500);
  const confirmUrl = confirmOf(holdXml);
  if (confirmUrl) {
    say("Guest:", "(presses 1 on the keypad)", c.yellow);
    await fetch(confirmUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...call, dtmfDigits: "1" }) });
    await showAgent(call.sessionId);
    ok("Booking confirmed → M-Pesa deposit requested → SMS to guest and owner");
  }
  await sleep(7000);
  ok("Deposit paid (demo M-Pesa) — see the dashboard");
  await guestTurn(call, "Asante sana, kwaheri!");
  await post("/voice/africastalking", { ...call, isActive: "0", durationInSeconds: "96", amount: "3.80", currencyCode: "KES" });
  await sleep(1500);
  ok("Call ended → transcript + one-line summary SMS to the owner");
  await fetch(`${BASE}/debug/realtime/on`, { method: "POST" });
}

// ═══════════════════════════ Scene 2: realtime call over SIP ═══════════════════════════
scene("2/6", "A realtime call (AT SIP → Simu Desk's built-in SIP phone → Gemini Live)");
note("Amina calls. AT dials Simu Desk's SIP phone; audio streams both ways in real time.");
{
  const call = { sessionId: "ATVId_showcase_2", direction: "Inbound", callerNumber: "+254733444555", destinationNumber: AT_NUMBER, isActive: "1" };
  const xml = await post("/voice/africastalking", call);
  note(`AT callback answered with: ${/<Dial[^>]+>/.exec(xml)?.[0] ?? xml.slice(0, 80)}`);
  const sdp = ["v=0", "o=AT 1 1 IN IP4 127.0.0.1", "s=-", "c=IN IP4 127.0.0.1", "t=0 0", `m=audio ${media.port} RTP/AVP 0 8 101`, "a=rtpmap:0 PCMU/8000", "a=rtpmap:8 PCMA/8000", "a=rtpmap:101 telephone-event/8000", ""].join("\r\n");
  const callId = "showcase-sip-1@at";
  registrar.send(
    buildSip(`INVITE sip:agent1.lesom_AT@${sipContact!.ip}:${sipContact!.port} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKshow1`],
      ["Record-Route", `<sip:127.0.0.1:${registrar.port};lr>`],
      ["From", `<sip:+254733444555@ke.sip.africastalking.com>;tag=g1`],
      ["To", `<sip:agent1.lesom_AT@ke.sip.africastalking.com>`],
      ["Call-ID", callId],
      ["CSeq", "1 INVITE"],
      ["Contact", `<sip:at@127.0.0.1:${registrar.port}>`],
      ["Content-Type", "application/sdp"],
    ], sdp),
    sipContact!.port,
    sipContact!.ip,
  );
  let okMsg: SipMessage | undefined;
  for (let i = 0; i < 80 && !okMsg; i++) {
    okMsg = sipLog.find((m) => !m.isRequest && m.status === 200 && m.method === "INVITE");
    await Bun.sleep(25);
  }
  registrar.send(buildSip(`ACK sip:agent1.lesom_AT@${sipContact!.ip}:${sipContact!.port} SIP/2.0`, [["Via", `SIP/2.0/UDP 127.0.0.1:${registrar.port};branch=z9hG4bKack1`], ["From", `<sip:+254733444555@ke.sip.africastalking.com>;tag=g1`], ["To", header(okMsg!, "to")], ["Call-ID", callId], ["CSeq", "1 ACK"]]), sipContact!.port, sipContact!.ip);
  ok("SIP: INVITE → 200 OK (G.711) → ACK. Caller audio is now streaming to the AI.");
  const port = Number(/m=audio (\d+)/.exec(okMsg!.body)?.[1]);
  let seq = 0;
  const frame = mulawEncode(new Int16Array(160).fill(800));
  const sender = setInterval(() => {
    const pkt = new Uint8Array(172);
    const v = new DataView(pkt.buffer);
    pkt[0] = 0x80;
    v.setUint16(2, ++seq);
    v.setUint32(4, seq * 160);
    v.setUint32(8, 0x5d);
    pkt.set(frame, 12);
    media.send(pkt, port, "127.0.0.1");
  }, 20);
  const printed = new Set<string>();
  for (let i = 0; i < 400 && !sipLog.some((m) => m.isRequest && m.method === "BYE"); i++) {
    const res = await fetch(`${BASE}/debug/transcript/ATVId_showcase_2`).catch(() => null);
    if (res?.ok) {
      for (const l of (await res.json()) as { role: string; text: string; at: string }[]) {
        const key = l.at + l.text;
        if (printed.has(key)) continue;
        printed.add(key);
        if (l.role === "guest") say("Guest:", l.text, c.yellow);
        else if (l.role === "agent") say("Simu Desk:", l.text, c.cyan);
        else note(`⚙ ${l.text.slice(0, 110)}`);
      }
    }
    await Bun.sleep(150);
  }
  clearInterval(sender);
  ok(`Agent said goodbye and hung up (SIP BYE). RTP packets sent to the caller: ${rtpIn}`);
  await post("/voice/africastalking", { ...call, isActive: "0", durationInSeconds: "48" });
  await sleep(2000);
}

// ═══════════════════════════ Scene 3: missed call picked up ═══════════════════════════
scene("3/6", "The owner misses a call → the network forwards it → Simu Desk picks up");
note("Chao calls Wanjiku's own phone. She doesn't answer; after 20 s it forwards to the Simu Desk number.");
{
  // Use the turn-based voice for this call so you can follow each turn in the terminal.
  await fetch(`${BASE}/debug/realtime/off`, { method: "POST" });
  const call2 = { sessionId: "ATVId_showcase_3", direction: "Inbound", callerNumber: "+254799000111", destinationNumber: AT_NUMBER, isActive: "1" };
  await post("/voice/africastalking", call2);
  await showAgent(call2.sessionId);
  await sleep(2500);
  await guestTurn(call2, "Oh, hello. Is breakfast included?");
  await sleep(2500);
  await guestTurn(call2, "And how do I get there from Naivasha town?");
  await sleep(2500);
  await guestTurn(call2, "Asante, that's all. Kwaheri!");
  await post("/voice/africastalking", { ...call2, isActive: "0", durationInSeconds: "61" });
  await fetch(`${BASE}/debug/realtime/on`, { method: "POST" });
  await sleep(1500);
  ok("Owner gets the call summary by SMS: “Simu Desk call from +254799000111: …”");
}

// ═══════════════════════════ Scene 4: ring-back ═══════════════════════════
scene("4/6", "A guest hangs up before speaking → automatic ring-back");
{
  const call = { sessionId: "ATVId_showcase_4", direction: "Inbound", callerNumber: "+254788000333", destinationNumber: AT_NUMBER, isActive: "1" };
  await fetch(`${BASE}/debug/realtime/off`, { method: "POST" });
  await post("/voice/africastalking", call);
  say("Guest:", "(hangs up after 3 seconds)", c.yellow);
  await post("/voice/africastalking", { ...call, isActive: "0", durationInSeconds: "3" });
  note("Simu Desk schedules a ring-back (6 s in this showcase, 45 s by default)…");
  for (let i = 0; i < 250 && !ringBacks.some((r) => r.to === "+254788000333"); i++) await Bun.sleep(100);
  const rb = ringBacks.find((r) => r.to === "+254788000333");
  ok(`Ring-back placed through the AT voice API: from ${rb?.from} to ${rb?.to}`);
  await sleep(1500);
  const back = { sessionId: "ATVId_rb_1", direction: "Outbound", callerNumber: AT_NUMBER, destinationNumber: "+254788000333", clientRequestId: rb?.clientRequestId ?? "", isActive: "1" };
  say("Guest:", "(answers the ring-back)", c.yellow);
  await post("/voice/africastalking", back);
  await showAgent(back.sessionId);
  await sleep(2500);
  await guestTurn(back, "Yes! I wanted a room for tonight, one person.");
  await sleep(2500);
  await guestTurn(back, "Asante, nitapiga tena baadaye. Kwaheri!");
  await post("/voice/africastalking", { ...back, isActive: "0", durationInSeconds: "40" });
  await fetch(`${BASE}/debug/realtime/on`, { method: "POST" });
  ok("Missed call recovered — see “Missed calls” on the Today page");
  await sleep(2000);
}

// ═══════════════════════════ Scene 5: owner USSD ═══════════════════════════
scene("5/6", "The owner manages the lodge from any phone (USSD)");
{
  const ussd = (text: string) => post("/ussd", { sessionId: "u-show", serviceCode: "*384*1234#", phoneNumber: OWNER, text });
  const show = (s: string) => s.split("\n").forEach((l, i) => say(i === 0 ? "USSD:" : "     ", l, c.green));
  say("Owner:", "dials *384*1234#", c.yellow);
  show(await ussd(""));
  await sleep(2500);
  say("Owner:", "1 (Tonight's rooms)", c.yellow);
  show(await ussd("1"));
  await sleep(2500);
  say("Owner:", "3 → 1 → 3 → 1 (close the Family Banda tonight)", c.yellow);
  show(await ussd("3*1*3*1"));
  await sleep(2000);
}

// ═══════════════════════════ Scene 6: what the owner received ═══════════════════════════
scene("6/6", "SMS the guests and the owner received (sent through the AT SMS API)");
for (const m of smsOut) console.log(`   ${c.dim}→ ${m.to}${c.reset}  ${m.message.slice(0, 150)}${m.message.length > 150 ? "…" : ""}`);

console.log(`\n${c.bold}${c.green}✔ Showcase complete.${c.reset} The server is still running — explore:`);
console.log(`   • ${BASE}/dashboard               Today: what needs you, tonight's rooms, latest calls`);
console.log(`   • ${BASE}/dashboard/calendar      two weeks of availability; close rooms, add bookings`);
console.log(`   • ${BASE}/dashboard/calls/1       a full conversation with summary and booking`);
console.log(`   • ${BASE}/dashboard/console       chat with the stand-in AI yourself`);
console.log(`   • ${BASE}/dashboard/receptionist  greeting, hand-over rules, missed-call codes`);
if (tunnel) {
  // Checked only now, so the scenes never compete with lookups of a brand-new address.
  const live = await reachable(tunnel.url, 10);
  console.log(`\n   🌍 Same pages on the internet: ${c.bold}${tunnel.url}/dashboard${c.reset}  ${c.dim}(owner / ${PASSWORD})${c.reset}  ${live ? `${c.green}✔ reachable${c.reset}` : `${c.yellow}not answering from here yet: try it on your phone${c.reset}`}`);
}
console.log(`\n   ${c.dim}For the real AI and real phone calls: fill in .env, run \`bun run tunnel\` and follow docs/03 → docs/05.${c.reset}`);
console.log(`   Press Ctrl+C to stop.\n`);
if (args.includes("--exit")) shutdown();
await new Promise(() => {});
