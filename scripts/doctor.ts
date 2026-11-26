// Simu Desk doctor: checks every real dependency with YOUR credentials, end to end.
//
//   bun run doctor                    → check Gemini (agent, TTS, Live), Africa's Talking, public URL, SIP, STUN, M-Pesa
//   bun run doctor --call +2547XXXXXXXX → also has Africa's Talking ring that phone from your AT number;
//                                       answer it and you are talking to Simu Desk (server must be running).
import { config } from "../src/config";
import { generateWithFallback, modelChain, textOf, firstContent } from "../src/ai/gemini";
import { synthesize } from "../src/ai/tts";
import { RtpSession } from "../src/voice/sip/rtp";
import { SipUserAgent } from "../src/voice/sip/ua";
import { normalizePhone } from "../src/lib/util";

type Result = { name: string; ok: boolean | "warn"; detail: string; fix?: string };
const results: Result[] = [];
const add = (r: Result) => {
  results.push(r);
  const icon = r.ok === true ? "✅" : r.ok === "warn" ? "⚠️ " : "❌";
  console.log(`${icon} ${r.name} — ${r.detail}${r.ok !== true && r.fix ? `\n     → ${r.fix}` : ""}`);
};
const timed = async <T>(p: Promise<T>, ms: number, label: string): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${label} timed out after ${ms / 1000}s`)), ms))]);

const args = process.argv.slice(2);
const callTo = args.includes("--call") ? normalizePhone(args[args.indexOf("--call") + 1]) : "";

console.log("\nSimu Desk doctor\n────────────────");

// ── 1. Required settings ──
const missing = [
  ["PUBLIC_BASE_URL", config.publicBaseUrl.startsWith("https://")],
  ["GEMINI_API_KEY", !!config.ai.geminiApiKey],
  ["AT_USERNAME", config.at.username !== "sandbox"],
  ["AT_API_KEY", !!config.at.apiKey],
  ["AT_PHONE_NUMBER", !!config.at.phoneNumber],
].filter(([, ok]) => !ok).map(([k]) => k);
add({
  name: "Settings (.env)",
  ok: missing.length ? false : true,
  detail: missing.length ? `missing or placeholder: ${missing.join(", ")}` : "all required values present",
  fix: "Fill these in .env (see docs/03-run-and-connect.md), then re-run.",
});
if (!(config.sip.username && config.sip.password))
  add({
    name: "Realtime voice (SIP)",
    ok: "warn",
    detail: "SIP_USERNAME / SIP_PASSWORD not set — calls will use turn-based voice",
    fix: "Add your AT SIP phone credentials (docs/02-accounts-and-keys.md §2.5) for full realtime conversation.",
  });

// ── 2. Gemini ──
if (config.ai.geminiApiKey) {
  try {
    const res = await timed(
      generateWithFallback("agent", {
        contents: [{ role: "user", parts: [{ text: "Reply with the single word: sawa" }] }],
        generationConfig: { maxOutputTokens: 20, thinkingConfig: { thinkingBudget: 0 } },
      }),
      30_000,
      "agent model",
    );
    add({ name: "Gemini agent model", ok: true, detail: `${modelChain("agent")[0]} replied "${textOf(firstContent(res)).slice(0, 30)}"` });
  } catch (e) {
    add({ name: "Gemini agent model", ok: false, detail: String((e as Error).message), fix: "Check GEMINI_API_KEY, or set GEMINI_AGENT_MODEL to a model your key can use." });
  }
  try {
    const id = await timed(synthesize("Karibu Simu Desk."), 30_000, "TTS");
    add(
      id
        ? { name: "Gemini voice (TTS)", ok: true, detail: `${modelChain("tts")[0]} rendered speech (${id})` }
        : { name: "Gemini voice (TTS)", ok: "warn", detail: "TTS unavailable — turn-based calls will use AT <Say> (English voice)", fix: "Set GEMINI_TTS_MODEL to a TTS model your key can use, or VOICE_TTS=say." },
    );
  } catch (e) {
    add({ name: "Gemini voice (TTS)", ok: "warn", detail: String((e as Error).message) });
  }
  // Live API: connect and wait for setupComplete, trying fallbacks.
  const liveModels = [...new Set([config.ai.liveModel, ...config.ai.fallbacks.live])];
  let liveOk = "";
  let liveErr = "";
  for (const model of liveModels) {
    const r = await new Promise<string>((resolve) => {
      const ws = new WebSocket(
        `${process.env.GEMINI_LIVE_URL || "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"}?key=${encodeURIComponent(config.ai.geminiApiKey)}`,
      );
      const t = setTimeout(() => {
        ws.close();
        resolve("timeout");
      }, 12_000);
      ws.onopen = () =>
        ws.send(JSON.stringify({ setup: { model: `models/${model}`, generationConfig: { responseModalities: ["AUDIO"] } } }));
      ws.onmessage = (ev) => {
        const raw = typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer);
        if (raw.includes("setupComplete")) {
          clearTimeout(t);
          ws.close();
          resolve("ok");
        }
      };
      ws.onclose = (ev) => {
        clearTimeout(t);
        resolve(`closed ${ev.code} ${ev.reason}`);
      };
    });
    if (r === "ok") {
      liveOk = model;
      break;
    }
    liveErr += `${model}: ${r}; `;
  }
  add(
    liveOk
      ? { name: "Gemini Live (realtime voice)", ok: true, detail: `${liveOk} session opened` }
      : { name: "Gemini Live (realtime voice)", ok: false, detail: liveErr, fix: "Set GEMINI_LIVE_MODEL to a Live model your key can use (see ai.google.dev/gemini-api/docs/models)." },
  );
} else add({ name: "Gemini", ok: false, detail: "skipped (no GEMINI_API_KEY)" });

// ── 3. Africa's Talking account ──
if (config.at.apiKey) {
  try {
    const base = config.at.userApiBase || (config.at.sandbox ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com");
    const res = await fetch(`${base}/version1/user?username=${encodeURIComponent(config.at.username)}`, {
      headers: { apiKey: config.at.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    const body: any = await res.json().catch(() => ({}));
    const balance = String(body?.UserData?.balance ?? "");
    const amount = Number(balance.replace(/[^\d.-]/g, ""));
    if (!res.ok || !balance) add({ name: "Africa's Talking account", ok: false, detail: `HTTP ${res.status} ${JSON.stringify(body).slice(0, 120)}`, fix: "Check AT_USERNAME (lesom_AT) and AT_API_KEY (generate one in the AT dashboard → Settings → API key)." });
    else add({ name: "Africa's Talking account", ok: amount > 0 ? true : "warn", detail: `${config.at.username}, balance ${balance}`, fix: "Top up the AT wallet — calls fail with a zero balance." });
  } catch (e) {
    add({ name: "Africa's Talking account", ok: false, detail: String((e as Error).message) });
  }
}

// ── 4. Public URL (what AT calls back) ──
let serverSip: any = null;
let serverUp = false;
try {
  const res = await fetch(`${config.publicBaseUrl}/health`, { signal: AbortSignal.timeout(10_000) });
  const body: any = await res.json();
  serverUp = !!body.ok;
  serverSip = body.sip;
  add({ name: "Public URL → Simu Desk", ok: serverUp, detail: `${config.publicBaseUrl}/health → ${res.status}` });
} catch (e) {
  // Server may simply not be running; try localhost for SIP status.
  add({ name: "Public URL → Simu Desk", ok: false, detail: `${config.publicBaseUrl} unreachable (${(e as Error).message})`, fix: "Start `bun run dev` and your tunnel (cloudflared/ngrok); PUBLIC_BASE_URL must be the tunnel's https URL." });
  try {
    const res = await fetch(`http://localhost:${config.port}/health`, { signal: AbortSignal.timeout(3000) });
    const body: any = await res.json();
    serverUp = !!body.ok;
    serverSip = body.sip;
  } catch {}
}

