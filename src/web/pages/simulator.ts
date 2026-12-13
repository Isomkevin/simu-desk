// Simulator: call the receptionist from the on-screen phone before guests do. Test calls and everything they make
// (bookings, texts, owner alerts, to-dos) are kept out of the lodge's records (src/lib/testscope.ts).
import type { Hono } from "hono";
import { db, type Booking, type MessageRecord } from "../../db";
import { calls, roomTypes } from "../../repo";
import { escapeHtml as h, prettyDate } from "../../lib/util";
import { ownerTasks, TASK_TITLES } from "../../tasks";
import { current, go } from "../ctx";
import { callRow } from "../parts";
import { badge, BOOKING_STATUS, confirmForm, empty, href, icon, layout, pageHead, panel, phone, when } from "../ui";

const testBookings = (pid: number) =>
  db.query<Booking, [number]>("SELECT * FROM bookings WHERE property_id = ? AND is_test = 1 ORDER BY id DESC LIMIT 20").all(pid);
const testTexts = (pid: number) =>
  db.query<MessageRecord, [number]>("SELECT * FROM messages WHERE property_id = ? AND is_test = 1 ORDER BY id DESC LIMIT 30").all(pid);

/** Removes every Simulator test call and what it made. Real records are never touched. */
export function clearTestData(pid: number): number {
  const tx = db.transaction(() => {
    let n = 0;
    n += db.query("DELETE FROM owner_tasks WHERE property_id = ? AND is_test = 1").run(pid).changes;
    n += db.query("DELETE FROM messages WHERE property_id = ? AND is_test = 1").run(pid).changes;
    n += db.query("DELETE FROM bookings WHERE property_id = ? AND is_test = 1").run(pid).changes;
    n += db.query("DELETE FROM calls WHERE property_id = ? AND is_test = 1").run(pid).changes;
    return n;
  });
  return tx();
}

