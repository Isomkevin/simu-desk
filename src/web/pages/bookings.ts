// Bookings: searchable list, booking detail with actions, manual bookings and date/room changes.
import { lodgeMarket } from "../../lang/settings";
import { kindOfCheckout, MONEY_NAME } from "../../payments/mobilemoney";

/** Which app took (or was asked for) this booking's deposit. */
const payApp = (b: { mpesa_checkout_id: string | null }) => {
  const k = kindOfCheckout(b.mpesa_checkout_id);
  return k ? MONEY_NAME[k] : "M-Pesa";
};
import type { Hono } from "hono";
import { BookingError, cancelBooking, changeBooking, confirmBooking, createHold, getBooking, setClosedUnits } from "../../booking";
import { finalizeBooking, notifyChange } from "../../flows";
import { refundIfPaid, settleForBooking } from "../../tasks";
import { sendSms } from "../../channels/sms";
import { roomTypes } from "../../repo";
import { escapeHtml as h, normalizePhone, prettyDate, today } from "../../lib/util";
import { allBookings, bookingCalls, messagesForPhone } from "../data";
import { current, go, kes, roomName, safeTo } from "../ctx";
import { bookingForm, bookingRow, callRow, newBookingSheet, QUOTE_SCRIPT } from "../parts";
import { agentCallButton } from "./agentcall";
import { badge, bookingBadge, confirmForm, dialLink, dateLabel, empty, filterBar, href, icon, initials, layout, pageHead, panel, paymentBadge, phone, plural, sheet, sourceLabel, when } from "../ui";