// ── 5. SIP registration ──
if (config.sip.username && config.sip.password) {
  if (serverUp && serverSip) {
    add({
      name: "SIP phone (running server)",
      ok: !!serverSip.registered,
      detail: serverSip.registered ? `registered as ${serverSip.address}` : `not registered: ${serverSip.lastError || "connecting"}`,
      fix: "Check SIP_USERNAME/SIP_PASSWORD/SIP_DOMAIN against AT dashboard → Voice → SIP phones; allow Bun through Windows Firewall.",
    });
  } else {
    // Server not running: register briefly, then unregister so nothing is left behind.
    const ua = new SipUserAgent({
      username: config.sip.username,
      password: config.sip.password,
      domain: config.sip.domain,
      proxy: config.sip.proxy || config.sip.domain,
      port: config.sip.port,
      localPort: 0,
      publicIp: config.sip.publicIp || undefined,
      stun: config.sip.stun || undefined,
      expires: 60,
    });
    try {
      await timed(ua.start(), 20_000, "SIP register");
      add({
        name: "SIP phone registration",
        ok: ua.status.registered,
        detail: ua.status.registered ? `registered ${ua.address} (contact ${ua.status.contact})` : ua.status.lastError,
        fix: "Check SIP_USERNAME/SIP_PASSWORD/SIP_DOMAIN in the AT dashboard → Voice → SIP phones; test the same account in Zoiper.",
      });
      if (ua.status.registered) await ua.unregister();
    } catch (e) {
      add({ name: "SIP phone registration", ok: false, detail: String((e as Error).message) });
    } finally {
      ua.stop();
    }
  }
}

