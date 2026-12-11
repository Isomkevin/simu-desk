// HTTP routes. Exported separately from server.ts so tests can call app.fetch() directly.
import { createHmac, timingSafeEqual } from "node:crypto";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { adminLoginPage } from "./web/ui";
import { reviewRoutes } from "./web/pages/review";
import { Hono } from "hono";
import { fromInternet, isLocalUrl, requestOrigin } from "./lib/origin";
import { basicAuth } from "hono/basic-auth";
import { existsSync } from "node:fs";
import { config } from "./config";
import { readBody, normalizeVoiceEvent, type VoiceProvider } from "./voice/inbound";
import { handleVoice } from "./voice/callflow";
import { streamActions, verifySautikitSignature, wantsStream } from "./voice/sautikit";
import { handleUssd } from "./channels/ussd";
import { parseStkCallback } from "./payments/mpesa";
import { checkDeposit, handlePaymentResult } from "./flows";
import { bookingByCheckoutId as getBookingByCheckout, getBookingByRef } from "./booking";
import { kindOfCheckout } from "./payments/mobilemoney";
import { connectionByWebhookId, inboundMessages, validSignature } from "./channels/whatsapp";
import { handleWhatsappInbound } from "./channels/whatsapp-inbound";
import { connections } from "./connections";
import { mediaPath } from "./ai/tts";
import { getSession, openingLine, runTurn } from "./ai/agent";
import { calls, properties, roomTypes } from "./repo";
import { log, normalizePhone } from "./lib/util";
import { dashboardRoutes } from "./web/dashboard";
import { burnRoutes } from "./burn/routes";
import { translateDashboard } from "./i18n/owner";
import { registerPwa } from "./web/pwa";
import { setRealtimeEnabled, sipStatus } from "./voice/sip/ua";
import { buildIcs, propertyForToken } from "./integrations/calendar";
import { handleVapiMessage, verifyHook } from "./voice/handoff/vapi";
import { adminRoutes } from "./web/pages/admin";
import { openApiFor, runToolApi, toolApiAuth } from "./voice/handoff/toolapi";

export const app = new Hono();

// ── Webhook guard: when WEBHOOK_SECRET is set, provider callbacks must carry ?key=<secret> ──
const requireWebhookKey = async (c: any, next: () => Promise<void>) => {
  if (config.webhookSecret && c.req.query("key") !== config.webhookSecret) return c.text("forbidden", 403);
  await next();
};

// Marketplace instances get their own URL that we can't know in advance: learn it from the first public request.
// The same applies when PUBLIC_BASE_URL was left at localhost but the server is reached through a tunnel.
// (The showcase keeps calling its stand-ins on localhost, so there the public address is only shown.)
app.use("*", async (c, next) => {
  if (fromInternet(c)) {
    const origin = requestOrigin(c);
    if (process.env.SHOWCASE === "1") {
      if (!config.advertisedBaseUrl && isLocalUrl(config.publicBaseUrl)) config.advertisedBaseUrl = origin;
    } else if (config.publicBaseUrlAuto || isLocalUrl(config.publicBaseUrl)) {
      config.publicBaseUrl = origin;
      config.publicBaseUrlAuto = false;
      log.info(`Public URL detected: ${config.publicBaseUrl}`);
    }
  }
  await next();
});

// Local showcase helpers (`bun run showcase`): only mounted when SHOWCASE=1 on a localhost URL, and never
// answered for requests that come in through a tunnel (`bun run showcase --tunnel`).
if (process.env.SHOWCASE === "1" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.publicBaseUrl)) {
  app.use("/debug/*", async (c, next) => (fromInternet(c) ? c.text("Simu Desk: not found", 404) : next()));
  app.get("/debug/transcript/:session", (c) => {
    const call = calls.bySession(c.req.param("session"));
    return call ? c.json(calls.transcript(call)) : c.json([], 404);
  });
  app.post("/debug/public-url", async (c) => {
    const url = String((await c.req.json().catch(() => ({})))?.url ?? "");
    if (/^https:\/\/[\w.-]+$/.test(url)) config.advertisedBaseUrl = url;
    return c.json({ ok: true, advertised: config.advertisedBaseUrl });
  });
  app.post("/debug/realtime/:state", (c) => {
    setRealtimeEnabled(c.req.param("state") === "on");
    return c.json({ ok: true });
  });
}

app.get("/health", (c) => {
  const sip = sipStatus();
  return c.json({ ok: true, service: "simu-desk", properties: properties.all().length, sip: sip ? { registered: sip.registered, address: sip.address, activeCalls: sip.activeCalls, lastError: sip.lastError } : null });
});