export function registerBookings(r: Hono) {
  r.get("/dashboard/bookings", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const scope = c.req.query("scope") === "past" ? "past" : c.req.query("scope") === "all" ? "all" : "upcoming";
    const list = allBookings(p.id, scope);
    const show = c.req.query("show") ?? "";
    const t = today();
    const count = (fn: (b: (typeof list)[number]) => boolean) => list.filter(fn).length;
    const chips: [string, string, number][] =
      scope === "upcoming"
        ? [
            ["", "All", list.length],
            ["held", "Awaiting confirmation", count((b) => b.status === "held")],
            ["arriving", "Arriving today", count((b) => b.check_in === t && b.status !== "cancelled" && b.status !== "expired")],
            ["staying", "Staying now", count((b) => b.check_in <= t && b.check_out > t && b.status === "confirmed")],
            ["pending", "Deposit not paid", count((b) => b.status === "confirmed" && (b.payment_status === "pending" || b.payment_status === "failed"))],
            ["cancelled", "Cancelled", count((b) => b.status === "cancelled" || b.status === "expired")],
          ]
        : [
            ["", "All", list.length],
            ["confirmed", "Stayed", count((b) => b.status === "confirmed")],
            ["cancelled", "Cancelled", count((b) => b.status === "cancelled")],
          ];
    const tabs = (["upcoming", "past", "all"] as const)
      .map((s) => `<a class="${s === scope ? "on" : ""}" href="${href("/dashboard/bookings", p, { scope: s === "upcoming" ? undefined : s })}">${s === "upcoming" ? "Upcoming" : s === "past" ? "Past stays" : "Everything"}</a>`)
      .join("");
    const rows = list.map((b) => bookingRow(b, p)).join("");
    const body = `${pageHead("Bookings", "Every stay booked by phone, by you or through the test chat.", `<button class="btn" data-open="new-booking">${icon("plus", 17)}Add booking</button>`)}
<nav class="tabsbar">${tabs}</nav>
${filterBar("blist", "Search name, phone or reference", chips.filter(([v, , n]) => !v || n > 0), show)}
<section class="panel">${
      list.length
        ? `<div class="list" id="blist"><div class="row b-row b-head" aria-hidden="true"><span></span><span>Guest</span><span>Stay</span><span class="b-amt">Amount</span><span>Status</span><span class="b-src">Source</span></div>${rows}<p class="no-results">No bookings match.</p></div>`
        : empty(
            "bookings",
            scope === "past" ? "No past stays yet" : "No bookings yet",
            scope === "past" ? "Stays move here after check-out." : "Bookings appear here the moment a caller confirms. You can also add one yourself.",
            scope === "past" ? "" : `<button class="btn" data-open="new-booking">${icon("plus", 17)}Add booking</button>`,
          )
    }</section>`;
    return c.html(layout({ title: "Bookings", p, active: "bookings", body, after: newBookingSheet(p) + QUOTE_SCRIPT, live: true }));
  });

  r.get("/dashboard/bookings/:id", (c) => {
    const p = current(c);
    const b = getBooking(Number(c.req.param("id")));
    if (!p || !b || b.property_id !== p.id) return c.notFound();
    const room = roomTypes.byId(b.room_type_id);
    const active = b.status === "confirmed" || b.status === "held";
    const callList = bookingCalls(b.id);
    const msgs = messagesForPhone(p.id, b.guest_phone, 12);
    const balance = b.total - (b.payment_status === "paid" || b.payment_status === "demo_paid" ? b.deposit : 0);
    const notes = b.notes.trim();
    const primary =
      b.status === "held"
        ? `<form method="post" action="${href(`/dashboard/bookings/${b.id}/confirm`, p)}"><input type="hidden" name="_to" value="/dashboard/bookings/${b.id}"><button class="btn">${icon("check", 17)}Confirm booking</button></form>`
        : "";
    const ac = agentCallButton(p, { phone: b.guest_phone, name: b.guest_name.split(" ")[0], bookingId: b.id, back: `/dashboard/bookings/${b.id}`, cls: "btn btn-quiet" });
    const actions = `${primary}${active ? `<button class="btn btn-quiet" data-open="change">${icon("edit", 16)}Change dates or room</button>` : ""}${dialLink(b.guest_phone, "Call guest", "btn btn-quiet", 16)}${active ? ac.button : ""}${
      active ? `<button class="btn btn-quiet" data-open="sms">${icon("messages", 16)}Text guest</button>` : ""
    }`;
    const body = `<a class="back" href="${href("/dashboard/bookings", p)}">${icon("left", 16)}Bookings</a>
<div class="ph"><div class="b-head-id"><span class="avatar lg">${h(initials(b.guest_name))}</span><div><h1>${h(b.guest_name)}</h1><p class="ph-sub"><span class="ref">${h(b.ref)}</span> ${bookingBadge(b.status)} ${b.status === "confirmed" ? paymentBadge(b.payment_status) : ""}</p></div></div><div class="ph-actions">${actions}</div></div>
<div class="grid g-main">
<div class="stack">
 ${panel(
   "Stay",
   `<div class="stay"><div class="stay-d"><span class="muted small">Check-in</span><b>${dateLabel(b.check_in)}</b><span class="muted small">from ${h(p.checkin_time)}</span></div><div class="stay-n">${icon("moon", 16)}${plural(b.nights, "night")}</div><div class="stay-d"><span class="muted small">Check-out</span><b>${dateLabel(b.check_out)}</b><span class="muted small">by ${h(p.checkout_time)}</span></div></div>
<dl class="kv" style="margin-top:18px"><dt>Room</dt><dd>${h(room?.name ?? "Room")}${b.units > 1 ? ` ×${b.units}` : ""}</dd><dt>Guests</dt><dd>${b.guests}</dd><dt>Phone</dt><dd><a href="tel:${h(b.guest_phone)}" data-dial="${h(b.guest_phone)}">${h(phone(b.guest_phone))}</a></dd><dt>Booked</dt><dd>${when(b.created_at)}, ${h(sourceLabel(b.source).toLowerCase())}</dd>${
     notes ? `<dt>Notes</dt><dd>${h(notes)}</dd>` : ""
   }</dl>`,
 )}
 ${panel(
   "Conversation",
   callList.length
     ? `<div class="list">${callList.map((x) => callRow(x, p)).join("")}</div>`
     : `<p class="prose small" style="padding:0 20px 16px">${b.source === "owner" ? "You added this booking yourself." : "No call is linked to this booking."}</p>`,
   { flush: true },
 )}
 ${panel(
   "Messages to this guest",
   msgs.length
     ? `<div class="list">${msgs.map((m) => `<div class="row m-row-c"><span class="row-main"><span class="row-s">${when(m.created_at)}, ${h(kindLabel(m.kind))}</span><span class="m-body" translate="no">${h(m.body)}</span></span><span class="row-r">${smsBadge(m.status)}</span></div>`).join("")}</div>`
     : `<p class="prose small" style="padding:0 20px 16px">No text messages sent to this number yet.</p>`,
   { flush: true },
 )}
</div>
<div class="stack">
 ${panel(
   "Payment",
   `<dl class="kv"><dt>Total</dt><dd class="num">${kes(p, b.total)}</dd><dt>Rate</dt><dd class="num">${kes(p, room?.price_per_night ?? Math.round(b.total / Math.max(1, b.nights * b.units)))} a night</dd><dt>Deposit</dt><dd class="num">${b.deposit ? kes(p, b.deposit) : "None"}</dd>${
     b.mpesa_receipt ? `<dt>${h(payApp(b))} code</dt><dd>${h(b.mpesa_receipt)}</dd>` : ""
   }<dt>Due on arrival</dt><dd class="num"><b>${kes(p, balance)}</b></dd></dl>${
     b.payment_status === "failed" ? `<p class="note warn" style="margin-top:14px">${icon("alert", 16)}<span>The ${h(payApp(b))} request failed or was declined. Call the guest to arrange payment.</span></p>` : ""
   }${b.payment_status === "pending" ? `<p class="note" style="margin-top:14px">${icon("clock", 16)}<span>Waiting for the guest to approve the ${h(payApp(b))} request on their phone.</span></p>` : ""}`,
 )}
 ${
   active
     ? panel(
         "Cancel this booking",
         `<p class="prose small">The room${b.units > 1 ? "s go" : " goes"} back on sale straight away. ${b.payment_status === "paid" ? "Refund any deposit yourself through M-Pesa." : ""}</p>
<div style="margin-top:14px">${confirmForm(href(`/dashboard/bookings/${b.id}/cancel`, p), `${icon("x", 15)}Cancel booking`, `${b.guest_name}'s ${roomName(b.room_type_id)} booking (${b.ref}) for ${prettyDate(b.check_in)} will be cancelled and the room reopened.`, {
           title: `Cancel ${b.ref}?`,
           confirmLabel: "Cancel booking",
           extra: `<input type="hidden" name="_to" value="/dashboard/bookings/${b.id}"><label class="tgl" style="margin-bottom:12px"><input type="checkbox" name="notify" value="1" checked><span class="tgl-ui"></span><span class="tgl-l small">Text the guest that it's cancelled</span></label>`,
         })}</div>`,
       )
     : ""
 }
</div></div>`;
    const after =
      (active ? sheet("change", "Change booking", bookingForm(p, { id: "change-form", action: href(`/dashboard/bookings/${b.id}/change`, p), booking: b }), { sub: "The price is recalculated and availability checked before saving." }) : "") +
      (active
        ? sheet(
            "sms",
            `Text ${h(b.guest_name.split(" ")[0]!)}`,
            `<form method="post" action="${href(`/dashboard/bookings/${b.id}/sms`, p)}" class="form"><label class="field"><span class="field-l">Message to ${h(phone(b.guest_phone))}</span><textarea name="message" rows="5" maxlength="459" required>${h(`${p.name}: `)}</textarea><span class="field-h">Sent by SMS from your Africa's Talking account.</span></label><div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${icon("send", 16)}Send text</button></div></form>`,
          )
        : "") +
      QUOTE_SCRIPT;
    const afterAll = after + ac.sheet;
    return c.html(layout({ title: `${b.guest_name} · ${b.ref}`, p, active: "bookings", body, after: afterAll, live: true }));
  });

  // Manual booking (walk-in, WhatsApp, owner-answered call).
  r.post("/dashboard/bookings", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    try {
      const hold = createHold({
        propertyId: p.id,
        roomTypeId: Number(f.room),
        guestName: String(f.guest_name ?? "").trim(),
        guestPhone: normalizePhone(String(f.guest_phone ?? ""), lodgeMarket(p).dial),
        checkIn: String(f.check_in ?? ""),
        checkOut: String(f.check_out ?? ""),
        guests: Number(f.guests ?? 1),
        notes: String(f.notes ?? ""),
        source: "owner",
      });
      const b = f.notify ? await finalizeBooking(hold.id) : confirmBooking(hold.id);
      return go(c, p, `/dashboard/bookings/${b.id}`, { msg: `Booked ${b.ref} for ${b.guest_name}.${f.notify ? " Confirmation text sent." : ""}` });
    } catch (e) {
      return go(c, p, "/dashboard/bookings#open-new-booking", { err: e instanceof BookingError ? e.message : "Couldn't save the booking. Check the details and try again." });
    }
  });

  // Existing actions (confirm/cancel) plus change and SMS.
  r.post("/dashboard/bookings/:id/:op", async (c) => {
    const p = current(c);
    const id = Number(c.req.param("id"));
    const op = c.req.param("op");
    const b = getBooking(id);
    const f = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const to = safeTo(f._to, "/dashboard");
    if (!b || (p && b.property_id !== p.id)) return go(c, p, to, { err: "Booking not found." });
    try {
      if (op === "confirm") {
        const done = await finalizeBooking(id);
        settleForBooking(id, "confirm");
        return go(c, p, to, { msg: `${done.ref} confirmed. ${done.guest_name} has been sent the details.` });
      }
      if (op === "cancel") {
        const cancelled = cancelBooking(id, "cancelled by owner");
        settleForBooking(id, "cancel");
        refundIfPaid(cancelled, "staff");
        if (f.notify) await sendSms(b.guest_phone, `${p?.name ?? "Lodge"}: booking ${b.ref} has been cancelled. We hope to host you another time.`, b.property_id, "guest-cancel");
        return go(c, p, to, { msg: `${b.ref} cancelled. The room is back on sale.` });
      }
      if (op === "change") {
        const after = changeBooking(id, { checkIn: String(f.check_in), checkOut: String(f.check_out), roomTypeId: Number(f.room), guests: Number(f.guests) });
        settleForBooking(id, "change");
        if (f.notify) await notifyChange(after, b);
        return go(c, p, `/dashboard/bookings/${id}`, { msg: `Saved. ${after.ref} is now ${prettyDate(after.check_in)} – ${prettyDate(after.check_out)}, ${kes(p!, after.total)}.` });
      }
      if (op === "sms") {
        const text = String(f.message ?? "").trim();
        if (!text) return go(c, p, `/dashboard/bookings/${id}`, { err: "Write a message first." });
        const m = await sendSms(b.guest_phone, text, b.property_id, "owner-message");
        return go(c, p, `/dashboard/bookings/${id}`, m.status === "error" ? { err: "The text couldn't be sent. Check the Africa's Talking connection." } : { msg: `Text sent to ${b.guest_name}.` });
      }
    } catch (e) {
      return go(c, p, op === "change" ? `/dashboard/bookings/${id}#open-change` : to, { err: e instanceof BookingError ? e.message : "That didn't work. Try again." });
    }
    return go(c, p, to);
  });

  // Close/reopen rooms for a night (same action as the owner USSD menu).
  r.post("/dashboard/block", async (c) => {
    const p = current(c);
    const f = await c.req.parseBody();
    const room = roomTypes.byId(Number(f.room));
    const date = String(f.date || today());
    const units = Number(f.units || 0);
    if (!room || (p && room.property_id !== p.id)) return go(c, p, safeTo(f._to, "/dashboard"), { err: "Room not found." });
    setClosedUnits(room.id, date, units);
    return go(c, p, safeTo(f._to, "/dashboard"), {
      msg: units > 0 ? `${plural(Math.min(units, room.total_units), room.name + " room")} closed for ${prettyDate(date)}.` : `${room.name} reopened for ${prettyDate(date)}.`,
    });
  });
}

export function kindLabel(kind: string): string {
  return (
    {
      "guest-confirmation": "Booking confirmation",
      "guest-change": "Booking change",
      "guest-cancel": "Cancellation",
      payment: "Deposit receipt",
      "owner-alert": "Alert to you",
      "owner-summary": "Call summary to you",
      "owner-message": "Your message",
      setup: "Setup codes",
      callback: "Missed-call text",
      sms: "Text message",
    } as Record<string, string>
  )[kind] ?? kind.replace(/-/g, " ");
}

export function smsBadge(status: string) {
  const s = status.toLowerCase();
  if (s === "success" || s === "sent" || s === "delivered") return badge("ok", s === "delivered" ? "Delivered" : "Sent");
  if (s === "dry-run") return badge("muted", "Logged only");
  if (s === "queued" || s === "buffered" || s === "submitted") return badge("info", "Sending");
  if (s === "no-recipient") return badge("bad", "No number");
  return badge("bad", "Not sent");
}

