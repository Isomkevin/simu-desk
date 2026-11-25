// Rooms & rates: the room types the receptionist sells, their nightly rates, capacity and the deposit rule.
import type { Hono } from "hono";
import type { Property, RoomType } from "../../db";
import { roomTypes } from "../../repo";
import { escapeHtml as h, today } from "../../lib/util";
import { bookingsCount, nightCell } from "../data";
import { current, hidden, kes } from "../ctx";
import { closeSheets, keySet } from "../parts";
import { confirmForm, empty, field, href, icon, input, layout, pageHead, panel, plural, sheet, textarea } from "../ui";

function roomForm(p: Property, r: RoomType | null, id: string): string {
  return `<form method="post" action="${href(r ? `/dashboard/settings/room/${r.id}` : "/dashboard/settings/room", p)}" class="form" id="${id}">${hidden("_to", "/dashboard/rooms")}
${field("Name guests will hear", input("name", r?.name ?? "", 'required maxlength="60" placeholder="e.g. Lake View Cottage"'))}
${field("Description", textarea("description", r?.description ?? "", 'rows="3" placeholder="Bed size, view, bathroom, what makes it special"'), "The receptionist reads this when a guest asks what the room is like.")}
<div class="form-row">
${field("Nightly rate", `<span class="prefix"><span>${h(p.currency)}</span><input name="price_per_night" type="number" min="0" step="50" inputmode="numeric" value="${r?.price_per_night ?? ""}" required></span>`, "Per room, per night.")}
${field("Sleeps", `<input name="capacity" type="number" min="1" max="20" value="${r?.capacity ?? 2}" required>`, "Guests per room.")}
${field("How many of this room", `<input name="total_units" type="number" min="1" max="200" value="${r?.total_units ?? 1}" required>`, "Identical rooms you have.")}
</div>
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${r ? "Save room" : "Add room"}</button></div></form>`;
}

export function registerRooms(r: Hono) {
  r.get("/dashboard/rooms", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const rooms = roomTypes.forProperty(p.id);
    const t = today();
    const total = rooms.reduce((s, x) => s + x.total_units, 0);
    const cards = rooms
      .map((rt) => {
        const cell = nightCell(rt, t);
        const n = bookingsCount(rt.id);
        return `<div class="room-card"><div><h3 style="font-size:17px">${h(rt.name)}</h3>${rt.description ? `<p class="prose small" style="margin-top:4px">${h(rt.description)}</p>` : `<p class="small" style="margin-top:4px;color:var(--acacia-ink)">${icon("info", 14, "inl")}No description yet. Guests often ask what the room is like.</p>`}
<div class="facts-inline"><span>${icon("user", 15)}Sleeps ${rt.capacity}</span><span>${icon("door", 15)}${plural(rt.total_units, "room")}</span><span>${icon("moon", 15)}${cell.free} free tonight</span><span>${icon("bookings", 15)}${plural(n, "booking")}</span></div>
<div style="margin-top:12px">${keySet(cell)}</div></div>
<div class="room-side"><div class="price num">${kes(p, rt.price_per_night)}<small> a night</small></div>${p.deposit_percent ? `<div class="muted small">${kes(p, Math.round((rt.price_per_night * p.deposit_percent) / 100))} deposit a night</div>` : ""}
<div class="room-acts"><button class="btn btn-quiet btn-sm" data-open="edit-${rt.id}">${icon("edit", 15)}Edit</button><button class="btn btn-quiet btn-sm" data-open="close-${rt.id}">Close tonight</button></div></div></div>`;
      })
      .join("");
    const deposit = `<form method="post" action="${href("/dashboard/settings/property", p)}" class="form">${hidden("_to", "/dashboard/rooms")}${hidden("_msg", "Deposit rule saved.")}
<div class="form-row" style="align-items:end">${field("Deposit asked at booking", `<span class="prefix"><input name="deposit_percent" type="number" min="0" max="100" step="5" value="${p.deposit_percent}" style="border-radius:var(--r-s) 0 0 var(--r-s)"><span style="border-left:0;border-right:1px solid var(--line2);border-radius:0 var(--r-s) var(--r-s) 0">%</span></span>`, "Sent as an M-Pesa prompt while the guest is still on the call. 0 turns deposits off.")}
<div><button class="btn btn-quiet">Save</button></div></div></form>
<p class="prose small" style="margin-top:14px">Example: 2 nights in the ${h(rooms[0]?.name ?? "cheapest room")} cost ${kes(p, (rooms[0]?.price_per_night ?? 0) * 2)}, so the receptionist asks for <b>${kes(p, Math.round(((rooms[0]?.price_per_night ?? 0) * 2 * p.deposit_percent) / 100))}</b> by M-Pesa and the rest is paid on arrival.</p>`;
    const body = `${pageHead("Rooms & rates", rooms.length ? `${plural(rooms.length, "room type")}, ${plural(total, "room")} in total. The receptionist quotes these rates and only offers rooms that are free.` : "Tell the receptionist what you have to sell.", `<button class="btn" data-open="add-room">${icon("plus", 17)}Add room type</button>`)}
<div class="grid g-main">
 ${panel("Room types", rooms.length ? `<div>${cards}</div>` : empty("rooms", "No rooms yet", "Add each kind of room you sell, like Garden Cottage or Family Banda, with its nightly rate.", `<button class="btn" data-open="add-room">${icon("plus", 17)}Add your first room type</button>`), { flush: true })}
 <div class="stack">
  ${panel("Deposit", deposit)}
  ${panel(
    "How rates work",
    `<div class="prose small"><p>Each room type has one nightly rate. The receptionist multiplies it by the nights and rooms booked, quotes the total, and asks for the deposit by M-Pesa.</p><p>To stop a room being sold for a night, close it from the calendar or dial your USSD menu. Rooms booked on Booking.com or Airbnb close automatically once their calendars are connected.</p></div>`,
  )}
 </div>
</div>`;
    const after =
      sheet("add-room", "Add a room type", roomForm(p, null, "add-room-form"), { sub: "A kind of room you sell. If you have three identical cottages, add it once with 3 rooms." }) +
      rooms
        .map((rt) =>
          sheet(
            `edit-${rt.id}`,
            `Edit ${h(rt.name)}`,
            roomForm(p, rt, `edit-room-${rt.id}`) +
              (bookingsCount(rt.id) === 0
                ? `<div style="margin-top:28px;padding-top:18px;border-top:1px solid var(--line)">${confirmForm(href(`/dashboard/settings/room/${rt.id}/delete`, p), `${icon("trash", 15)}Remove this room type`, `${rt.name} will no longer be offered to callers.`, { title: `Remove ${rt.name}?`, confirmLabel: "Remove" })}</div>`
                : `<p class="muted small" style="margin-top:24px">${rt.name} has bookings, so it can't be removed. Close its rooms on the calendar instead.</p>`),
          ),
        )
        .join("") +
      closeSheets(p, t, "/dashboard/rooms");
    return c.html(layout({ title: "Rooms & rates", p, active: "rooms", body, after }));
  });
}
