// Burn the Chat routes. All under /dashboard, so they sit behind the dashboard login.
//
//   GET  /dashboard/burn                 the demo page: the lodge's live desk + the phone emulator
//   GET  /dashboard/burn/assets/:file    its bundled React app (built by `bun run burn:build`)
//   POST /dashboard/burn/call            start a call from the emulator → { callId, token }
//   GET  /dashboard/burn/events/:id      server-sent events: transcript, screens as they stream, texts, payments
//   POST /dashboard/burn/action          a tap on the desk or guest screen → note to the receptionist
//   POST /dashboard/burn/pay             the guest answers the deposit prompt on the phone (PIN right, wrong, cancel)
//   POST /dashboard/burn/paybill         the guest pays from the phone's own USSD / SIM menu (Pay Bill, by reference)
//   POST /dashboard/burn/hangup          end the call from the page
//   GET  /dashboard/burn/calls           live and recent calls (emulator and real lines) for the desk's switcher
//   GET  /dashboard/burn/guests          who the desk phone is likely to call (arrivals, in house, upcoming, recent callers)
//   POST /dashboard/burn/copilot         staff call a guest from the desk phone, with Co-Pilot on or off
//
// Public, for a real caller's own phone (the link is texted to them during the call):
//   GET  /s/:token                        the guest screen, live while they talk
//   GET  /s/:token/events                 its server-sent events (guest screen and deposit only)
//   POST /s/:token/action                 a tap on it → note to the receptionist
import { asTest } from "../lib/testscope";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { join } from "node:path";
import { calls, properties } from "../repo";
import { normalizePhone } from "../lib/util";
import { handlePaymentResult } from "../flows";
import { getBookingByRef, setPayment } from "../booking";
import { darajaFor } from "../payments/mpesa";
import { burnCall, callByGuestToken, createBurnCall, recentCalls, type BurnCall } from "./hub";
import { issueWebCallToken } from "./webcall";
import { startCopilot } from "./copilot";
import { guestsToCall } from "./guests";
import { requestCallback } from "../tasks";

export const burnRoutes = new Hono();

const ASSETS = join(import.meta.dir, "..", "web", "assets", "burn");
const DEFAULT_CALLER = process.env.BURN_CALLER || "+254712000111";

function lodgeFor(slug?: string) {
  return (slug && properties.bySlug(slug)) || properties.all()[0] || null;
}