export function registerSimulator(r: Hono) {
  r.get("/dashboard/simulator", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const tests = calls.tests(p.id, 20);
    const bookings = testBookings(p.id);
    const texts = testTexts(p.id);
    const todos = ownerTasks.tests(p.id);
    const real = db.query<{ n: number }, [number]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND is_test = 0 AND provider NOT IN ('web-console', 'brain-test') AND mode != 'voice-test'").get(p.id)!.n;
    const phonePage = href("/dashboard/burn", p);

    const how = `<ol class="sim-steps">
<li><b>Open the phone.</b> The Live call page has a phone on the right that calls your receptionist.</li>
<li><b>Talk like a guest.</b> Book a room, ask about breakfast, change your dates, switch language, pay the deposit on the on-screen M-Pesa prompt.</li>
<li><b>Watch what it does.</b> The desk screen, the transcript and the texts on the phone show every step.</li></ol>
<div class="form-foot" style="justify-content:flex-start"><a class="btn" href="${phonePage}">${icon("calls", 16)}Open the phone</a><a class="btn btn-quiet" href="${href("/dashboard/console", p)}">Or type instead</a></div>`;

    const callsList = tests.length
      ? `<div class="list">${tests.map((x) => callRow(x, p)).join("")}</div>`
      : empty("calls", "No test calls yet", "Your test calls appear here, not under Calls.");

    const made = [
      bookings.length
        ? `<p class="sub-h">${icon("bookings", 16)}Bookings <span>${bookings.length}</span></p><div class="list">${bookings
            .map(
              (b) =>
                `<div class="row g-row"><span class="avatar back">${icon("bookings", 16)}</span><span class="row-main"><span class="row-t">${h(b.guest_name)} <span class="muted small">${h(b.ref)}</span></span><span class="row-s" translate="no">${h(roomTypes.byId(b.room_type_id)?.name ?? "Room")}, ${prettyDate(b.check_in)} – ${prettyDate(b.check_out)}</span></span><span class="row-r">${badge(...(BOOKING_STATUS[b.status] ?? ["muted", b.status]))}${b.payment_status === "demo_paid" || b.payment_status === "paid" ? badge("ok", "Deposit paid") : ""}</span></div>`,
            )
            .join("")}</div>`
        : "",
      texts.length
        ? `<p class="sub-h">${icon("messages", 16)}Texts <span>${texts.length}</span></p><div class="list">${texts
            .slice(0, 5)
            .map(
              (m) =>
                `<div class="row g-row"><span class="avatar back">${icon(m.to_phone === p.owner_phone ? "user" : "messages", 16)}</span><span class="row-main"><span class="row-t">${m.to_phone === p.owner_phone ? "To you" : `To ${h(phone(m.to_phone))}`} <span class="muted small">· ${when(m.created_at)}</span></span><span class="row-s" translate="no">${h(m.body.slice(0, 140))}${m.body.length > 140 ? "…" : ""}</span></span></div>`,
            )
            .join("")}</div>`
        : "",
      todos.length
        ? `<p class="sub-h">${icon("check", 16)}For your to-do list <span>${todos.length}</span></p><div class="list">${todos
            .map((t) => `<div class="row g-row"><span class="avatar back">${icon("check", 16)}</span><span class="row-main"><span class="row-t">${TASK_TITLES[t.kind]}</span><span class="row-s" translate="no">${h(t.detail)}</span></span></div>`)
            .join("")}</div>`
        : "",
    ].join("");
    const anything = tests.length + bookings.length + texts.length + todos.length > 0;
    const clear = anything
      ? `<div style="padding:12px 20px 18px">${confirmForm(href("/dashboard/simulator/clear", p), `${icon("trash", 15)}Clear test data`, "Removes every test call, booking, text and to-do. Your real records aren't touched.", { title: "Clear test data?", confirmLabel: "Clear" })}</div>`
      : "";

    const realCall = `<p class="prose small">The Simulator runs the real receptionist, bookings and rules, but nothing leaves Simu Desk: no real texts, no real M-Pesa charge, and no phone-network sound. So when you're done testing, ring your real number once from your own phone${p.at_number ? `: <b>${h(phone(p.at_number))}</b>` : ""}.</p>
<ul class="rules" style="margin-top:10px">
<li>${icon("messages", 16)}<span>The booking text reaches your phone.</span></li>
<li>${icon("wallet", 16)}<span>The M-Pesa prompt appears. Cancel it, or cancel the booking afterwards.</span></li>
<li>${icon("volume", 16)}<span>The receptionist sounds clear on the phone line.</span></li></ul>
<p class="note${real ? " ok" : ""}" style="margin-top:12px">${icon(real ? "check" : "info", 16)}<span>${
      real ? `${real} real call${real === 1 ? "" : "s"} received so far. The line works.` : p.at_number ? "No real call yet." : `Add your Simu Desk number first, under <a href="${href("/dashboard/receptionist", p)}">Receptionist</a>.`
    }</span></p>`;

    const body = `<a class="back" href="${href("/dashboard/settings", p)}">${icon("left", 16)}Settings</a>
${pageHead("Simulator", "Call your receptionist from an on-screen phone before guests do. Test calls, and the bookings and texts they make, stay out of your records.", `<a class="btn" href="${phonePage}">${icon("calls", 16)}Open the phone</a>`)}
<div class="grid g-main">
<div class="stack">
 ${panel("How to test", how)}
 ${panel("Test calls", callsList, { flush: true })}
 ${anything ? panel("What the tests made", made + clear, { flush: true, sub: "Kept apart from Bookings, Messages, To do and your stats." }) : ""}
</div>
<div class="stack">
 ${panel("Then call your real number once", realCall)}
</div></div>`;
    return c.html(layout({ title: "Simulator", p, active: "settings", body, live: true }));
  });

  r.post("/dashboard/simulator/clear", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const n = clearTestData(p.id);
    return go(c, p, "/dashboard/simulator", { msg: n ? "Test data cleared." : "There was no test data." });
  });
}
