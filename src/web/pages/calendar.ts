// Calendar: two weeks of every room type at a glance; pick a night to see who's in and close rooms.
import type { Hono } from "hono";
import { roomTypes } from "../../repo";
import { addDays, escapeHtml as h, isIsoDate, today } from "../../lib/util";
import { arrivals, bookingsOnNight, departuresOn, grid, nightCell } from "../data";
import { current } from "../ctx";
import { bookingRow, closeSheets, keyBoard, newBookingSheet, QUOTE_SCRIPT } from "../parts";
import { badge, dateLabel, empty, href, icon, layout, pageHead, panel, plural } from "../ui";
import type { Booking } from "../../db";

export function registerCalendar(r: Hono) {
  r.get("/dashboard/calendar", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const t = today();
    const qFrom = c.req.query("from");
    const from = qFrom && isIsoDate(qFrom) ? qFrom : t;
    const days = 14;
    const qDay = c.req.query("day");
    const day = qDay && isIsoDate(qDay) ? qDay : from;
    const rows = grid(p.id, from, days);
    const dates = Array.from({ length: days }, (_, i) => addDays(from, i));
    const wk = (d: string) => [0, 6].includes(new Date(d + "T12:00:00Z").getUTCDay());
    const head = dates
      .map((d) => {
        const dt = new Date(d + "T12:00:00Z");
        return `<th class="${d === t ? "today" : ""} ${wk(d) ? "wkend" : ""}" scope="col">${dt.toLocaleDateString("en-GB", { weekday: "short", timeZone: "UTC" })}<b>${dt.getUTCDate()}</b></th>`;
      })
      .join("");
    const body_rows = rows
      .map(
        ({ room, cells }) =>
          `<tr><th class="rt" scope="row"><b>${h(room.name)}</b><small>${plural(room.total_units, "room")}</small></th>${cells
            .map((cell) => {
              const pips = [
                ...Array(cell.confirmed).fill("booked"),
                ...Array(cell.held).fill("held"),
                ...Array(cell.other).fill("other"),
                ...Array(cell.closed).fill("closed"),
                ...Array(cell.free).fill(""),
              ]
                .map((k) => `<i class="${k}"></i>`)
                .join("");
              const cls = cell.over ? "over" : cell.free === 0 ? "full" : "";
              const label = `${room.name}, ${dateLabel(cell.date)}: ${cell.free} of ${cell.total} free`;
              return `<td class="${wk(cell.date) ? "wkend" : ""}"><a class="cell ${cls}${cell.date === day ? " sel" : ""}" href="${href("/dashboard/calendar", p, { from: from === t ? undefined : from, day: cell.date })}#day" aria-label="${h(label)}" title="${h(label)}"><span class="fr">${cell.over ? "!" : cell.free}</span><span class="pips">${pips}</span></a></td>`;
            })
            .join("")}</tr>`,
      )
      .join("");
    const rangeLabel = `${new Date(from + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })} – ${new Date(addDays(from, days - 1) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`;
    const prev = addDays(from, -7) < t ? (from > t ? t : null) : addDays(from, -7);
    const nav = `<div class="cal-nav">${
      prev ? `<a class="btn btn-quiet btn-sm" href="${href("/dashboard/calendar", p, { from: prev === t ? undefined : prev })}" aria-label="Earlier">${icon("left", 16)}</a>` : `<span class="btn btn-quiet btn-sm" aria-disabled="true" style="opacity:.4">${icon("left", 16)}</span>`
    }<span class="cal-range">${rangeLabel}</span><a class="btn btn-quiet btn-sm" href="${href("/dashboard/calendar", p, { from: addDays(from, 7) })}" aria-label="Later">${icon("right", 16)}</a>${
      from !== t ? `<a class="btn btn-quiet btn-sm" href="${href("/dashboard/calendar", p)}">Today</a>` : ""
    }<form class="inline" method="get" action="/dashboard/calendar"><input type="hidden" name="p" value="${h(p.slug)}"><label class="sr" for="jump">Jump to date</label><input id="jump" type="date" name="from" min="${t}" value="${from}" onchange="this.form.submit()" style="min-height:32px;padding:4px 8px;width:auto"></form></div>`;

    // Selected night
    const rooms = roomTypes.forProperty(p.id);
    const staying = new Map<number, Booking>();
    for (const rt of rooms) for (const b of bookingsOnNight(rt.id, day)) staying.set(b.id, b);
    const arr = arrivals(p.id, day);
    const dep = departuresOn(p.id, day);
    const other = rooms.map((rt) => ({ rt, c: nightCell(rt, day) })).filter((x) => x.c.other > 0);
    const dayPanel = panel(
      `${new Date(day + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}${day === t ? ` ${badge("brand", "Tonight")}` : ""}`,
      `${keyBoard(p, day, { actions: true })}
<div class="day-lists">
 <div><p class="sub-h">${icon("arrival", 16)}Arriving <span>${arr.length}</span></p>${arr.length ? `<div class="list">${arr.map((b) => bookingRow(b, p, { compact: true })).join("")}</div>` : `<p class="muted small pad">Nobody.</p>`}</div>
 <div><p class="sub-h">${icon("departure", 16)}Leaving <span>${dep.length}</span></p>${dep.length ? `<div class="list">${dep.map((b) => bookingRow(b, p, { compact: true })).join("")}</div>` : `<p class="muted small pad">Nobody.</p>`}</div>
 <div><p class="sub-h">${icon("moon", 16)}In for the night <span>${staying.size}</span></p>${
   staying.size ? `<div class="list">${[...staying.values()].map((b) => bookingRow(b, p, { compact: true })).join("")}</div>` : `<p class="muted small pad">No Simu Desk guests.</p>`
 }${other.length ? `<p class="muted small pad">Also taken on other channels: ${other.map((x) => `${h(x.rt.name)} ×${x.c.other} (${h(x.c.otherSources)})`).join(", ")}.</p>` : ""}</div>
</div>`,
      { flush: true, id: "day", action: day >= t ? `<button class="btn btn-sm" data-open="new-booking">${icon("plus", 15)}Book this night</button>` : "" },
    );
    const back = `/dashboard/calendar?day=${day}${from !== t ? `&from=${from}` : ""}#day`;
    const body = `${pageHead("Calendar", "Free rooms for each night. Pick a night to see who's staying, or close rooms you don't want sold.", `<button class="btn" data-open="new-booking">${icon("plus", 17)}Add booking</button>`)}
${
  rooms.length
    ? `<section class="panel" style="margin-bottom:16px"><header class="panel-h" style="padding-bottom:14px">${nav}<div class="legend" style="border:0;padding:0"><span><i class="booked"></i>Booked</span><span><i class="held"></i>Awaiting confirmation</span><span><i class="other"></i>Other channels</span><span><i class="closed"></i>Closed</span><span><i></i>Free</span></div></header>
<div class="cal-wrap"><table class="cal"><thead><tr><th class="rt" scope="col"><span class="muted small">Free rooms</span></th>${head}</tr></thead><tbody>${body_rows}</tbody></table></div></section>
${dayPanel}`
    : `<section class="panel">${empty("rooms", "Add rooms to see the calendar", "Each room type gets a row showing how many are free every night.", `<a class="btn" href="${href("/dashboard/rooms", p)}">Add rooms</a>`)}</section>`
}`;
    return c.html(
      layout({
        title: "Calendar",
        p,
        active: "calendar",
        body,
        live: true,
        after: newBookingSheet(p, day >= t ? day : t) + closeSheets(p, day, back) + QUOTE_SCRIPT,
      }),
    );
  });
}