// ── Voice: Africa's Talking (primary) and SautiKit (optional), same flow ──
app.post("/voice/:provider/:kind?", requireWebhookKey, async (c) => {
  const provider = (c.req.param("provider") === "sautikit" ? "sautikit" : "africastalking") as VoiceProvider;
  if (provider === "sautikit" && !config.sautikit.enabled) return c.text("SautiKit is not enabled", 404);
  const kind = c.req.param("kind") ?? "call";
  let req = c.req.raw;
  if (provider === "sautikit" && process.env.SAUTIKIT_WEBHOOK_SECRET) {
    const raw = await req.clone().text();
    if (!verifySautikitSignature(raw, req.headers.get("x-sautikit-signature"))) return c.text("bad signature", 401);
  }
  const body = await readBody(req);
  const ev = normalizeVoiceEvent(provider, body);
  if (wantsStream(ev)) {
    const prop = properties.forNumber(ev.destination);
    if (prop) calls.start(ev.sessionId, prop.id, ev.caller, "sautikit", "realtime");
    return c.json(streamActions(ev));
  }
  try {
    const xml = await handleVoice(kind, ev, c.req.query());
    return c.body(xml, 200, { "Content-Type": "application/xml" });
  } catch (err) {
    log.error("voice handler failed", err);
    return c.body(
      `<?xml version="1.0" encoding="UTF-8"?><Response><Say>Sorry, we are having a technical problem. Please call again in a few minutes.</Say></Response>`,
      200,
      { "Content-Type": "application/xml" },
    );
  }
});

// Voice events callback (AT "events callback URL"): just acknowledge; call end is handled on isActive=0.
app.post("/voice-events", requireWebhookKey, async (c) => {
  const ev = normalizeVoiceEvent("africastalking", await readBody(c.req.raw));
  if (!ev.isActive && ev.sessionId && calls.bySession(ev.sessionId)) calls.end(ev.sessionId, { duration: ev.durationSeconds, cost: ev.cost });
  return c.text("ok");
});

// ── Owner USSD ──
app.post("/ussd", requireWebhookKey, async (c) => {
  const body = await readBody(c.req.raw);
  const reply = handleUssd({ phoneNumber: body.phoneNumber ?? "", text: body.text ?? "" });
  return c.text(reply);
});

// ── M-Pesa STK callback ──
app.post("/payments/mpesa/callback", requireWebhookKey, async (c) => {
  const payload = await c.req.json().catch(() => null);
  const cb = parseStkCallback(payload);
  if (cb) await handlePaymentResult(cb);
  return c.json({ ResultCode: 0, ResultDesc: "Accepted" });
});

// ── MTN MoMo / Airtel Money callbacks. Never trusted: they only make Simu Desk ask the operator itself. ──
const momoCallback = async (c: any) => {
  const body = await c.req.json().catch(() => ({}));
  const b = body?.externalId ? getBookingByRef(String(body.externalId)) : null;
  if (b?.mpesa_checkout_id && kindOfCheckout(b.mpesa_checkout_id) === "mtn_momo")
    checkDeposit(b.mpesa_checkout_id).catch((e) => log.warn(`MoMo callback check: ${(e as Error).message}`));
  return c.body(null, 200);
};
app.put("/payments/momo/callback", requireWebhookKey, momoCallback);
app.post("/payments/momo/callback", requireWebhookKey, momoCallback);
app.post("/payments/airtel/callback", requireWebhookKey, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const id = String(body?.transaction?.id ?? "");
  if (/^[\w-]{1,64}$/.test(id)) checkDeposit(`airtel:${id}`).catch((e) => log.warn(`Airtel callback check: ${(e as Error).message}`));
  return c.json({ status: "ok" });
});

// ── Payment gateways. Also only a nudge: Simu Desk asks the gateway for the payment's status itself. ──
// Paypack pings the address with HEAD before each delivery.
app.get("/payments/paypack/callback", requireWebhookKey, (c) => c.body(null, 200)); // Hono answers HEAD from GET
app.post("/payments/paypack/callback", requireWebhookKey, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const ref = String(body?.data?.ref ?? "");
  if (/^[\w-]{1,64}$/.test(ref)) checkDeposit(`paypack:${ref}`).catch((e) => log.warn(`Paypack callback check: ${(e as Error).message}`));
  return c.json({ ok: true });
});
app.post("/payments/irembopay/callback", requireWebhookKey, async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const inv = String(body?.data?.invoiceNumber ?? "");
  if (/^[\w-]{1,64}$/.test(inv))
    for (const id of [`irembo:${inv}`, `irembolink:${inv}`])
      if (getBookingByCheckout(id)) checkDeposit(id).catch((e) => log.warn(`IremboPay callback check: ${(e as Error).message}`));
  return c.json({ success: true });
});

