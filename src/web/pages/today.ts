// Today: what needs the owner, who is arriving, which rooms are free tonight, what the receptionist did.
import { describeState, keyHealth, keyUsable } from "../../ai/keys";
import type { Hono } from "hono";
import { config } from "../../config";
import { calls } from "../../repo";
import { escapeHtml as h, today } from "../../lib/util";
import { allBookings, arrivals, callbackRepo, conflicts, departuresOn, failedDeposits, feedErrors, goLiveChecks, heldBookings, inHouse, needsFollowUp, type Attention } from "../data";
import { current, go, kes, roomName } from "../ctx";
import { bookingRow, callRow, closeSheets, keyBoard, newBookingSheet, QUOTE_SCRIPT } from "../parts";
import { agentCallButton, pendingAgentCalls } from "./agentcall";
import { taskAttention } from "./requests";
import { ownerTasks } from "../../tasks";
import { badge, dateLabel, dialLink, empty, href, icon, initials, layout, panel, phone, plural, when } from "../ui";
import { occupancy } from "../../booking";
import { properties } from "../../repo";

function greetingWord() {
  const hr = Number(new Date().toLocaleString("en-GB", { timeZone: config.timezone, hour: "2-digit", hour12: false }));
  return hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
}

export function registerToday(r: Hono) {
  r.get("/dashboard", (c) => {
    const p = current(c);
    if (!p)
      return c.html(
        layout({
          title: "Welcome",
          p: null,
          active: "today",
          body: `<div class="panel">${empty("rooms", "No lodge yet", "Restart Simu Desk with an empty database to create the demo lodge, or run <code>bun run seed</code>.")}</div>`,
        }),
      );
    const t = today();
    const occ = occupancy(p.id, t);
    const total = occ.reduce((s, o) => s + o.room.total_units, 0);
    const free = occ.reduce((s, o) => s + o.free, 0);
    const arr = arrivals(p.id, t);
    const dep = departuresOn(p.id, t);
    const staying = inHouse(p.id, t);
    const recent = calls.recent(p.id, 40).filter((x) => x.provider !== "web-console");
    const todayCalls = recent.filter((x) => new Date(x.started_at).toLocaleDateString("en-CA", { timeZone: config.timezone }) === t);
    const bookedByPhone = todayCalls.filter((x) => x.booking_id).length;
    const upcoming = allBookings(p.id, "upcoming").filter((b) => b.status === "confirmed" || b.status === "held");
    const paid = upcoming.filter((b) => b.payment_status === "paid" || b.payment_status === "demo_paid").reduce((s, b) => s + b.deposit, 0);
    const confirmedValue = upcoming.filter((b) => b.status === "confirmed").reduce((s, b) => s + b.total, 0);
    const cbs = callbackRepo.recent(p.id, 20);
    const recovered = cbs.filter((x) => x.status === "answered").length;

    // ── What needs the owner ──
    const items: Attention[] = [];
    const agentSheets: string[] = [];
    const agentBtn = (o: Parameters<typeof agentCallButton>[1]) => {
      const x = agentCallButton(p, o);
      agentSheets.push(x.sheet);
      return x.button;
    };
    const q = (path: string, extra = {}) => href(path, p, extra);
    if (!p.ai_enabled)
      items.push({
        tone: "warn",
        icon: "power",
        title: "The receptionist is paused",
        text: `Calls to ${h(p.at_number || "your Simu Desk number")} go straight to ${h(p.owner_name || "you")}. Nobody else will answer them.`,
        actions: `<form method="post" action="${q("/dashboard/ai")}">${`<input type="hidden" name="on" value="1"><input type="hidden" name="_to" value="/dashboard">`}<button class="btn btn-sm">Turn the receptionist on</button></form>`,
      });
    // The to-do list first: approvals and guests who asked for the owner.
    const waiting = new Set(ownerTasks.open(p.id).map((t) => t.booking_id));
    const asked = new Set(ownerTasks.open(p.id).map((t) => t.session_id).filter(Boolean));
    for (const x of taskAttention(p, "/dashboard", agentSheets)) items.push(x);
    for (const b of heldBookings(p.id).filter((x) => !waiting.has(x.id)))
      items.push({
        tone: "warn",
        icon: "clock",
        title: `${h(b.guest_name)} hasn't confirmed yet`,
        text: `${h(roomName(b.room_type_id))}, ${dateLabel(b.check_in)} – ${dateLabel(b.check_out)}. The room is held for a few minutes while they confirm.`,
        actions: `<form method="post" action="${q(`/dashboard/bookings/${b.id}/confirm`)}"><input type="hidden" name="_to" value="/dashboard"><button class="btn btn-sm">Confirm for them</button></form><a class="btn btn-quiet btn-sm" href="${q(`/dashboard/bookings/${b.id}`)}">View</a>`,
      });
    for (const b of failedDeposits(p.id))
      items.push({
        tone: "bad",
        icon: "wallet",
        title: `${h(b.guest_name)}'s ${b.mpesa_checkout_id?.startsWith("momo:") ? "MTN MoMo" : b.mpesa_checkout_id?.startsWith("airtel:") ? "Airtel Money" : "M-Pesa"} deposit didn't go through`,
        text: `${kes(p, b.deposit)} for ${h(b.ref)}, arriving ${dateLabel(b.check_in)}. The booking is still confirmed.`,
        actions: `${dialLink(b.guest_phone, `Call ${h(b.guest_name.split(" ")[0]!)}`)}<a class="btn btn-quiet btn-sm" href="${q(`/dashboard/bookings/${b.id}`)}">View booking</a>`,
      });
    for (const x of conflicts(p.id).slice(0, 3))
      items.push({
        tone: "bad",
        icon: "alert",
        title: `${h(x.room.name)} is overbooked on ${dateLabel(x.date)}`,
        text: `${x.taken} taken for ${x.units} room${x.units === 1 ? "" : "s"}. Someone booked on ${h(x.sources)} and here before the calendars synced. Move one guest.`,
        actions: `<a class="btn btn-sm" href="${q("/dashboard/calendar", { from: x.date, day: x.date })}">Open the calendar</a>`,
      });
    for (const f of feedErrors(p.id))
      items.push({
        tone: "warn",
        icon: "refresh",
        title: `${h(f.name)} calendar isn't syncing`,
        text: `Last good sync ${when(f.last_synced_at)}. Nights booked there may still be offered to callers.`,
        actions: `<a class="btn btn-quiet btn-sm" href="${q("/dashboard/integrations")}">Check the connection</a>`,
      });
    for (const cb of cbs.filter((x) => (x.status === "no_answer" || x.status === "failed") && Date.now() - Date.parse(x.created_at) < 3 * 86_400_000).slice(0, 3))
      items.push({
        tone: "warn",
        icon: "missed",
        title: `Missed guest: ${h(phone(cb.guest_phone))}`,
        text: `The receptionist rang back ${when(cb.updated_at)} but nobody answered. They were sent an SMS.`,
        actions: dialLink(cb.guest_phone, "Call back") + agentBtn({ phone: cb.guest_phone, sessionId: cb.source_session_id, purpose: "answer_question", back: "/dashboard" }),
      });
    for (const call of recent.filter((x) => !asked.has(x.session_id) && needsFollowUp(x.summary) && Date.now() - Date.parse(x.started_at) < 2 * 86_400_000).slice(0, 3))
      items.push({
        tone: "info",
        icon: "calls",
        title: `Follow up with ${h(phone(call.caller))}`,
        text: h(call.summary),
        actions: `${dialLink(call.caller, "Call")}${agentBtn({ phone: call.caller, sessionId: call.session_id, purpose: "answer_question", back: "/dashboard" })}<a class="btn btn-quiet btn-sm" href="${q(`/dashboard/calls/${call.id}`)}">Read the call</a>`,
      });
    for (const x of pendingAgentCalls(p)) items.push({ tone: "info", icon: "calls", ...x });
    // The lodge's own AI keys that are used up, refused or running low.
    for (const k of keyHealth.forProperty(p.id)) {
      const out = !keyUsable(k.ref) && k.state !== "busy";
      if (!out && k.state !== "low") continue;
      items.push({
        tone: out ? "bad" : "warn",
        icon: "key",
        title: out ? `${h(k.label)}: ${k.state === "invalid" ? "key refused" : "used up"}` : `${h(k.label)} is running low`,
        text: `${h(describeState(k))}.${out ? " Calls use the next key in your list meanwhile, or come to you if none is allowed." : " Top it up or add another key so calls aren't interrupted."}`,
        actions: `<a class="btn btn-quiet btn-sm" href="${q("/dashboard/integrations")}#voice">See your keys</a>`,
      });
    }
    const setup = goLiveChecks(p).filter((x) => !x.done && !x.optional);
    if (setup.length)
      items.push({
        tone: "info",
        icon: "setup",
        title: `${plural(setup.length, "step")} left before you go live`,
        // Each title in its own span, so a translated dashboard translates them one by one.
        text: setup.map((s) => `<span class="li">${s.title}</span>`).slice(0, 3).join(", ") + (setup.length > 3 ? "…" : "."),
        actions: `<a class="btn btn-quiet btn-sm" href="${q("/dashboard/setup")}">Open the checklist</a>`,
      });

    const attention = items.length
      ? `<div class="attn">${items
          .map(
            (it) => `<div class="attn-i"><span class="attn-ic ${it.tone === "warn" ? "" : it.tone}">${icon(it.icon, 17)}</span><div class="attn-b"><b>${it.title}</b><p>${it.text}</p><div class="attn-a">${it.actions}</div></div></div>`,
          )
          .join("")}</div>`
      : `<div class="calm">${icon("check", 20)}<span>Nothing needs you right now. ${p.ai_enabled ? "The receptionist is answering calls." : ""}</span></div>`;

    // ── Guests today ──
    const guestLine = (b: (typeof arr)[number], kind: "in" | "out" | "stay") =>
      `<a class="row g-row" href="${q(`/dashboard/bookings/${b.id}`)}"><span class="avatar">${h(initials(b.guest_name))}</span><span class="row-main"><span class="row-t">${h(b.guest_name)}</span><span class="row-s">${h(roomName(b.room_type_id))}${b.units > 1 ? ` ×${b.units}` : ""}, ${plural(b.guests, "guest")}${
        kind === "stay" ? `, leaves ${dateLabel(b.check_out)}` : kind === "in" ? `, from ${h(p.checkin_time)}` : `, by ${h(p.checkout_time)}`
      }</span></span><span class="row-r">${
        kind === "in"
          ? b.status === "held"
            ? badge("warn", "Not confirmed")
            : b.payment_status === "paid" || b.payment_status === "demo_paid"
              ? badge("ok", "Deposit paid")
              : b.deposit
                ? badge("warn", `${kes(p, b.total)} due`)
                : ""
          : ""
      }</span></a>`;
    const guests = `${
      arr.length
        ? `<p class="sub-h">${icon("arrival", 16)}Arriving <span>${arr.length}</span></p><div class="list">${arr.map((b) => guestLine(b, "in")).join("")}</div>`
        : ""
    }${dep.length ? `<p class="sub-h">${icon("departure", 16)}Leaving <span>${dep.length}</span></p><div class="list">${dep.map((b) => guestLine(b, "out")).join("")}</div>` : ""}${
      staying.length ? `<p class="sub-h">${icon("door", 16)}Staying on <span>${staying.length}</span></p><div class="list">${staying.map((b) => guestLine(b, "stay")).join("")}</div>` : ""
    }`;

    const next = upcoming.filter((b) => b.check_in > t).slice(0, 5);
    const recentCalls = recent.slice(0, 5);
    const first = (p.owner_name || "").split(" ")[0];
    const longDate = new Date().toLocaleDateString("en-GB", { timeZone: config.timezone, weekday: "long", day: "numeric", month: "long" });

    const body = `
<div class="hello"><div><h1>${greetingWord()}${first ? `, ${h(first)}` : ""}</h1><p>${longDate} at ${h(p.name)}</p></div>
<div class="ph-actions"><button class="btn" data-open="new-booking">${icon("plus", 17)}Add booking</button></div></div>

<div class="facts">
 <a class="fact" href="${q("/dashboard/calendar")}"><div class="fact-n num">${free}<small> of ${total}</small></div><div class="fact-l">rooms free tonight</div></a>
 <a class="fact" href="${q("/dashboard/bookings", { show: "arriving" })}"><div class="fact-n num">${arr.length}</div><div class="fact-l">${arr.length === 1 ? "guest" : "guests"} arriving today</div></a>
 <a class="fact" href="${q("/dashboard/calls")}"><div class="fact-n num">${todayCalls.length}</div><div class="fact-l">calls answered today${bookedByPhone ? `, ${bookedByPhone} booked` : ""}</div></a>
 <a class="fact" href="${q("/dashboard/bookings")}"><div class="fact-n num">${kes(p, paid)}</div><div class="fact-l">deposits in, ${kes(p, confirmedValue)} booked ahead</div></a>
</div>

<div class="grid g-main">
<div class="stack">
 ${panel("Needs you", attention, { flush: true, cls: items.some((x) => x.tone === "bad") ? "danger" : items.length ? "alert" : "" })}
 ${panel(`Tonight, ${dateLabel(t)}`, keyBoard(p, t, { actions: true }) || empty("rooms", "No rooms yet", "Add your room types and prices so the receptionist can sell them.", `<a class="btn" href="${q("/dashboard/rooms")}">Add rooms</a>`), {
   flush: true,
   action: `<a class="link-more" href="${q("/dashboard/calendar")}">Calendar${icon("right", 15)}</a>`,
 })}
 ${panel(
   "Latest calls",
   recentCalls.length
     ? `<div class="list">${recentCalls.map((x) => callRow(x, p)).join("")}</div>`
     : empty("calls", "No calls yet", p.at_number ? `When a guest calls ${h(p.at_number)}, the conversation shows up here.` : "Add your Simu Desk number, then calls show up here.", `<a class="btn btn-quiet" href="${q("/dashboard/console")}">Try the receptionist yourself</a>`),
   { flush: true, action: `<a class="link-more" href="${q("/dashboard/calls")}">All calls${icon("right", 15)}</a>` },
 )}
</div>
<div class="stack">
 ${panel("Guests today", guests || empty("door", "A quiet day", "No arrivals or departures today."), { flush: !!guests })}
 ${panel(
   "Coming up",
   next.length ? `<div class="list">${next.map((b) => bookingRow(b, p, { compact: true })).join("")}</div>` : empty("bookings", "No upcoming bookings", "New bookings from calls appear here the moment the guest confirms."),
   { flush: true, action: `<a class="link-more" href="${q("/dashboard/bookings")}">All bookings${icon("right", 15)}</a>` },
 )}
 ${panel(
   `Missed calls${recovered ? ` ${badge("ok", `${recovered} recovered`)}` : ""}`,
   `<p class="prose small" style="padding:0 20px 8px">${
     p.forwarding_enabled
       ? `Calls ${h(p.owner_name || "you")} can't answer are forwarded here.`
       : `Calls to your own phone aren't forwarded yet. <a href="${q("/dashboard/receptionist#missed")}">Set it up</a>.`
   } ${p.auto_callback ? "Guests who hang up before speaking get a ring-back." : "Automatic ring-backs are off."}</p>${
     cbs.length
       ? `<div class="list">${cbs
           .slice(0, 5)
           .map((cb) => {
             const st: Record<string, [string, string]> = {
               scheduled: ["warn", "Ringing back soon"],
               dialing: ["info", "Ringing now"],
               answered: ["ok", "Answered"],
               no_answer: ["bad", "No answer, SMS sent"],
               failed: ["bad", "Couldn't call, SMS sent"],
               cancelled: ["muted", "They called again"],
             };
             const [tone, label] = st[cb.status] ?? ["muted", cb.status];
             return `<div class="row g-row" data-search="${h(cb.guest_phone)}"><span class="avatar back">${icon("outgoing", 16)}</span><span class="row-main"><span class="row-t">${h(phone(cb.guest_phone))}</span><span class="row-s">${when(cb.created_at)}, ${h(cb.reason.split(";")[0]!)}</span></span><span class="row-r">${badge(tone as any, label)}</span></div>`;
           })
           .join("")}</div>`
       : `<p class="prose small muted" style="padding:0 20px 16px">No missed calls yet.</p>`
   }`,
   { flush: true },
 )}
</div>
</div>`;
    return c.html(layout({ title: "Today", p, active: "today", body, live: true, after: newBookingSheet(p) + closeSheets(p, t, "/dashboard") + agentSheets.join("") + QUOTE_SCRIPT }));
  });

  // Quick receptionist on/off (also used from the Receptionist page).
  r.post("/dashboard/ai", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const on = f.on === "1";
    properties.update(p.id, { ai_enabled: on ? 1 : 0 });
    const to = String(f._to ?? "/dashboard/receptionist");
    return go(c, p, /^\/dashboard[\w/#-]*$/.test(to) ? to : "/dashboard/receptionist", {
      msg: on ? "Receptionist is answering calls again." : "Receptionist paused. Calls now go to your phone.",
    });
  });
}

