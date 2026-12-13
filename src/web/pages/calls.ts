// Calls: what the receptionist handled, with outcomes, and the full conversation for each call.
import { callCost } from "../../governance";
import type { Hono } from "hono";
import { calls } from "../../repo";
import { db, type CallRecord } from "../../db";
import { escapeHtml as h } from "../../lib/util";
import { bookingForCall, callLanguage, callOutcome } from "../data";
import { current, kes, roomName } from "../ctx";
import { callRow, describeSystemLine, outcomeBadge, stayLine } from "../parts";
import { agentCallButton, outHref, receptionistCallsTab } from "./agentcall";
import { pendingAgentCallbacks } from "../../callbacks";
import { bookingBadge, dialLink, duration, empty, filterBar, href, icon, layout, pageHead, panel, paymentBadge, phone, when } from "../ui";

const voiceLabel = (c: CallRecord) =>
  c.provider === "web-console"
    ? "Test chat in the browser"
    : c.provider === "whatsapp"
      ? c.mode === "chat"
        ? "WhatsApp messages"
        : "WhatsApp call"
    : c.mode === "realtime-sip" || c.mode === "realtime"
      ? "Realtime voice"
      : c.mode === "turn"
        ? "Step-by-step voice"
        : c.mode;

export function registerCalls(r: Hono) {
  r.get("/dashboard/calls", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const scope = c.req.query("scope") ?? "";
    const tests = scope === "tests";
    const pending = pendingAgentCallbacks(p.id).length;
    const tabsFor = (on: string) =>
      `<nav class="tabsbar"><a class="${on === "" ? "on" : ""}" href="${href("/dashboard/calls", p)}">Guest calls</a><a class="${on === "outgoing" ? "on" : ""}" href="${outHref(p)}">Receptionist calls${pending ? ` <span class="tab-n">${pending}</span>` : ""}</a><a class="${on === "tests" ? "on" : ""}" href="${href("/dashboard/calls", p, { scope: "tests" })}">Test chats</a></nav>`;
    if (scope === "outgoing") {
      const t = receptionistCallsTab(p);
      const body = `${pageHead("Calls", "Every call the receptionist took or made, with what happened and what was said.", t.newButton)}
${tabsFor("outgoing")}
${t.body}`;
      return c.html(layout({ title: "Receptionist calls", p, active: "calls", body, after: t.sheets, live: true }));
    }
    // Tests: "Try it out" chats and Simulator calls; everything else is a real call.
    const all = tests
      ? [...calls.recent(p.id, 300).filter((x) => x.provider === "web-console"), ...calls.tests(p.id, 300)].sort((a, b) => b.id - a.id)
      : calls.recent(p.id, 300).filter((x) => x.provider !== "web-console");
    const n = (o: string) => all.filter((x) => callOutcome(x) === o).length;
    const ringbacks = all.filter((x) => x.origin === "callback").length;
    const chips: [string, string, number][] = [
      ["", "All", all.length],
      ["booked", "Booked", n("booked")],
      ["follow", "Needs you", n("follow")],
      ["answered", "Questions answered", n("answered")],
      ["silent", "Hung up early", n("silent")],
      ["callback", "Ring-backs", ringbacks],
      ["live", "On the line", n("live")],
    ];
    const tabs = tabsFor(tests ? "tests" : "");
    const body = `${pageHead("Calls", "Every call the receptionist took or made, with what happened and what was said.")}
${tabs}
${all.length ? filterBar("clist", "Search number or what was said", chips.filter(([v, , k]) => !v || k > 0)) : ""}
<section class="panel">${
      all.length
        ? `<div class="list" id="clist">${all.map((x) => callRow(x, p)).join("")}<p class="no-results">No calls match.</p></div>`
        : tests
          ? empty("console", "No test chats yet", "Chat with the receptionist the way a guest would and the conversations are kept here.", `<a class="btn" href="${href("/dashboard/console", p)}">Open the test chat</a>`)
          : empty("calls", "No calls yet", p.at_number ? `When a guest calls ${h(p.at_number)} the call appears here with a summary and the full conversation.` : "Add your Simu Desk number on the Receptionist page, then calls appear here.")
    }</section>`;
    return c.html(layout({ title: "Calls", p, active: "calls", body, live: true }));
  });

  r.get("/dashboard/calls/:id", (c) => {
    const p = current(c);
    const call = calls.byId(Number(c.req.param("id")));
    if (!call || !p || call.property_id !== p.id) return c.notFound();
    const o = callOutcome(call);
    const lines = calls.transcript(call);
    const b = bookingForCall(call);
    const lang = callLanguage(call);
    const t0 = lines[0] ? Date.parse(lines[0].at) : 0;
    const stamp = (at: string) => {
      const s = Math.max(0, Math.round((Date.parse(at) - t0) / 1000));
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    };
    const convo = lines.length
      ? lines
          .map((l) =>
            l.role === "system"
              ? (() => {
                  const d = describeSystemLine(l.text);
                  return d.raw
                    ? `<details class="sys" data-line><summary>${icon("sparkle", 13, "inl")}${h(d.label)}</summary><code>${h(d.raw)}</code></details>`
                    : `<div class="sys" data-line>${h(d.label)}</div>`;
                })()
              : `<div class="msg ${l.role}" data-line><span class="avatar">${l.role === "agent" ? icon("receptionist", 15) : icon("user", 15)}</span><div><div class="who"><b>${l.role === "agent" ? "Receptionist" : "Guest"}</b><span>${stamp(l.at)}</span></div><div class="bubble" translate="no">${h(l.text)}</div></div></div>`,
          )
          .join("")
      : "";
    const others = db
      .query<CallRecord, [number, string, number]>("SELECT * FROM calls WHERE property_id = ? AND caller = ? AND id != ? ORDER BY id DESC LIMIT 5")
      .all(p.id, call.caller, call.id);
    const canCall = !!call.caller && call.provider !== "web-console";
    const ac = canCall ? agentCallButton(p, { phone: call.caller, sessionId: call.session_id, bookingId: b?.id ?? null, back: `/dashboard/calls/${call.id}`, cls: "btn btn-quiet" }) : null;
    const title = call.provider === "web-console" ? "Test chat" : call.origin === "callback" ? `Ring-back to ${phone(call.caller)}` : call.provider === "whatsapp" ? `WhatsApp ${call.mode === "chat" ? "chat with" : "call from"} ${phone(call.caller)}` : `Call from ${phone(call.caller)}`;
    const body = `<a class="back" href="${href("/dashboard/calls", p, { scope: call.provider === "web-console" ? "tests" : undefined })}">${icon("left", 16)}Calls</a>
<div class="ph"><div><h1>${h(title)}</h1><p class="ph-sub">${when(call.started_at)}${call.duration_seconds ? `, ${duration(call.duration_seconds)}` : ""}${(() => {
      const cost = callCost(call.session_id);
      return cost > 0 ? `, cost KES ${cost < 100 ? cost.toFixed(2) : Math.round(cost)}` : "";
    })()} ${outcomeBadge(o)}</p></div>
<div class="ph-actions">${canCall ? dialLink(call.caller, "Call back", "btn", 16) + ac!.button : ""}${b ? `<a class="btn btn-quiet" href="${href(`/dashboard/bookings/${b.id}`, p)}">${icon("bookings", 16)}Open booking</a>` : ""}</div></div>
<div class="grid g-main">
 <section class="panel"><header class="panel-h"><h2>Conversation</h2>${
   lines.length > 6 ? `<label class="search" style="max-width:240px">${icon("search", 15)}<input type="search" placeholder="Find in conversation" id="tfind" aria-label="Find in conversation"></label>` : ""
 }</header>${convo ? `<div class="convo" id="convo">${convo}</div>` : `<div class="panel-b">${empty("messages", o === "silent" ? "Nothing was said" : "No conversation recorded", o === "silent" ? "The caller hung up before speaking." : "")}</div>`}</section>
 <div class="stack">
  ${panel("Summary", `<p class="prose">${call.summary ? h(call.summary) : o === "live" ? "The call is still going. The summary appears when it ends." : "No summary for this call."}</p>`)}
  ${
    b
      ? panel(
          "Booking from this call",
          `<a class="row" href="${href(`/dashboard/bookings/${b.id}`, p)}" style="padding:0;border:0"><span class="row-main"><span class="row-t">${h(b.guest_name)}<span class="ref">${h(b.ref)}</span></span><span class="row-s">${h(roomName(b.room_type_id))}, ${stayLine(b)}</span><span class="badges" style="margin-top:8px">${bookingBadge(b.status)}${b.status === "confirmed" ? paymentBadge(b.payment_status) : ""}<span class="badge">${kes(p, b.total)}</span></span></span></a>`,
        )
      : ""
  }
  ${panel(
    "Details",
    `<dl class="kv"><dt>Number</dt><dd>${h(phone(call.caller))}</dd><dt>Started</dt><dd>${when(call.started_at)}</dd>${call.duration_seconds ? `<dt>Length</dt><dd>${duration(call.duration_seconds)}</dd>` : ""}<dt>Voice</dt><dd>${h(voiceLabel(call))}</dd>${
      lang ? `<dt>Language</dt><dd>${lang}</dd>` : ""
    }<dt>Type</dt><dd>${call.origin === "callback" ? "Ring-back after a missed call" : call.provider === "web-console" ? "Test chat" : call.mode === "chat" ? "Messages" : "Incoming call"}</dd>${call.cost ? `<dt>Call cost</dt><dd>${h(call.cost)}</dd>` : ""}<dt>Line</dt><dd>${h(call.provider === "sautikit" ? "SautiKit" : call.provider === "web-console" ? "Browser" : call.provider === "whatsapp" ? "WhatsApp" : "Africa's Talking")}</dd></dl>`,
  )}
  ${
    others.length
      ? panel("Earlier calls from this number", `<div class="list">${others.map((x) => callRow(x, p)).join("")}</div>`, { flush: true })
      : ""
  }
 </div>
</div>
<script>(()=>{const i=document.getElementById('tfind');if(!i)return;const lines=[...document.querySelectorAll('#convo [data-line]')].map(el=>{const b=el.querySelector('.bubble')||el;return{el,b,t:b.textContent}});
i.addEventListener('input',()=>{const q=i.value.trim().toLowerCase();let first=null;lines.forEach(({el,b,t})=>{if(!q){b.textContent=t;el.style.opacity='';return}const k=t.toLowerCase().indexOf(q);if(k<0){b.textContent=t;el.style.opacity='.35';return}el.style.opacity='';b.innerHTML='';b.append(t.slice(0,k));const m=document.createElement('mark');m.textContent=t.slice(k,k+q.length);b.append(m,t.slice(k+q.length));first=first||el});if(first)first.scrollIntoView({block:'center',behavior:'smooth'})})})()</script>`;
    return c.html(layout({ title, p, active: "calls", body, live: call.status === "active", after: ac?.sheet ?? "" }));
  });
}