// ── 6. NAT / media (STUN) ──
if (config.sip.stun) {
  const rtp = await RtpSession.create();
  const [host, port] = config.sip.stun.split(":");
  const mapped = await rtp.stun(host!, Number(port ?? 3478), 3000).catch(() => null);
  rtp.close();
  add(
    mapped
      ? { name: "Media path (STUN)", ok: true, detail: `public media address ${mapped.ip}:${mapped.port}` }
      : { name: "Media path (STUN)", ok: "warn", detail: "STUN unreachable — UDP may be blocked on this network", fix: "Try another network (phone hotspot) or set SIP_PUBLIC_IP on a server." },
  );
}

// ── 7. M-Pesa ──
if (config.mpesa.mode === "daraja") {
  try {
    const auth = Buffer.from(`${config.mpesa.consumerKey}:${config.mpesa.consumerSecret}`).toString("base64");
    const res = await fetch(`${config.mpesa.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(10_000) });
    add({ name: "M-Pesa (Daraja)", ok: res.ok, detail: `${config.mpesa.environment} auth → HTTP ${res.status}`, fix: "Check MPESA_CONSUMER_KEY / MPESA_CONSUMER_SECRET." });
  } catch (e) {
    add({ name: "M-Pesa (Daraja)", ok: false, detail: String((e as Error).message) });
  }
} else add({ name: "M-Pesa", ok: "warn", detail: "demo mode — deposits are simulated and labelled 'demo paid'" });

// ── 8. Live test call ──
if (callTo) {
  if (!serverUp) add({ name: "Test call", ok: false, detail: "server not reachable — start `bun run dev` first" });
  else {
    const res = await fetch(`${config.at.voiceApiBase}/call`, {
      method: "POST",
      headers: { apiKey: config.at.apiKey, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ username: config.at.username, from: normalizePhone(config.at.phoneNumber), to: callTo }),
      signal: AbortSignal.timeout(15_000),
    });
    const body: any = await res.json().catch(() => ({}));
    const entry = body?.entries?.[0];
    const ok = res.ok && /queued|success/i.test(String(entry?.status ?? body?.errorMessage ?? ""));
    add({
      name: "Test call",
      ok,
      detail: ok ? `AT is ringing ${callTo} from ${config.at.phoneNumber} — answer and talk to Simu Desk` : `HTTP ${res.status} ${JSON.stringify(body).slice(0, 160)}`,
      fix: "Make sure the number's callback URL in the AT dashboard is the Voice link from Settings → Links for your phone provider.",
    });
  }
}

const failed = results.filter((r) => r.ok === false).length;
console.log(`\n${failed ? `❌ ${failed} problem(s) to fix` : "✅ Ready for a live call"}${callTo ? "" : "  (tip: bun run doctor --call +2547XXXXXXXX)"}\n`);
process.exit(failed ? 1 : 0);