// ── WhatsApp webhook, one address per connected lodge (Meta app → WhatsApp → Configuration) ──
app.get("/webhooks/whatsapp/:id", async (c) => {
  const conn = connectionByWebhookId(c.req.param("id"));
  if (!conn) return c.text("Not found", 404);
  const secrets = (await connections.withSecrets(conn.propertyId, "whatsapp"))?.secrets ?? {};
  if (c.req.query("hub.mode") !== "subscribe" || !secrets.verifyToken || c.req.query("hub.verify_token") !== secrets.verifyToken) return c.text("Forbidden", 403);
  connections.setSetting(conn.propertyId, "whatsapp", "webhookVerifiedAt", new Date().toISOString());
  log.info(`WhatsApp webhook verified for lodge ${conn.propertyId}`);
  return c.text(c.req.query("hub.challenge") ?? "");
});
app.post("/webhooks/whatsapp/:id", async (c) => {
  const conn = connectionByWebhookId(c.req.param("id"));
  if (!conn) return c.text("Not found", 404);
  const raw = await c.req.text();
  const secrets = (await connections.withSecrets(conn.propertyId, "whatsapp"))?.secrets ?? {};
  // Without the app secret nothing from this address can be trusted, so nothing is acted on.
  if (!validSignature(secrets.appSecret ?? "", raw, c.req.header("x-hub-signature-256"))) {
    log.warn(`WhatsApp webhook for lodge ${conn.propertyId}: bad or missing signature, ignored`);
    return c.text("Forbidden", 403);
  }
  let payload: unknown = null;
  try {
    payload = JSON.parse(raw);
  } catch {}
  const msgs = inboundMessages(payload, conn.settings.phoneNumberId ?? "");
  if (msgs.length) handleWhatsappInbound(conn.propertyId, msgs).catch((e) => log.error("WhatsApp webhook", e));
  return c.text("OK");
});

// ── Generated speech for <Play> ──
// Vapi hand-off: per-lodge key (made when the owner set up Vapi) in the URL or in X-Vapi-Secret.
app.post("/hooks/vapi", async (c) => {
  const property = verifyHook(c.req.query("p") ?? "", c.req.query("key") ?? "", c.req.header("x-vapi-secret") ?? "");
  if (!property) return c.json({ error: "forbidden" }, 403);
  const body = await c.req.json().catch(() => ({}));
  return c.json(await handleVapiMessage(property, body));
});

// Tool API for other voice platforms (see src/voice/handoff/toolapi.ts).
app.get("/api/tools/:slug/openapi.json", (c) => {
  const p = properties.bySlug(c.req.param("slug"));
  return p ? c.json(openApiFor(p)) : c.json({ error: "not found" }, 404);
});
app.post("/api/tools/:slug/:tool", async (c) => {
  const p = toolApiAuth(c.req.param("slug"), c.req.header("authorization") ?? "");
  if (!p) return c.json({ error: "Missing or wrong key", code: "unauthorized" }, 401);
  const r = await runToolApi(p, c.req.param("tool"), await c.req.json().catch(() => ({})));
  return c.json(r.json, r.status as 200);
});

app.get("/media/:id", async (c) => {
  const path = mediaPath(c.req.param("id"));
  if (!existsSync(path)) return c.text("not found", 404);
  return new Response(Bun.file(path), { headers: { "Content-Type": "audio/wav", "Cache-Control": "public, max-age=86400" } });
});

// ── Calendar export for Booking.com / Airbnb (private link: the token is the password) ──
app.get("/calendar/:token/:file", (c) => {
  const property = propertyForToken(c.req.param("token"));
  const room = roomTypes.byId(Number(c.req.param("file").replace(/\.ics$/i, "")));
  if (!property || !room || room.property_id !== property.id) return c.text("not found", 404);
  return c.body(buildIcs(property, room), 200, {
    "Content-Type": "text/calendar; charset=utf-8",
    "Content-Disposition": `inline; filename="${room.name.replace(/[^\w-]+/g, "-").toLowerCase()}.ics"`,
    "Cache-Control": "no-cache",
  });
});

// ── Dashboard + web test console (password protected) ──
const basic = basicAuth({ username: "owner", password: config.dashboardPassword });
// DASHBOARD_AUTH=off is honoured only for a local run (used by `bun run showcase`), never on a public URL,
// and only for requests from this machine: visitors through `showcase --tunnel` still sign in.
const authOff = process.env.DASHBOARD_AUTH === "off" && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.publicBaseUrl);
const auth = async (c: any, next: () => Promise<void>) => (authOff && !fromInternet(c) ? next() : basic(c, next));
app.use("/dashboard/*", auth);
app.use("/dashboard", auth);
// The lodge dashboard in the owner's language (Settings → Language).
app.use("/dashboard/*", translateDashboard);
app.use("/dashboard", translateDashboard);
app.use("/api/*", auth);