burnRoutes.get("/dashboard/burn", async (c) => {
  const p = lodgeFor(c.req.query("lodge") ?? c.req.query("p"));
  if (!p) return c.text("Add a lodge first.", 400);
  // Where the phone's USSD menu pays a bill: the lodge's own paybill/till when M-Pesa is connected.
  const daraja = await darajaFor(p).catch(() => null);
  const payTo = daraja && daraja !== "demo" ? { type: daraja.type, number: daraja.type === "till" ? daraja.partyB : daraja.shortcode } : { type: "paybill", number: process.env.BURN_PAYBILL || "522533" };
  const boot = {
    lodge: { name: p.name, slug: p.slug, line: p.at_number, number: process.env.BURN_LODGE_NUMBER || p.at_number || "+254 20 000 0000", location: p.location, currency: p.currency, country: p.country, payTo },
    caller: DEFAULT_CALLER,
    watch: c.req.query("call") ?? "",
  };
  return c.html(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Simu Desk Live · ${escapeHtml(p.name)}</title>
<style>@font-face{font-family:"Bricolage";src:url(/assets/bricolage.woff2) format("woff2");font-weight:200 800;font-display:swap}</style>
<link rel="stylesheet" href="/dashboard/burn/assets/app.css">
</head>
<body>
<div id="root"></div>
<script>window.process=window.process||{env:{NODE_ENV:"production"}};window.__BURN__=${JSON.stringify(boot).replace(/</g, "\\u003c")}</script>
<script type="module" src="/dashboard/burn/assets/app.js"></script>
</body>
</html>`);
});

burnRoutes.get("/dashboard/burn/assets/:file", async (c) => {
  const name = c.req.param("file");
  if (!/^[\w.-]+$/.test(name)) return c.text("not found", 404);
  const f = Bun.file(join(ASSETS, name));
  if (!(await f.exists())) return c.text("Run `bun run burn:build` first.", 404);
  const type = /\.m?js$/.test(name) ? "text/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".woff2") ? "font/woff2" : name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
  // Every file revalidates (cheap: a 304 when unchanged), so the 28 MB speech runtime isn't fetched again each visit
  const etag = `"${f.size.toString(36)}-${Math.round(f.lastModified).toString(36)}"`;
  if (c.req.header("if-none-match") === etag) return c.body(null, 304, { ETag: etag });
  return c.body(await f.arrayBuffer(), 200, { "Content-Type": type, "Cache-Control": "no-cache", ETag: etag });
});

// The short clip Settings › Call transcription uses to test speech-to-text in the browser
burnRoutes.get("/dashboard/burn/stt-sample.wav", async (c) => {
  const f = Bun.file(join(import.meta.dir, "..", "web", "assets", "stt-sample.wav"));
  return c.body(await f.arrayBuffer(), 200, { "Content-Type": "audio/wav", "Cache-Control": "max-age=86400" });
});

burnRoutes.post("/dashboard/burn/call", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { caller?: string; lodge?: string; wallet?: string; network?: string };
  const p = lodgeFor(body.lodge);
  if (!p) return c.json({ error: "No lodge configured" }, 400);
  const phone = normalizePhone(body.caller) || DEFAULT_CALLER;
  const wallet = typeof body.wallet === "string" ? body.wallet.slice(0, 40) : undefined;
  const call = createBurnCall(p, phone, { kind: "emulator", wallet, network: String(body.network ?? "").slice(0, 40) });
  return c.json({ callId: call.id, token: issueWebCallToken(call.id), phone });
});

// Co-Pilot mode: staff call a guest themselves and the AI listens. `relayed`: the Live call page's desk phone calling
// the on-screen phone (audio relayed by this server); otherwise the dashboard phone's call, tapped by the browser.
burnRoutes.post("/dashboard/burn/copilot", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { guest?: string; lodge?: string; relayed?: boolean; wallet?: string; copilot?: boolean };
  const p = lodgeFor(b.lodge);
  if (!p) return c.json({ error: "No lodge configured" }, 400);
  const guest = normalizePhone(b.guest);
  if (!guest) return c.json({ error: "Enter the guest's number" }, 400);
  const call = startCopilot(p, guest, !!b.relayed, typeof b.wallet === "string" ? b.wallet.slice(0, 40) : undefined, b.copilot !== false);
  return c.json({ callId: call.burn.id, staffToken: call.staffToken, guestToken: call.guestToken, guest, copilot: call.assisting });
});

// Who staff are likely to call from the desk phone: arriving today, staying now, coming up soon, then recent callers.
burnRoutes.get("/dashboard/burn/guests", (c) => {
  const p = lodgeFor(c.req.query("lodge"));
  if (!p) return c.json({ guests: [] });
  return c.json({ guests: guestsToCall(p.id) });
});

burnRoutes.get("/dashboard/burn/calls", (c) => {
  const p = lodgeFor(c.req.query("lodge"));
  return c.json({ calls: recentCalls(p?.id) });
});

burnRoutes.get("/dashboard/burn/events/:id", (c) => {
  const call = burnCall(c.req.param("id"));
  if (!call) return c.text("not found", 404);
  return sse(c, call, (ev) => ev);
});

/** Server-sent events for one call; `filter` can drop or reshape events (the public guest page sees less). */
function sse(c: any, call: BurnCall, filter: (ev: Record<string, unknown>) => Record<string, unknown> | null) {
  return streamSSE(c, async (stream) => {
    const queue: string[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = call.subscribe({
      send: (ev) => {
        const out = filter(ev);
        if (!out) return;
        queue.push(JSON.stringify(out));
        wake?.();
      },
    });
    let open = true;
    stream.onAbort(() => {
      open = false;
      wake?.();
    });
    const ping = setInterval(() => {
      queue.push(JSON.stringify({ type: "ping" }));
      wake?.();
    }, 15_000);
    try {
      while (open) {
        while (queue.length) await stream.writeSSE({ data: queue.shift()! });
        await new Promise<void>((r) => (wake = r));
        wake = null;
      }
    } finally {
      clearInterval(ping);
      unsubscribe();
    }
  });
}

burnRoutes.post("/dashboard/burn/action", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string; screen?: string; text?: string; form?: Record<string, unknown> };
  const call = burnCall(String(b.call ?? ""));
  if (!call) return c.json({ error: "No such call" }, 404);
  if (!call.action(b.screen === "guest" ? "guest" : "desk", String(b.text ?? ""), b.form)) return c.json({ ok: false, ended: true }, 409);
  return c.json({ ok: true });
});

/** A receipt code in the shape mobile-money networks use: 10 capitals and digits. */
function receiptCode() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
  let r = "";
  for (const b of crypto.getRandomValues(new Uint8Array(10))) r += A[b % A.length];
  return r;
}

// The guest answered the prompt. Same handler as a real network callback, with the network's own outcomes:
// approved, cancelled by the user (Daraja 1032), or wrong PIN (Daraja 2001).
burnRoutes.post("/dashboard/burn/pay", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string; checkoutId?: string; approve?: boolean; outcome?: string };
  const call = burnCall(String(b.call ?? ""));
  if (call?.kind !== "emulator" || !call.deposit || call.deposit.checkoutId !== b.checkoutId) return c.json({ error: "No deposit request on this phone" }, 404);
  const outcome =
    b.outcome === "wrong_pin" ? "wrong_pin" : b.outcome === "timeout" ? "timeout" : b.approve === false || b.outcome === "cancelled" ? "cancelled" : "approved";
  const receipt = receiptCode();
  await handlePaymentResult(
    {
      checkoutRequestId: call.deposit.checkoutId,
      success: outcome === "approved",
      resultDesc:
        outcome === "wrong_pin"
          ? "The initiator information is invalid (wrong PIN)"
          : outcome === "timeout"
            ? "DS timeout user cannot be reached"
            : outcome === "cancelled"
              ? "Request cancelled by user"
              : "Approved on the phone",
      receipt: outcome === "approved" ? receipt : undefined,
      amount: call.deposit.amount,
      phone: call.phone,
      via: call.deposit.app,
    },
    true,
  );
  return c.json({ ok: true, outcome, receipt: outcome === "approved" ? receipt : "" });
});

// Paid from the phone's own menu (Lipa na M-PESA → Pay Bill, MoMo → Pay Bill…), quoting the booking reference
// as the account number. Settles the booking like a paybill confirmation would.
burnRoutes.post("/dashboard/burn/paybill", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string; account?: string; amount?: number; wallet?: string };
  const call = burnCall(String(b.call ?? ""));
  if (call?.kind !== "emulator") return c.json({ ok: false, message: "No call on this phone" }, 404);
  const booking = getBookingByRef(String(b.account ?? ""));
  if (!booking || booking.property_id !== call.property.id) return c.json({ ok: false, message: "Invalid account number" });
  const amount = Math.round(Number(b.amount) || 0);
  if (amount < booking.deposit) return c.json({ ok: false, message: `Amount too low for ${booking.ref}`, need: booking.deposit });
  if (booking.payment_status === "paid" || booking.payment_status === "demo_paid") return c.json({ ok: false, message: "Already paid" });
  call.touch(booking.id);
  let checkoutId = booking.mpesa_checkout_id;
  if (!checkoutId) {
    checkoutId = `emu-${crypto.randomUUID()}`;
    setPayment(booking.id, "pending", { checkoutId });
  }
  const receipt = receiptCode();
  await handlePaymentResult(
    { checkoutRequestId: checkoutId, success: true, resultDesc: "Paid by Pay Bill from the phone", receipt, amount, phone: call.phone, via: String(b.wallet ?? call.deposit?.app ?? "M-PESA").slice(0, 40) },
    true,
  );
  return c.json({ ok: true, receipt, ref: booking.ref, lodge: call.property.name });
});

burnRoutes.post("/dashboard/burn/hangup", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string };
  burnCall(String(b.call ?? ""))?.end();
  return c.json({ ok: true });
});

// ── The caller's own guest screen (real calls) ──

burnRoutes.get("/s/:token", (c) => {
  const call = callByGuestToken(c.req.param("token"));
  if (!call) return c.html(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font:16px system-ui;padding:32px;color:#14211c">This link has expired. Call us again any time.</body>`, 404);
  const boot = { token: call.guestToken, lodge: call.property.name, location: call.property.location };
  return c.html(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${escapeHtml(call.property.name)}</title>
<link rel="stylesheet" href="/s-assets/guest.css">
</head>
<body>
<div id="root"></div>
<script>window.process=window.process||{env:{NODE_ENV:"production"}};window.__GUEST__=${JSON.stringify(boot).replace(/</g, "\\u003c")}</script>
<script type="module" src="/s-assets/guest.js"></script>
</body>
</html>`);
});

burnRoutes.get("/s-assets/:file", async (c) => {
  const name = c.req.param("file");
  if (!/^guest\.(js|css)$/.test(name)) return c.text("not found", 404);
  const f = Bun.file(join(ASSETS, name));
  if (!(await f.exists())) return c.text("not built", 404);
  return c.body(await f.arrayBuffer(), 200, { "Content-Type": name.endsWith(".js") ? "text/javascript" : "text/css", "Cache-Control": "no-cache" });
});

const GUEST_EVENTS = new Set(["status", "guest-link", "deposit-prompt", "payment"]);
burnRoutes.get("/s/:token/events", (c) => {
  const call = callByGuestToken(c.req.param("token"));
  if (!call) return c.text("expired", 404);
  return sse(c, call, (ev) => {
    const t = String(ev.type);
    if (t === "snapshot") return { type: "snapshot", status: ev.status, lodge: ev.lodge, guest: ev.guest, deposit: ev.deposit };
    if (t.startsWith("screen-")) return ev.screen === "guest" ? ev : null;
    if (t === "ping" || GUEST_EVENTS.has(t)) return ev;
    return null;
  });
});

burnRoutes.post("/s/:token/action", async (c) => {
  const call = callByGuestToken(c.req.param("token"));
  if (!call) return c.json({ error: "expired" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as { text?: string; form?: Record<string, unknown> };
  if (!call.action("guest", String(b.text ?? ""), b.form)) {
    // The call is over: nobody can act on the tap now, so it goes on the owner's call-back list instead of nowhere.
    const text = String(b.text ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const queued = text && call.phone
      ? await asTest(calls.isTest(call.sessionId), () => requestCallback(call.property, { phone: call.phone, reason: `tapped "${text}" on their screen after the call ended`, source: "screen", sessionId: call.sessionId })).then(() => true, () => false)
      : false;
    return c.json({ ok: false, ended: true, queued, lodge: call.property.name, owner: call.property.owner_name, phone: call.property.at_number }, 409);
  }
  return c.json({ ok: true });
});

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}
