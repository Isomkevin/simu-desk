// Burn the Chat routes. All under /dashboard, so they sit behind the dashboard login.
//
//   GET  /dashboard/burn                 the demo page: the lodge's live desk + the phone emulator
//   GET  /dashboard/burn/assets/:file    its bundled React app (built by `bun run burn:build`)
//   POST /dashboard/burn/call            start a call from the emulator → { callId, token }
//   GET  /dashboard/burn/events/:id      server-sent events: transcript, screens as they stream, texts, payments
//   POST /dashboard/burn/action          a tap on the desk or guest screen → note to the receptionist
//   POST /dashboard/burn/pay             the guest approves (or declines) the deposit prompt on the phone
//   POST /dashboard/burn/hangup          end the call from the page
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { join } from "node:path";
import { properties } from "../repo";
import { normalizePhone } from "../lib/util";
import { handlePaymentResult } from "../flows";
import { burnCall, createBurnCall } from "./hub";
import { issueWebCallToken } from "./webcall";

export const burnRoutes = new Hono();

const ASSETS = join(import.meta.dir, "..", "web", "assets", "burn");
const DEFAULT_CALLER = process.env.BURN_CALLER || "+254712000111";

function lodgeFor(slug?: string) {
  return (slug && properties.bySlug(slug)) || properties.all()[0] || null;
}

burnRoutes.get("/dashboard/burn", (c) => {
  const p = lodgeFor(c.req.query("lodge") ?? c.req.query("p"));
  if (!p) return c.text("Add a lodge first.", 400);
  const boot = {
    lodge: { name: p.name, slug: p.slug, number: process.env.BURN_LODGE_NUMBER || p.at_number || "+254 20 000 0000", location: p.location },
    caller: DEFAULT_CALLER,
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
  const type = name.endsWith(".js") ? "text/javascript" : name.endsWith(".css") ? "text/css" : name.endsWith(".woff2") ? "font/woff2" : "application/octet-stream";
  return c.body(await f.arrayBuffer(), 200, { "Content-Type": type, "Cache-Control": "no-cache" });
});

burnRoutes.post("/dashboard/burn/call", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { caller?: string; lodge?: string };
  const p = lodgeFor(body.lodge);
  if (!p) return c.json({ error: "No lodge configured" }, 400);
  const phone = normalizePhone(body.caller) || DEFAULT_CALLER;
  const call = createBurnCall(p, phone);
  return c.json({ callId: call.id, token: issueWebCallToken(call.id), phone });
});

burnRoutes.get("/dashboard/burn/events/:id", (c) => {
  const call = burnCall(c.req.param("id"));
  if (!call) return c.text("not found", 404);
  return streamSSE(c, async (stream) => {
    const queue: string[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = call.subscribe({
      send: (ev) => {
        queue.push(JSON.stringify(ev));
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
});

burnRoutes.post("/dashboard/burn/action", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string; screen?: string; text?: string; form?: Record<string, unknown> };
  const call = burnCall(String(b.call ?? ""));
  if (!call) return c.json({ error: "No such call" }, 404);
  call.action(b.screen === "guest" ? "guest" : "desk", String(b.text ?? ""), b.form);
  return c.json({ ok: true });
});

burnRoutes.post("/dashboard/burn/pay", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string; checkoutId?: string; approve?: boolean };
  const call = burnCall(String(b.call ?? ""));
  if (!call?.deposit || call.deposit.checkoutId !== b.checkoutId) return c.json({ error: "No deposit request on this phone" }, 404);
  const receipt = "SD" + Math.random().toString(36).slice(2, 10).toUpperCase();
  await handlePaymentResult(
    { checkoutRequestId: call.deposit.checkoutId, success: b.approve !== false, resultDesc: b.approve === false ? "The guest cancelled the prompt" : "Approved on the phone", receipt, via: call.deposit.app },
    true,
  );
  return c.json({ ok: true, receipt });
});

burnRoutes.post("/dashboard/burn/hangup", async (c) => {
  const b = (await c.req.json().catch(() => ({}))) as { call?: string };
  burnCall(String(b.call ?? ""))?.end();
  return c.json({ ok: true });
});

function escapeHtml(s: string) {
  return s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}