// ── Operator admin panel: its own sign-in page ("admin" / ADMIN_PASSWORD), off when no password is set ──
// A signed cookie keeps the operator signed in for 12 hours; HTTP Basic ("admin" + password) still works for scripts.
const ADMIN_COOKIE = "sd_admin";
const adminSig = (exp: number) => createHmac("sha256", `${config.adminPassword}|simu-desk-admin`).update(String(exp)).digest("hex");
const adminCookieOk = (v: string | undefined) => {
  const [exp, sig] = (v ?? "").split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = Buffer.from(adminSig(Number(exp)));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
};
const basicOk = (hdr: string | undefined) => {
  if (!hdr?.startsWith("Basic ")) return false;
  const [u, ...rest] = Buffer.from(hdr.slice(6), "base64").toString().split(":");
  const pass = Buffer.from(rest.join(":"));
  const want = Buffer.from(config.adminPassword);
  return u === "admin" && pass.length === want.length && timingSafeEqual(pass, want);
};
const safeNext = (n: unknown) => (typeof n === "string" && n.startsWith("/admin") && !n.startsWith("/admin/login") ? n : "/admin");
app.get("/admin/login", (c) =>
  c.html(adminLoginPage({ next: safeNext(c.req.query("next")), off: !config.adminPassword }), config.adminPassword ? 200 : 404),
);
app.post("/admin/login", async (c) => {
  const f = await c.req.parseBody();
  const next = safeNext(f.next);
  if (!config.adminPassword) return c.html(adminLoginPage({ next, off: true }), 404);
  const pass = Buffer.from(String(f.password ?? ""));
  const want = Buffer.from(config.adminPassword);
  if (pass.length !== want.length || !timingSafeEqual(pass, want)) {
    log.warn("admin: wrong password at the sign-in page");
    await Bun.sleep(600);
    return c.html(adminLoginPage({ next, error: "That password isn't right." }), 401);
  }
  const exp = Date.now() + 12 * 3600_000;
  setCookie(c, ADMIN_COOKIE, `${exp}.${adminSig(exp)}`, {
    path: "/admin",
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https",
    maxAge: 12 * 3600,
  });
  return c.redirect(next);
});
app.post("/admin/logout", (c) => {
  deleteCookie(c, ADMIN_COOKIE, { path: "/admin" });
  return c.redirect("/admin/login");
});
const adminGate = async (c: any, next: () => Promise<void>) => {
  if (!config.adminPassword) return c.html(adminLoginPage({ next: "/admin", off: true }), 404);
  if (adminCookieOk(getCookie(c, ADMIN_COOKIE)) || basicOk(c.req.header("authorization"))) return next();
  if (c.req.method !== "GET") return c.text("Sign in to the admin panel first.", 401);
  return c.redirect(`/admin/login?next=${encodeURIComponent(new URL(c.req.url).pathname)}`);
};
app.use("/admin", adminGate);
app.use("/admin/*", async (c, next) => (c.req.path === "/admin/login" ? next() : adminGate(c, next)));
app.route("/", adminRoutes);

app.post("/api/console", async (c) => {
  const { sessionId, message, slug, caller } = (await c.req.json()) as { sessionId: string; message?: string; slug?: string; caller?: string };
  const property = (slug && properties.bySlug(slug)) || properties.all()[0];
  if (!property) return c.json({ error: "No property configured" }, 400);
  const id = `web-${sessionId}`;
  const phone = normalizePhone(caller) || "+254700000000";
  calls.start(id, property.id, phone, "web-console", "web");
  const session = getSession(id, property, phone, "web");
  if (!message) {
    const hello = openingLine(session);
    if (!calls.transcript(calls.bySession(id)!).length) calls.appendLine(id, "agent", hello);
    return c.json({ reply: hello });
  }
  const result = await runTurn(session, { text: message });
  if (result.action?.type === "hangup") calls.end(id, {});
  return c.json({ reply: result.reply, action: result.action ?? null });
});

// Native-speaker review kit: token links the operator sends out (src/web/pages/review.ts). No password.
app.route("/", reviewRoutes);

// Public PWA files (manifest, service worker, icons, offline page). No owner password: they hold no data.
registerPwa(app);
// Burn the Chat: the live call as two OpenUI screens, with a phone emulator (src/burn/).
app.route("/", burnRoutes);
app.route("/", dashboardRoutes);

app.notFound((c) => c.text("Simu Desk: not found", 404));
