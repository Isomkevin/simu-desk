// Owner dashboard: live bookings, calls with transcripts, SMS log, settings, setup URLs and a web test console.
import { Hono } from "hono";
import { config, webhookUrl } from "../config";
import { db, type Booking, type Property } from "../db";
import { calls, faqs, properties, roomTypes } from "../repo";
import { bookingsForProperty, cancelBooking, getBooking, occupancy, setClosedUnits } from "../booking";
import { finalizeBooking } from "../flows";
import { recentMessages } from "../channels/sms";
import { escapeHtml as h, money, normalizePhone, prettyDate, slugify, today } from "../lib/util";
import { LOGO_SVG } from "./brand";
import { sipStatus } from "../voice/sip/ua";
import { callbackRepo, forwardingCodes, forwardingSms } from "../callbacks";
import { sendSms } from "../channels/sms";
import {
  calendarFeeds,
  conflicts,
  exportUrl,
  importedNights,
  rotateCalendarToken,
  syncAllFeeds,
  syncFeed,
} from "../integrations/calendar";

export const dashboardRoutes = new Hono();

function current(c: any): Property | null {
  const slug = c.req.query("p");
  return (slug && properties.bySlug(slug)) || properties.all()[0] || null;
}

const CSS = `
:root{--g:#0E5A43;--g2:#0A4433;--a:#F2A93B;--bg:#F6F5F1;--card:#fff;--ink:#1D2321;--mut:#6B746F;--line:#E6E3DA;--red:#B3261E;--blue:#1F5FAD}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--ink)}
a{color:var(--g)}header{background:var(--g);color:#fff;padding:12px 24px;display:flex;align-items:center;gap:16px;flex-wrap:wrap}
header .brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px;color:#fff;text-decoration:none}
header nav{display:flex;gap:4px;margin-left:auto;flex-wrap:wrap}header nav a{color:#DDEFE7;text-decoration:none;padding:6px 12px;border-radius:8px}
header nav a.on,header nav a:hover{background:var(--g2);color:#fff}
main{max-width:1180px;margin:0 auto;padding:24px}h1{font-size:24px;margin:0 0 4px}h2{font-size:17px;margin:0 0 12px}
.sub{color:var(--mut);margin:0 0 20px}.grid{display:grid;gap:16px}.g4{grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}.g2{grid-template-columns:repeat(auto-fit,minmax(420px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px}
.kpi .n{font-size:28px;font-weight:700}.kpi .l{color:var(--mut);font-size:13px}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;color:var(--mut);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
th,td{padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}tr:last-child td{border-bottom:0}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;background:#EEE}
.confirmed,.paid{background:#DDF2E8;color:#0E5A43}.held,.pending{background:#FFF1D6;color:#8A5A00}.cancelled,.expired,.failed{background:#F9DEDC;color:var(--red)}.demo_paid{background:#E3ECFA;color:var(--blue)}
.bar{height:8px;background:#EEE;border-radius:8px;overflow:hidden;display:flex}.bar i{display:block;height:100%}
.btn{display:inline-block;border:0;background:var(--g);color:#fff;padding:8px 14px;border-radius:9px;font:inherit;font-weight:600;cursor:pointer;text-decoration:none;white-space:nowrap}
.btn.sec{background:#fff;color:var(--g);border:1px solid var(--g)}.btn.danger{background:#fff;color:var(--red);border:1px solid var(--red)}.btn.sm{padding:4px 10px;font-size:13px}
input,select,textarea{font:inherit;padding:8px 10px;border:1px solid var(--line);border-radius:9px;width:100%;background:#fff}
label{font-size:13px;color:var(--mut);display:block;margin:8px 0 4px}.row{display:flex;gap:10px;align-items:end;flex-wrap:wrap}.row>*{flex:1}
code{background:#F0EEE7;padding:2px 6px;border-radius:6px;font-size:13px;word-break:break-all}
.t{white-space:pre-wrap}.line{padding:8px 12px;border-radius:12px;margin:6px 0;max-width:80%}.guest{background:#F0EEE7}.agent{background:#E4F1EB;margin-left:auto}.system{font-size:12px;color:var(--mut);font-family:ui-monospace,monospace;max-width:100%}
.live{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#DDEFE7}.live:before{content:"";width:8px;height:8px;border-radius:50%;background:#5BE39B;box-shadow:0 0 0 3px rgba(91,227,155,.25)}
.chat{height:460px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:12px;background:#FCFBF8;display:flex;flex-direction:column}
.muted{color:var(--mut)}.small{font-size:13px}
`;

function layout(title: string, body: string, p: Property | null, active: string, opts: { live?: boolean } = {}): string {
  const q = p ? `?p=${encodeURIComponent(p.slug)}` : "";
  const nav = [
    ["overview", "/dashboard", "Overview"],
    ["console", "/dashboard/console", "Test console"],
    ["settings", "/dashboard/settings", "Lodge & rooms"],
    ["integrations", "/dashboard/integrations", "Integrations"],
    ["setup", "/dashboard/setup", "Setup"],
  ]
    .map(([k, href, label]) => `<a class="${k === active ? "on" : ""}" href="${href}${q}">${label}</a>`)
    .join("");
  const switcher =
    properties.all().length > 1
      ? `<select onchange="location.search='?p='+this.value" style="width:auto">${properties
          .all()
          .map((x) => `<option value="${h(x.slug)}" ${x.id === p?.id ? "selected" : ""}>${h(x.name)}</option>`)
          .join("")}</select>`
      : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)} · Simu Desk</title><link rel="icon" href="/logo.svg"><style>${CSS}</style></head><body>
