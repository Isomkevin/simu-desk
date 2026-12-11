import { loadServerKeys } from "./ai/keys";
import { startBalanceChecks } from "./ai/balances";
import { hasGeminiKey } from "./ai/keys";
import { startConsoleLink } from "./consolelink";
import { app } from "./app";
import { config } from "./config";
import { properties } from "./repo";
import { seedDemo } from "./seed";
import { prewarmVoice } from "./voice/callflow";
import { realtimeHandlers, type RealtimeData } from "./voice/realtime";
import { expireStaleHolds } from "./booking";
import { startSipPhone } from "./voice/sip/ua";
import { startWhatsappSipWhenReady } from "./voice/whatsapp/server";
import { resumeDepositWatch } from "./flows";
import { startCallbackWorker } from "./callbacks";
import { startCalendarSync } from "./integrations/calendar";
import { log } from "./lib/util";

if (!properties.all().length && process.env.SEED_DEMO !== "false") {
  seedDemo();
  log.info("Seeded demo lodge: Kijani Lakeview Cottages");
}

const server = Bun.serve<RealtimeData>({
  port: config.port,
  hostname: config.host,
  idleTimeout: 60,
  fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === "/voice-test") {
      // Dashboard "Talk to it": authorised by a one-time token from /dashboard/voice/token (behind the dashboard login).
      const ok = srv.upgrade(req, { data: { provider: "voice-test", query: Object.fromEntries(url.searchParams) } });
      return ok ? undefined : new Response("WebSocket upgrade required", { status: 426 });
    }
    if (url.pathname === "/web-call") {
      // Burn the Chat phone emulator: authorised by a one-time token from /dashboard/burn/call (behind the login).
      const ok = srv.upgrade(req, { data: { provider: "web-call", query: Object.fromEntries(url.searchParams) } });
      return ok ? undefined : new Response("WebSocket upgrade required", { status: 426 });
    }
    if (url.pathname === "/copilot") {
      // Co-Pilot mode: authorised by a token from /dashboard/burn/copilot (behind the login)
      const ok = srv.upgrade(req, { data: { provider: "copilot", query: Object.fromEntries(url.searchParams) } });
      return ok ? undefined : new Response("WebSocket upgrade required", { status: 426 });
    }
    if (url.pathname.startsWith("/realtime/")) {
      if (config.webhookSecret && url.searchParams.get("key") !== config.webhookSecret) return new Response("forbidden", { status: 403 });
      const provider = url.pathname.split("/")[2] || "stream";
      const ok = srv.upgrade(req, { data: { provider, query: Object.fromEntries(url.searchParams) } });
      return ok ? undefined : new Response("WebSocket upgrade required", { status: 426 });
    }
    return app.fetch(req, srv);
  },
  websocket: { ...realtimeHandlers, maxPayloadLength: 1 << 20 },
});

setInterval(() => expireStaleHolds(), 60_000);
startCallbackWorker();
startConsoleLink();
startCalendarSync();
prewarmVoice().catch(() => {});
startWhatsappSipWhenReady();
// AI keys added in the admin panel, and the balances we can read (Africa's Talking credit, ElevenLabs characters).
await loadServerKeys();
startBalanceChecks();
const watched = resumeDepositWatch();
if (watched) log.info(`Watching ${watched} mobile-money deposit request(s) left pending before the restart`);
startSipPhone().then((ua) => {
  if (!ua) log.info("SIP phone not configured (SIP_USERNAME/SIP_PASSWORD) — calls use the turn-based voice flow.");
});

log.info(`Simu Desk listening on :${server.port} — dashboard ${config.publicBaseUrl}/dashboard (user "owner")`);
if (config.adminPassword && config.adminPassword === config.dashboardPassword)
  log.warn("ADMIN_PASSWORD is the same as DASHBOARD_PASSWORD: lodge owners could open the admin panel. Use a different one.");
if (!hasGeminiKey()) log.warn("GEMINI_API_KEY is not set — call summaries and the turn-by-turn voice flow need it; realtime calls use the voice brains under Connections.");
if (!config.at.apiKey) log.warn("AT_API_KEY is not set — SMS will be logged but not sent.");