<header><a class="brand" href="/dashboard${q}">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')} Simu Desk</a>
${opts.live ? '<span class="live">Live</span>' : ""}${switcher}<nav>${nav}</nav></header><main>${body}</main>
${opts.live ? `<script>let last=null;setInterval(async()=>{try{const r=await fetch('/api/state${q}');const t=await r.text();if(last&&t!==last)location.reload();last=t}catch(e){}},4000)</script>` : ""}
</body></html>`;
}

const pill = (s: string, label = s.replace("_", " ")) => `<span class="pill ${h(s)}">${h(label)}</span>`;
const roomName = (id: number) => roomTypes.byId(id)?.name ?? "—";

dashboardRoutes.get("/", (c) => c.redirect("/dashboard"));
dashboardRoutes.get("/logo.svg", (c) => c.body(LOGO_SVG, 200, { "Content-Type": "image/svg+xml" }));

dashboardRoutes.get("/api/state", (c) => {
  const p = current(c);
  if (!p) return c.json({});
  const sig = db
    .query<{ b: string; c: string; m: number }, [number, number, number]>(
      `SELECT (SELECT group_concat(id||status||payment_status||updated_at) FROM bookings WHERE property_id = ?) AS b,
              (SELECT group_concat(id||length(transcript)||status||length(summary)) FROM calls WHERE property_id = ?) AS c,
              (SELECT count(*) FROM messages WHERE property_id = ?) AS m`,
    )
    .get(p.id, p.id, p.id);
  return c.json(sig);
});

dashboardRoutes.get("/dashboard", (c) => {
  const p = current(c);
  if (!p) return c.html(layout("Welcome", `<div class="card"><h1>No lodge yet</h1><p>Run <code>bun run seed</code> or restart with an empty database to create the demo lodge.</p></div>`, null, "overview"));
  const t = today();
  const occ = occupancy(p.id, t);
  const totalUnits = occ.reduce((s, o) => s + o.room.total_units, 0);
  const bookedTonight = occ.reduce((s, o) => s + o.booked, 0);
  const bookings = bookingsForProperty(p.id, { from: t, limit: 60 });
  const recentCalls = calls.recent(p.id, 15);
  const callsToday = recentCalls.filter((x) => x.started_at.slice(0, 10) === new Date().toISOString().slice(0, 10)).length;
  const revenue = bookings.filter((b) => b.status === "confirmed").reduce((s, b) => s + b.total, 0);
  const deposits = bookings.filter((b) => b.payment_status === "paid" || b.payment_status === "demo_paid").reduce((s, b) => s + b.deposit, 0);
  const msgs = recentMessages(p.id, 12);
  const cbs = callbackRepo.recent(p.id, 10);
  const recovered = cbs.filter((x) => x.status === "answered").length;
  const cbLabel: Record<string, [string, string]> = {
    scheduled: ["held", "ringing back soon"],
    dialing: ["pending", "ringing"],
    answered: ["confirmed", "answered"],
    no_answer: ["cancelled", "no answer · SMS sent"],
    failed: ["cancelled", "failed · SMS sent"],
    cancelled: ["expired", "guest called again"],
  };
  const cbRows = cbs.length
    ? cbs
        .map((x) => {
          const [cls, label] = cbLabel[x.status] ?? ["held", x.status];
          return `<tr><td class="small">${h(new Date(x.created_at).toLocaleString("en-GB", { timeZone: config.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</td><td>${h(x.guest_phone)}</td><td class="small">${h(x.reason)}</td><td>${pill(cls, label)}</td></tr>`;
        })
        .join("")
    : `<tr><td colspan="4" class="muted">No missed calls. When a guest hangs up before speaking, Simu Desk rings them back automatically.</td></tr>`;

  const occRows = occ
    .map((o) => {
      const w = (n: number) => (o.room.total_units ? (n / o.room.total_units) * 100 : 0);
      return `<tr><td><b>${h(o.room.name)}</b><div class="small muted">${money(o.room.price_per_night, p.currency)}/night</div></td>
      <td style="width:45%"><div class="bar"><i style="width:${w(o.booked)}%;background:var(--g)"></i><i style="width:${w(o.closed)}%;background:#C9C4B6"></i><i style="width:${w(o.imported)}%;background:var(--blue)"></i></div>
      <div class="small muted">${o.booked} booked · ${o.closed} closed${o.imported ? ` · ${o.imported} other channels` : ""} · <b>${o.free} free</b> of ${o.room.total_units}</div></td>
      <td><form method="post" action="/dashboard/block?p=${h(p.slug)}" class="row" style="gap:6px"><input type="hidden" name="room" value="${o.room.id}"><input type="hidden" name="date" value="${t}">
      <input name="units" type="number" min="0" max="${o.room.total_units}" value="${o.closed}" style="width:64px;flex:0"><button class="btn sm sec" style="flex:0;white-space:nowrap">Set closed</button></form></td></tr>`;
    })
    .join("");

  const bookingRows = bookings.length
    ? bookings
        .map(
          (b: Booking) => `<tr><td><b>${h(b.ref)}</b><div class="small muted">${h(b.source)}</div></td><td>${h(b.guest_name)}<div class="small muted">${h(b.guest_phone)}</div></td>
      <td>${h(roomName(b.room_type_id))}${b.units > 1 ? ` ×${b.units}` : ""}<div class="small muted">${b.guests} guest${b.guests > 1 ? "s" : ""}</div></td>
      <td>${prettyDate(b.check_in)} → ${prettyDate(b.check_out)}<div class="small muted">${b.nights} night${b.nights > 1 ? "s" : ""}</div></td>
      <td>${money(b.total, p.currency)}<div class="small muted">dep ${money(b.deposit, p.currency)}</div></td>
      <td>${pill(b.status)} ${b.payment_status !== "none" ? pill(b.payment_status) : ""}${b.mpesa_receipt ? `<div class="small muted">${h(b.mpesa_receipt)}</div>` : ""}</td>
      <td>${b.status === "held" ? `<form method="post" action="/dashboard/bookings/${b.id}/confirm?p=${h(p.slug)}"><button class="btn sm">Confirm</button></form>` : ""}
      ${b.status === "held" || b.status === "confirmed" ? `<form method="post" action="/dashboard/bookings/${b.id}/cancel?p=${h(p.slug)}" onsubmit="return confirm('Cancel ${h(b.ref)}?')"><button class="btn sm danger">Cancel</button></form>` : ""}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="7" class="muted">No upcoming bookings yet. Call your Simu Desk number to make one.</td></tr>`;

  const callRows = recentCalls.length
    ? recentCalls
        .map(
          (x) => `<tr><td><a href="/dashboard/calls/${x.id}?p=${h(p.slug)}">${new Date(x.started_at).toLocaleString("en-GB", { timeZone: config.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</a>
      <div class="small muted">${h(x.provider)} · ${h(x.mode)}</div></td><td>${h(x.caller || "—")}</td>
      <td class="small">${h(x.summary || (x.status === "active" ? "In progress…" : "—"))}</td><td>${pill(x.status === "active" ? "pending" : x.booking_id ? "confirmed" : x.status)}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4" class="muted">No calls yet.</td></tr>`;

  const msgRows = msgs.length
    ? msgs.map((m) => `<tr><td class="small muted">${h(m.kind)}</td><td class="small">${h(m.to_phone)}</td><td class="small">${h(m.body)}</td><td class="small muted">${h(m.status)}</td></tr>`).join("")
    : `<tr><td colspan="4" class="muted">No messages yet.</td></tr>`;

  const sip = sipStatus();
  const voiceMode = sip?.registered ? pill("confirmed", "realtime AI voice") : pill("held", "turn-based voice");
  const body = `<h1>${h(p.name)}</h1><p class="sub">${h(p.location)} · Simu Desk number <b>${h(p.at_number || "not set")}</b> · ${voiceMode} · AI desk ${
    p.ai_enabled ? pill("confirmed", "on") : pill("cancelled", "off — forwarding to owner")
  }</p>
<div class="grid g4" style="margin-bottom:16px">
 <div class="card kpi"><div class="n">${bookedTonight}/${totalUnits}</div><div class="l">rooms booked tonight</div></div>
 <div class="card kpi"><div class="n">${callsToday}</div><div class="l">calls answered today${recovered ? ` · ${recovered} missed calls recovered` : ""}</div></div>
 <div class="card kpi"><div class="n">${money(revenue, p.currency)}</div><div class="l">confirmed upcoming revenue</div></div>
 <div class="card kpi"><div class="n">${money(deposits, p.currency)}</div><div class="l">deposits collected via M-Pesa</div></div>
</div>
<div class="card" style="margin-bottom:16px"><h2>Tonight · ${prettyDate(t)}</h2><table>${occRows}</table></div>
<div class="card" style="margin-bottom:16px"><h2>Upcoming bookings</h2><table><tr><th>Ref</th><th>Guest</th><th>Room</th><th>Dates</th><th>Amount</th><th>Status</th><th></th></tr>${bookingRows}</table></div>
<div class="grid g2"><div class="card"><h2>Recent calls</h2><table><tr><th>When</th><th>Caller</th><th>Summary</th><th></th></tr>${callRows}</table></div>
<div class="card"><h2>SMS sent</h2><table><tr><th>Type</th><th>To</th><th>Message</th><th>Status</th></tr>${msgRows}</table></div></div>
<div class="card" style="margin-top:16px"><h2>Missed calls &amp; ring-backs ${recovered ? `<span class="pill confirmed">${recovered} recovered</span>` : ""}</h2>
<p class="small muted" style="margin-top:-6px">${
    p.forwarding_enabled
      ? `Calls ${h(p.owner_name || "the owner")} doesn't answer within ${forwardingCodes(p).seconds}s forward here and the AI picks up.`
      : `Missed-call pickup is off. <a href="/dashboard/settings?p=${h(p.slug)}#missed">Set it up</a>.`
  } ${p.auto_callback ? "Guests who hang up before speaking are rung back automatically." : ""}</p>
<table><tr><th>When</th><th>Guest</th><th>What happened</th><th>Ring-back</th></tr>${cbRows}</table></div>`;
  return c.html(layout("Overview", body, p, "overview", { live: true }));
});

dashboardRoutes.get("/dashboard/calls/:id", (c) => {
  const p = current(c);
  const call = calls.byId(Number(c.req.param("id")));
  if (!call || !p) return c.notFound();
  const lines = calls
    .transcript(call)
    .map((l) => `<div class="line ${l.role} t">${l.role === "system" ? "⚙ " : ""}${h(l.text)}</div>`)
    .join("");
  const b = call.booking_id ? getBooking(call.booking_id) : null;
  const body = `<p><a href="/dashboard?p=${h(p.slug)}">← Overview</a></p><h1>Call from ${h(call.caller || "unknown")}</h1>
<p class="sub">${h(new Date(call.started_at).toLocaleString("en-GB", { timeZone: config.timezone }))} · ${h(call.provider)} · ${h(call.mode)} · ${
    call.duration_seconds ? `${call.duration_seconds}s` : h(call.status)
  }${call.cost ? ` · ${h(call.cost)}` : ""}</p>
${call.summary ? `<div class="card" style="margin-bottom:16px"><h2>Summary</h2><p>${h(call.summary)}</p></div>` : ""}
${b ? `<div class="card" style="margin-bottom:16px"><h2>Booking ${h(b.ref)}</h2>${pill(b.status)} ${pill(b.payment_status)} — ${h(b.guest_name)}, ${h(roomName(b.room_type_id))}, ${prettyDate(b.check_in)} → ${prettyDate(b.check_out)}, ${money(b.total, p.currency)}</div>` : ""}
<div class="card"><h2>Transcript</h2><div style="display:flex;flex-direction:column">${lines || '<p class="muted">No transcript.</p>'}</div></div>`;
  return c.html(layout("Call", body, p, "overview", { live: call.status === "active" }));
});

dashboardRoutes.post("/dashboard/bookings/:id/:op", async (c) => {
  const p = current(c);
  const id = Number(c.req.param("id"));
  if (c.req.param("op") === "confirm") await finalizeBooking(id).catch(() => null);
  if (c.req.param("op") === "cancel") cancelBooking(id, "cancelled by owner");
  return c.redirect(`/dashboard?p=${p?.slug ?? ""}`);
});

dashboardRoutes.post("/dashboard/block", async (c) => {
  const p = current(c);
  const f = await c.req.parseBody();
  setClosedUnits(Number(f.room), String(f.date || today()), Number(f.units || 0));
  return c.redirect(`/dashboard?p=${p?.slug ?? ""}`);
});

// ── Settings ──
dashboardRoutes.get("/dashboard/settings", (c) => {
  const p = current(c);
  if (!p) return c.redirect("/dashboard");
  const q = `?p=${h(p.slug)}`;
  const field = (name: keyof Property, label: string, type = "text") =>
    `<div><label>${label}</label><input name="${name}" type="${type}" value="${h(p[name])}"></div>`;
  const rooms = roomTypes
    .forProperty(p.id)
    .map(
      (r) => `<form method="post" action="/dashboard/settings/room/${r.id}${q}" class="row" style="margin-bottom:8px">
  <div><label>Name</label><input name="name" value="${h(r.name)}"></div><div style="flex:2"><label>Description</label><input name="description" value="${h(r.description)}"></div>
  <div style="flex:.6"><label>Sleeps</label><input name="capacity" type="number" min="1" value="${r.capacity}"></div><div style="flex:.8"><label>Price/night</label><input name="price_per_night" type="number" min="0" value="${r.price_per_night}"></div>
  <div style="flex:.6"><label>Rooms</label><input name="total_units" type="number" min="1" value="${r.total_units}"></div><div style="flex:0"><button class="btn sm">Save</button></div></form>`,
    )
    .join("");
  const faqRows = faqs
    .forProperty(p.id)
    .map(
      (f) => `<tr><td><b>${h(f.question)}</b><div>${h(f.answer)}</div></td><td style="width:80px"><form method="post" action="/dashboard/settings/faq/${f.id}/delete${q}"><button class="btn sm danger">Delete</button></form></td></tr>`,
    )
    .join("");
  const body = `<h1>Lodge & rooms</h1><p class="sub">Everything the AI receptionist knows comes from here.</p>
<div class="card" style="margin-bottom:16px"><h2>Lodge details</h2><form method="post" action="/dashboard/settings/property${q}">
<div class="grid g2">${field("name", "Lodge name")}${field("location", "Location")}${field("at_number", "Simu Desk phone number (Africa's Talking / SautiKit)")}${field("owner_phone", "Owner phone (SMS alerts, transfers, USSD access)")}
${field("owner_name", "Owner name")}${field("deposit_percent", "Deposit %", "number")}${field("checkin_time", "Check-in from")}${field("checkout_time", "Check-out by")}</div>
<label>About the lodge</label><textarea name="description" rows="2">${h(p.description)}</textarea>
<label>Directions</label><textarea name="directions" rows="2">${h(p.directions)}</textarea>
<label><input type="checkbox" name="ai_enabled" value="1" ${p.ai_enabled ? "checked" : ""} style="width:auto"> AI desk answers calls (off = forward calls to owner)</label>
<p><button class="btn">Save lodge</button></p></form></div>
<div class="card" style="margin-bottom:16px"><h2>Room types</h2>${rooms}
<form method="post" action="/dashboard/settings/room${q}" class="row" style="margin-top:14px;border-top:1px dashed var(--line);padding-top:10px">
<div><label>New room type</label><input name="name" required placeholder="e.g. Tent with view"></div><div style="flex:2"><label>Description</label><input name="description"></div>
<div style="flex:.6"><label>Sleeps</label><input name="capacity" type="number" min="1" value="2"></div><div style="flex:.8"><label>Price/night</label><input name="price_per_night" type="number" min="0" required></div>
<div style="flex:.6"><label>Rooms</label><input name="total_units" type="number" min="1" value="1"></div><div style="flex:0"><button class="btn sm">Add</button></div></form></div>
${missedCard(p)}
<div class="card"><h2>Guest questions (FAQs)</h2><table>${faqRows}</table>
<form method="post" action="/dashboard/settings/faq${q}" class="row" style="margin-top:12px"><div><label>Question</label><input name="question" required></div><div style="flex:2"><label>Answer</label><input name="answer" required></div><div style="flex:0"><button class="btn sm">Add</button></div></form></div>
<div class="card" style="margin-top:16px"><h2>Add another lodge</h2><form method="post" action="/dashboard/settings/new" class="row"><div><label>Lodge name</label><input name="name" required></div><div><label>Phone number</label><input name="at_number"></div><div><label>Owner phone</label><input name="owner_phone"></div><div style="flex:0"><button class="btn sm sec">Create</button></div></form></div>`;
  return c.html(layout("Settings", body, p, "settings"));
});

function missedCard(p: Property): string {
  const c = forwardingCodes(p);
  const q = `?p=${h(p.slug)}`;
  const code = (label: string, v: string) => `<tr><td>${label}</td><td><code>${h(v)}</code></td></tr>`;
  return `<div class="card" id="missed" style="margin-bottom:16px"><h2>Missed calls</h2>
<p class="small">Guests keep calling ${h(p.owner_name || "the owner")}'s usual number. If nobody answers, the phone network forwards the call to Simu Desk${
    p.at_number ? ` (<b>${h(p.at_number)}</b>)` : ""
  } and the AI picks up, introducing itself as the lodge's assistant.</p>
<form method="post" action="/dashboard/settings/missed${q}">
<label><input type="checkbox" name="forwarding_enabled" value="1" ${p.forwarding_enabled ? "checked" : ""} style="width:auto"> The owner's phone forwards missed calls to Simu Desk (greeting: "${h(p.owner_name || "The owner")} can't pick up, I'm the assistant")</label>
<label><input type="checkbox" name="auto_callback" value="1" ${p.auto_callback ? "checked" : ""} style="width:auto"> Ring back guests who hang up before speaking or whose call drops (SMS if they don't answer)</label>
<div class="row" style="max-width:420px"><div><label>Owner's phone rings for (seconds) before forwarding</label><input name="ring_seconds" type="number" min="5" max="30" step="5" value="${c.seconds}"></div><div style="flex:0"><button class="btn sm">Save</button></div></div></form>
${
  p.at_number
    ? `<p class="small" style="margin-top:14px"><b>Turn it on:</b> dial these once on the owner's phone (${h(p.owner_phone || "owner phone")}). These are standard GSM call-forwarding codes; the phone shows a confirmation for each.</p>
<table style="max-width:560px">${code("Forward when not answered", c.noAnswer)}${code("Forward when busy", c.busy)}${code("Forward when off / no network", c.unreachable)}${code("Turn all forwarding off", c.cancelAll)}</table>
<form method="post" action="/dashboard/settings/missed/sms${q}" style="margin-top:10px"><button class="btn sm sec" ${p.owner_phone ? "" : "disabled"}>Text these codes to the owner</button></form>`
    : `<p class="small muted">Set the Simu Desk phone number above to get the forwarding codes.</p>`
}</div>`;
}

dashboardRoutes.post("/dashboard/settings/missed", async (c) => {
  const p = current(c)!;
  const f = await c.req.parseBody();
  properties.update(p.id, {
    forwarding_enabled: f.forwarding_enabled ? 1 : 0,
    auto_callback: f.auto_callback ? 1 : 0,
    ring_seconds: Math.max(5, Math.min(30, Number(f.ring_seconds || 20))),
  });
  return c.redirect(`/dashboard/settings?p=${p.slug}#missed`);
});

dashboardRoutes.post("/dashboard/settings/missed/sms", async (c) => {
  const p = current(c)!;
  if (p.owner_phone && p.at_number) await sendSms(p.owner_phone, forwardingSms(p), p.id, "setup");
  return c.redirect(`/dashboard/settings?p=${p.slug}#missed`);
});

dashboardRoutes.post("/dashboard/settings/property", async (c) => {
  const p = current(c)!;
  const f = await c.req.parseBody();
  properties.update(p.id, {
    name: String(f.name ?? p.name),
    location: String(f.location ?? ""),
    at_number: normalizePhone(String(f.at_number ?? "")),
    owner_phone: normalizePhone(String(f.owner_phone ?? "")),
    owner_name: String(f.owner_name ?? ""),
    deposit_percent: Math.max(0, Math.min(100, Number(f.deposit_percent ?? 30))),
    checkin_time: String(f.checkin_time ?? "14:00"),
    checkout_time: String(f.checkout_time ?? "10:00"),
    description: String(f.description ?? ""),
    directions: String(f.directions ?? ""),
    ai_enabled: f.ai_enabled ? 1 : 0,
  });
  return c.redirect(`/dashboard/settings?p=${p.slug}`);
});

dashboardRoutes.post("/dashboard/settings/new", async (c) => {
  const f = await c.req.parseBody();
  const name = String(f.name ?? "").trim() || "New Lodge";
  let slug = slugify(name);
  while (properties.bySlug(slug)) slug += "-2";
  properties.create({
    name,
    slug,
    at_number: normalizePhone(String(f.at_number ?? "")),
    owner_name: "",
    owner_phone: normalizePhone(String(f.owner_phone ?? "")),
    location: "",
    description: "",
    directions: "",
    checkin_time: "14:00",
    checkout_time: "10:00",
    deposit_percent: 30,
    currency: "KES",
    ai_enabled: 1,
  });
  return c.redirect(`/dashboard/settings?p=${slug}`);
});

const roomFields = (f: Record<string, unknown>) => ({
  name: String(f.name ?? "Room"),
  description: String(f.description ?? ""),
  capacity: Math.max(1, Number(f.capacity ?? 2)),
  price_per_night: Math.max(0, Number(f.price_per_night ?? 0)),
  total_units: Math.max(1, Number(f.total_units ?? 1)),
});

dashboardRoutes.post("/dashboard/settings/room", async (c) => {
  const p = current(c)!;
  roomTypes.create({ property_id: p.id, ...roomFields(await c.req.parseBody()) });
  return c.redirect(`/dashboard/settings?p=${p.slug}`);
});
dashboardRoutes.post("/dashboard/settings/room/:id", async (c) => {
  const p = current(c)!;
  const r = roomTypes.byId(Number(c.req.param("id")));
  if (r && r.property_id === p.id) roomTypes.update(r.id, roomFields(await c.req.parseBody()));
  return c.redirect(`/dashboard/settings?p=${p.slug}`);
});
dashboardRoutes.post("/dashboard/settings/faq", async (c) => {
  const p = current(c)!;
  const f = await c.req.parseBody();
  faqs.create(p.id, String(f.question), String(f.answer));
  return c.redirect(`/dashboard/settings?p=${p.slug}`);
});
dashboardRoutes.post("/dashboard/settings/faq/:id/delete", async (c) => {
  const p = current(c)!;
  faqs.remove(Number(c.req.param("id")));
  return c.redirect(`/dashboard/settings?p=${p.slug}`);
});

// ── Setup: the exact URLs to paste into Africa's Talking / SautiKit / Daraja ──
dashboardRoutes.get("/dashboard/setup", (c) => {
  const p = current(c);
  const row = (label: string, url: string, where: string) => `<tr><td><b>${label}</b><div class="small muted">${where}</div></td><td><code>${h(url)}</code></td></tr>`;
  const checks = [
    ["Public URL", config.publicBaseUrl.startsWith("https://"), config.publicBaseUrl],
    ["Africa's Talking API key", !!config.at.apiKey, `username: ${config.at.username}`],
    ["Gemini API key", !!config.ai.geminiApiKey, `agent ${config.ai.agentModel}, voice ${config.voice.tts}`],
    ["M-Pesa", config.mpesa.mode === "daraja" && !!config.mpesa.consumerKey, `mode: ${config.mpesa.mode} (${config.mpesa.environment})`],
    ["SautiKit (optional)", config.sautikit.enabled, config.sautikit.enabled ? `mode: ${config.sautikit.mode}` : "disabled"],
    (() => {
      const sip = sipStatus();
      return [
        "Realtime AI voice (built-in SIP phone)",
        !!sip?.registered && !!config.ai.geminiApiKey,
        !sip
          ? "not configured — set SIP_USERNAME + SIP_PASSWORD; calls use turn-based voice"
          : sip.registered
            ? `registered as ${sip.address} · ${sip.activeCalls} active call(s) · calls are dialled to it automatically`
            : `${sip.address} not registered: ${sip.lastError || "connecting…"} — calls fall back to turn-based voice`,
      ] as const;
    })(),
    ["External realtime bridge (optional)", !!config.voice.sipAgent, config.voice.sipAgent || "not set"],
  ] as const;
  const wsKey = config.webhookSecret ? `&key=${encodeURIComponent(config.webhookSecret)}` : "";
  const body = `<h1>Setup</h1><p class="sub">Paste these into your provider dashboards. ${config.webhookSecret ? "URLs include your webhook secret." : "Tip: set WEBHOOK_SECRET to lock these URLs."}</p>
<div class="card" style="margin-bottom:16px"><h2>Status</h2><table>${checks
    .map(([k, ok, d]) => `<tr><td>${ok ? "✅" : "⚠️"} <b>${k}</b></td><td class="small muted">${h(d)}</td></tr>`)
    .join("")}</table></div>
<div class="card" style="margin-bottom:16px"><h2>Africa's Talking</h2><table>
${row("Voice callback URL", webhookUrl("/voice/africastalking"), "Voice → Phone numbers → your number → Callback URL")}
${row("Voice events URL (optional)", webhookUrl("/voice-events"), "Voice → Phone numbers → Events callback")}
${row("USSD callback URL", webhookUrl("/ussd"), `USSD → Service codes → ${config.at.ussdServiceCode}`)}
</table><p class="small muted">Owner USSD menu: dial ${h(config.at.ussdServiceCode)} from the owner phone${p?.owner_phone ? ` (${h(p.owner_phone)})` : ""}.</p></div>
<div class="card" style="margin-bottom:16px"><h2>M-Pesa (Daraja)</h2><table>${row("STK callback URL", webhookUrl("/payments/mpesa/callback"), "Set automatically on every STK push")}</table></div>
<div class="card" style="margin-bottom:16px"><h2>SautiKit (optional)</h2><table>
${row("Voice callback URL", webhookUrl("/voice/sautikit"), "Number → voice_callback_url (SAUTIKIT_ENABLED=true)")}
${row("Realtime stream", config.publicBaseUrl.replace(/^http/, "ws") + "/realtime/sautikit", "Used automatically when SAUTIKIT_MODE=stream")}
</table></div>
<div class="card"><h2>Realtime over SIP (optional)</h2><p class="small">Point a FreeSWITCH/Asterisk media bridge (e.g. mod_audio_stream) registered as your AT SIP phone at
<code>${h(config.publicBaseUrl.replace(/^http/, "ws"))}/realtime/sip?property=${h(p?.slug ?? "")}&amp;rate=16000${h(wsKey)}</code> and set <code>VOICE_SIP_AGENT</code> to its SIP address.</p></div>`;
  return c.html(layout("Setup", body, p, "setup"));
});

// ── Web test console: talk to the same agent in the browser ──
dashboardRoutes.get("/dashboard/console", (c) => {
  const p = current(c);
  if (!p) return c.redirect("/dashboard");
  const body = `<h1>Test console</h1><p class="sub">Chat with your receptionist exactly as a caller would (text instead of voice). Bookings made here are real and show up on the overview.</p>
<div class="grid g2"><div class="card"><div class="row" style="margin-bottom:10px"><div><label>Pretend caller number</label><input id="caller" value="+254712345678"></div>
<div style="flex:0"><button class="btn sec" onclick="reset()">New call</button></div><div style="flex:0"><label><input type="checkbox" id="tts" style="width:auto"> Speak replies</label></div></div>
<div class="chat" id="chat"></div><form class="row" style="margin-top:10px" onsubmit="send(event)"><div style="flex:5"><input id="msg" autocomplete="off" placeholder="Habari, do you have a room this Friday for two?"></div><div style="flex:0"><button class="btn">Send</button></div></form></div>
<div class="card"><h2>Try saying</h2><ul class="small">
<li>"Habari, mna chumba Ijumaa hii kwa watu wawili?"</li><li>"Do you have a room this Friday to Sunday for 2 people?"</li><li>"The lake view one please, my name is Amina Otieno." → "yes, confirm"</li>
<li>"Is breakfast included? How do I get there from Naivasha town?"</li><li>"I want to change my booking to next weekend" / "cancel my booking"</li></ul>
<p class="small muted">Close a room from the overview (or the owner USSD menu) and ask again — the agent will offer alternatives.</p></div></div>
<script>
const slug=${JSON.stringify(p.slug)};let sid=Math.random().toString(36).slice(2);
const chat=document.getElementById('chat');
function add(role,text){const d=document.createElement('div');d.className='line '+role+' t';d.textContent=text;chat.appendChild(d);chat.scrollTop=chat.scrollHeight;
 if(role==='agent'&&document.getElementById('tts').checked&&'speechSynthesis' in window){speechSynthesis.cancel();speechSynthesis.speak(new SpeechSynthesisUtterance(text))}}
async function post(message){const r=await fetch('/api/console',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:sid,message,slug,caller:document.getElementById('caller').value})});return r.json()}
async function reset(){sid=Math.random().toString(36).slice(2);chat.innerHTML='';const r=await post('');add('agent',r.reply||r.error)}
async function send(e){e.preventDefault();const i=document.getElementById('msg');const m=i.value.trim();if(!m)return;i.value='';add('guest',m);const w=document.createElement('div');w.className='line system';w.textContent='…';chat.appendChild(w);
 try{const r=await post(m);w.remove();add('agent',r.reply||r.error);if(r.action&&r.action.type==='hangup')add('system','(call ended)')}catch(err){w.textContent='Error: '+err}}
reset();
</script>`;
  return c.html(layout("Console", body, p, "console"));
});


// ── Integrations: calendar sync with Booking.com, Airbnb, Google Calendar… ──
dashboardRoutes.get("/dashboard/integrations", (c) => {
  const p = current(c);
  if (!p) return c.redirect("/dashboard");
  const q = `?p=${h(p.slug)}`;
  const flash = c.req.query("msg");
  const err = c.req.query("err");
  const rooms = roomTypes.forProperty(p.id);
  const feeds = calendarFeeds.forProperty(p.id);
  const clash = conflicts(p.id);
  const ago = (iso: string | null) => {
    if (!iso) return "never";
    const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : prettyDate(iso.slice(0, 10));
  };
  const roomCards = rooms
    .map((r) => {
      const url = exportUrl(p.id, r.id);
      const mine = feeds.filter((f) => f.room_type_id === r.id);
      const nights = importedNights(r.id);
      const feedRows = mine
        .map(
          (f) => `<tr><td><b>${h(f.name)}</b><div class="small muted" style="word-break:break-all">${h(f.url)}</div></td>
<td>${f.last_status === "ok" ? pill("confirmed", "synced") : f.last_status === "error" ? pill("failed", "error") : pill("held", "waiting")}
<div class="small muted">${ago(f.last_synced_at)}${f.last_status === "ok" ? ` · ${f.events} booking${f.events === 1 ? "" : "s"} · ${f.nights_blocked} night${f.nights_blocked === 1 ? "" : "s"}` : ""}</div>
${f.last_error ? `<div class="small" style="color:var(--red)">${h(f.last_error)}</div>` : ""}</td>
<td style="width:150px;white-space:nowrap"><form method="post" action="/dashboard/integrations/feed/${f.id}/sync${q}" style="display:inline"><button class="btn sm sec">Sync</button></form>
<form method="post" action="/dashboard/integrations/feed/${f.id}/delete${q}" style="display:inline" onsubmit="return confirm('Stop following this calendar? Its nights will open up for phone bookings.')"><button class="btn sm danger">Remove</button></form></td></tr>`,
        )
        .join("");
      const upcoming = nights.slice(0, 8).map((n) => `${prettyDate(n.date)} (${h(n.sources)})`).join(" · ");
      return `<div class="card" style="margin-bottom:16px"><h2>${h(r.name)} <span class="small muted">${r.total_units} room${r.total_units === 1 ? "" : "s"}</span></h2>
<label>Simu Desk calendar link (export) — paste into Booking.com, Airbnb or your booking tool so phone bookings close those nights there</label>
<div class="row"><div style="flex:4"><input readonly value="${h(url)}" onclick="this.select()"></div>
<div style="flex:0"><button type="button" class="btn sm sec" onclick="navigator.clipboard.writeText('${h(url)}');this.textContent='Copied'">Copy</button></div></div>
<label style="margin-top:14px">Calendars Simu Desk follows (import) — their booked nights are taken off sale for phone callers</label>
${feedRows ? `<table>${feedRows}</table>` : `<p class="small muted">None yet.</p>`}
<form method="post" action="/dashboard/integrations/feed${q}" class="row" style="margin-top:10px;border-top:1px dashed var(--line);padding-top:10px">
<input type="hidden" name="room" value="${r.id}">
<div style="flex:3"><label>Calendar link (.ics)</label><input name="url" required placeholder="https://admin.booking.com/hotel/hoteladmin/ical.html?t=…"></div>
<div><label>Name (optional)</label><input name="name" placeholder="e.g. Booking.com"></div>
<div style="flex:0"><button class="btn sm">Add</button></div></form>
${nights.length ? `<p class="small muted" style="margin-top:10px">Taken on other channels: ${upcoming}${nights.length > 8 ? ` and ${nights.length - 8} more nights` : ""}</p>` : ""}
</div>`;
    })
    .join("");
  const clashCard = clash.length
    ? `<div class="card" style="margin-bottom:16px;border-left:4px solid var(--red)"><h2>Double bookings to sort out</h2>
<p class="small">These nights have more guests than rooms, usually because someone booked online and by phone before the calendars synced. Call one of the guests to move them.</p>
<table><tr><th>Night</th><th>Room</th><th>Taken</th><th>From</th></tr>${clash
        .map((x) => `<tr><td>${prettyDate(x.date)}</td><td>${h(x.room.name)}</td><td>${x.taken} of ${x.units}</td><td>${h(x.sources)}</td></tr>`)
        .join("")}</table></div>`
    : "";
  const body = `<h1>Integrations</h1><p class="sub">Keep Simu Desk in step with the other places you sell rooms, so no night is ever sold twice.</p>
${flash ? `<div class="card" style="margin-bottom:16px;border-left:4px solid var(--g)">${h(flash)}</div>` : ""}
${err ? `<div class="card" style="margin-bottom:16px;border-left:4px solid var(--red)">${h(err)}</div>` : ""}
${clashCard}
<div class="card" style="margin-bottom:16px"><h2>Calendar sync (iCal)</h2>
<p class="small">Works with <b>Booking.com</b>, <b>Airbnb</b>, <b>Expedia/Vrbo</b>, <b>Google Calendar</b> and most booking tools. Each room type has two links:</p>
<ul class="small"><li><b>Import</b>: copy each listing's calendar export link (Booking.com: <i>Rates &amp; availability → Sync calendars</i>; Airbnb: <i>Calendar → Availability → Connect to another website</i>) and add it below. Simu Desk downloads it every ${config.calendar.syncMinutes > 0 ? `${config.calendar.syncMinutes} minutes` : "time you press Sync (automatic sync is off)"}.</li>
<li><b>Export</b>: paste the Simu Desk link into the same screen, so nights booked by phone close online too.</li></ul>
<div class="row"><form method="post" action="/dashboard/integrations/sync${q}" style="flex:0"><button class="btn sm"${feeds.length ? "" : " disabled"}>Sync all now</button></form>
<form method="post" action="/dashboard/integrations/rotate${q}" style="flex:0" onsubmit="return confirm('Make new export links? The old ones stop working and must be replaced on Booking.com/Airbnb.')"><button class="btn sm sec">New export links</button></form></div></div>
${roomCards || `<div class="card"><p>Add room types under <a href="/dashboard/settings${q}">Lodge &amp; rooms</a> first.</p></div>`}`;
  return c.html(layout("Integrations", body, p, "integrations"));
});

const back = (p: Property | null, params: Record<string, string> = {}) => {
  const qs = new URLSearchParams({ p: p?.slug ?? "", ...params });
  return `/dashboard/integrations?${qs}`;
};

dashboardRoutes.post("/dashboard/integrations/feed", async (c) => {
  const p = current(c);
  const f = await c.req.parseBody();
  const room = roomTypes.byId(Number(f.room));
  if (!p || !room || room.property_id !== p.id) return c.redirect(back(p, { err: "Room type not found." }));
  try {
    const feed = calendarFeeds.add(room.id, String(f.name ?? ""), String(f.url ?? ""));
    const r = await syncFeed(feed.id);
    return c.redirect(
      back(p, r.ok ? { msg: `${feed.name} connected to ${room.name}: ${r.events} booking${r.events === 1 ? "" : "s"}, ${r.nights} night${r.nights === 1 ? "" : "s"} taken off sale.` } : { err: `${feed.name} added, but the first sync failed: ${r.error}` }),
    );
  } catch (e) {
    return c.redirect(back(p, { err: e instanceof Error ? e.message : String(e) }));
  }
});

dashboardRoutes.post("/dashboard/integrations/feed/:id/sync", async (c) => {
  const p = current(c);
  const feed = calendarFeeds.byId(Number(c.req.param("id")));
  if (!p || !feed || feed.property_id !== p.id) return c.redirect(back(p));
  const r = await syncFeed(feed.id);
  return c.redirect(back(p, r.ok ? { msg: `${feed.name} synced: ${r.events} booking${r.events === 1 ? "" : "s"}, ${r.nights} night${r.nights === 1 ? "" : "s"}.` } : { err: `${feed.name}: ${r.error}` }));
});

dashboardRoutes.post("/dashboard/integrations/feed/:id/delete", (c) => {
  const p = current(c);
  const feed = calendarFeeds.byId(Number(c.req.param("id")));
  if (p && feed && feed.property_id === p.id) calendarFeeds.remove(feed.id);
  return c.redirect(back(p, { msg: feed ? `Stopped following ${feed.name}.` : "" }));
});

dashboardRoutes.post("/dashboard/integrations/sync", async (c) => {
  const p = current(c);
  if (!p) return c.redirect("/dashboard");
  const rs = await syncAllFeeds(p.id);
  const bad = rs.filter((r) => !r.ok).length;
  return c.redirect(back(p, bad ? { err: `${rs.length - bad} of ${rs.length} calendars synced; ${bad} failed (see below).` } : { msg: `All ${rs.length} calendars synced.` }));
});

dashboardRoutes.post("/dashboard/integrations/rotate", (c) => {
  const p = current(c);
  if (p) rotateCalendarToken(p.id);
  return c.redirect(back(p, { msg: "New export links made. Replace the old links on Booking.com/Airbnb." }));
});

