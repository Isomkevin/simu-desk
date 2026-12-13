// Product components: bookings, calls, the room key board and booking forms.
import type { Booking, CallRecord, Property, RoomType } from "../db";
import { roomTypes } from "../repo";
import { escapeHtml as h, addDays, today } from "../lib/util";
import { badge, bookingBadge, dateLabel, duration, href, icon, initials, paymentBadge, phone, plural, sheet, sourceLabel, when, field, input } from "./ui";
import { callLanguage, callOutcome, nightCell, type CallOutcome } from "./data";
import { kes, roomName, hidden } from "./ctx";

// ── Bookings ──
export function stayLine(b: Booking): string {
  return `${dateLabel(b.check_in)} – ${dateLabel(b.check_out)}, ${plural(b.nights, "night")}`;
}

export function bookingTags(b: Booking): string {
  const t = today();
  const tags = [b.status, b.payment_status, `src-${b.source}`];
  if (b.check_in === t) tags.push("arriving");
  if (b.check_in <= t && b.check_out > t && b.status === "confirmed") tags.push("staying");
  if (b.check_out >= t && (b.status === "confirmed" || b.status === "held")) tags.push("upcoming");
  if (b.check_out < t) tags.push("past");
  return tags.join(" ");
}

export function bookingRow(b: Booking, p: Property, opts: { compact?: boolean } = {}): string {
  const link = href(`/dashboard/bookings/${b.id}`, p);
  const room = `${h(roomName(b.room_type_id))}${b.units > 1 ? ` ×${b.units}` : ""}`;
  const search = [b.ref, b.guest_name, b.guest_phone, roomName(b.room_type_id), b.mpesa_receipt ?? "", b.source].join(" ");
  const pay = b.status === "confirmed" && b.payment_status !== "none" ? paymentBadge(b.payment_status) : "";
  if (opts.compact)
    return `<a class="row b-row-c" href="${link}" data-search="${h(search)}" data-tags="${bookingTags(b)}">
<span class="avatar">${h(initials(b.guest_name))}</span>
<span class="row-main"><span class="row-t">${h(b.guest_name)}</span><span class="row-s">${room}, ${stayLine(b)}</span></span>
<span class="row-r">${b.status === "confirmed" ? (pay || bookingBadge(b.status)) : bookingBadge(b.status)}</span></a>`;
  return `<a class="row b-row" href="${link}" data-search="${h(search)}" data-tags="${bookingTags(b)}">
<span class="avatar">${h(initials(b.guest_name))}</span>
<span class="row-main"><span class="row-t">${h(b.guest_name)}<span class="ref">${h(b.ref)}</span></span><span class="row-s">${h(phone(b.guest_phone))}</span></span>
<span class="b-stay"><span class="row-t">${room}</span><span class="row-s">${stayLine(b)}, ${plural(b.guests, "guest")}</span></span>
<span class="b-amt num"><span class="row-t">${kes(p, b.total)}</span><span class="row-s">${b.deposit ? `${kes(p, b.deposit)} deposit` : "No deposit"}</span></span>
<span class="badges b-status">${bookingBadge(b.status)}${pay}</span>
<span class="b-src muted small">${h(sourceLabel(b.source))}</span></a>`;
}

/** New-booking / change-booking form. Prices and availability are checked by the booking engine on save. */
export function bookingForm(p: Property, opts: { id: string; action: string; booking?: Booking; checkIn?: string; roomId?: number }): string {
  const rooms = roomTypes.forProperty(p.id);
  const b = opts.booking;
  const ci = b?.check_in ?? opts.checkIn ?? today();
  const co = b?.check_out ?? addDays(ci, 1);
  const roomSel = `<select name="room" required>${rooms
    .map((r) => `<option value="${r.id}"${(b?.room_type_id ?? opts.roomId) === r.id ? " selected" : ""}>${h(r.name)}, ${kes(p, r.price_per_night)}</option>`)
    .join("")}</select>`;
  const prices = JSON.stringify(Object.fromEntries(rooms.map((r) => [r.id, r.price_per_night])));
  const guestFields = b
    ? `<div class="kv"><dt>Guest</dt><dd>${h(b.guest_name)}, ${h(phone(b.guest_phone))}</dd><dt>Reference</dt><dd>${h(b.ref)}</dd></div>`
    : `<div class="form-row">${field("Guest name", input("guest_name", "", 'required autocomplete="off" placeholder="e.g. Amina Otieno"'))}${field(
        "Guest phone",
        input("guest_phone", "", 'required type="tel" inputmode="tel" placeholder="0712 345 678"'),
        "Used for the confirmation SMS and M-Pesa prompt.",
      )}</div>`;
  return `<form method="post" action="${opts.action}" class="form" id="${opts.id}" data-quote='${h(prices)}' data-pct="${p.deposit_percent}" data-cur="${h(p.currency)}">
${guestFields}
<div class="form-row">${field("Check-in", `<input type="date" name="check_in" value="${ci}" min="${today()}" required>`)}${field("Check-out", `<input type="date" name="check_out" value="${co}" min="${addDays(today(), 1)}" required>`)}</div>
<div class="form-row">${field("Room", roomSel)}${field("Guests", `<input type="number" name="guests" min="1" max="20" value="${b?.guests ?? 2}" required>`)}</div>
<p class="quote" aria-live="polite"></p>
${
  b
    ? `<label class="tgl"><input type="checkbox" name="notify" value="1" checked><span class="tgl-ui"></span><span><span class="tgl-l">Text ${h(b.guest_name.split(" ")[0]!)} the new dates</span><span class="field-h">You also get a copy by SMS.</span></span></label>`
    : `<label class="tgl"><input type="checkbox" name="notify" value="1" checked><span class="tgl-ui"></span><span><span class="tgl-l">Text the guest a confirmation and send the M-Pesa deposit prompt</span><span class="field-h">Turn off for walk-ins who have already paid.</span></span></label>
<label class="field"><span class="field-l">Note (optional)</span><input name="notes" placeholder="e.g. arriving late, booked through a friend"></label>`
}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${b ? "Save changes" : "Add booking"}</button></div>
</form>`;
}

export const QUOTE_SCRIPT = `<script>(()=>{document.querySelectorAll('form[data-quote]').forEach(f=>{const prices=JSON.parse(f.dataset.quote),pct=+f.dataset.pct,cur=f.dataset.cur,out=f.querySelector('.quote');
const fmt=n=>cur+' '+Math.round(n).toLocaleString('en-KE');
function upd(){const a=f.check_in.value,b=f.check_out.value,r=f.room.value;if(!a||!b||!prices[r]){out.textContent='';return}const n=Math.round((Date.parse(b)-Date.parse(a))/864e5);
if(n<1){out.innerHTML='<span class="bad-t">Check-out must be after check-in.</span>';return}const t=prices[r]*n;out.innerHTML='<b>'+fmt(t)+'</b> for '+n+' night'+(n>1?'s':'')+(pct?' &middot; deposit '+fmt(t*pct/100):'')}
f.check_in.addEventListener('change',()=>{if(f.check_out.value<=f.check_in.value){const d=new Date(f.check_in.value);d.setDate(d.getDate()+1);f.check_out.value=d.toISOString().slice(0,10)}f.check_out.min=f.check_in.value;upd()});
['check_out','room'].forEach(n=>f[n].addEventListener('change',upd));upd()})})()</script>`;

export function newBookingSheet(p: Property, checkIn?: string, roomId?: number): string {
  return sheet(
    "new-booking",
    "Add a booking",
    roomTypes.forProperty(p.id).length
      ? bookingForm(p, { id: "new-booking-form", action: href("/dashboard/bookings", p), checkIn, roomId })
      : `<p class="prose">Add your rooms first, then you can take bookings here.</p><p style="margin-top:14px"><a class="btn" href="${href("/dashboard/rooms", p)}">Add rooms</a></p>`,
    { sub: "For walk-ins, WhatsApp or calls you answered yourself. Availability is checked before it saves." },
  );
}

// ── Calls ──
const OUTCOME: Record<CallOutcome, { label: string; tone: "ok" | "warn" | "bad" | "info" | "muted"; icon: string; av: string }> = {
  live: { label: "On the line now", tone: "info", icon: "incoming", av: "back" },
  booked: { label: "Booked", tone: "ok", icon: "check", av: "booked" },
  follow: { label: "Needs you", tone: "warn", icon: "alert", av: "call" },
  answered: { label: "Answered", tone: "muted", icon: "calls", av: "call" },
  silent: { label: "Hung up early", tone: "bad", icon: "missed", av: "missed" },
  missed: { label: "Missed", tone: "bad", icon: "missed", av: "missed" },
};
export const outcomeBadge = (o: CallOutcome) => badge(OUTCOME[o].tone, OUTCOME[o].label);

export function callRow(call: CallRecord, p: Property): string {
  const o = callOutcome(call);
  const lang = callLanguage(call);
  const dir = call.is_test ? "Test call" : call.origin === "callback" ? "Ring-back" : call.provider === "web-console" ? "Test chat" : call.mode === "realtime-sip" || call.mode === "realtime" ? "Realtime voice" : "Phone call";
  const summary = call.summary || (o === "live" ? "Conversation in progress…" : o === "silent" ? "The caller hung up before saying anything." : "No summary yet.");
  const tags = [o, call.origin, call.mode, call.provider, call.status].join(" ");
  return `<a class="row c-row" href="${href(`/dashboard/calls/${call.id}`, p)}" data-search="${h([call.caller, call.summary, call.mode, lang].join(" "))}" data-tags="${h(tags)}">
<span class="avatar ${OUTCOME[o].av}">${icon(call.origin === "callback" ? "outgoing" : OUTCOME[o].icon, 17)}</span>
<span class="row-main"><span class="row-t">${h(phone(call.caller))}</span><span class="row-s">${when(call.started_at)}${call.duration_seconds ? `, ${duration(call.duration_seconds)}` : ""}</span></span>
<span class="c-sum"><span class="clip2">${h(summary)}</span><span class="row-s">${dir}${lang ? `, ${lang}` : ""}</span></span>
<span class="c-out">${outcomeBadge(o)}</span></a>`;
}

/** Turns the receptionist's tool log lines into plain words; the raw line stays available as detail. */
export function describeSystemLine(text: string): { label: string; raw: string } {
  const m = /^([a-z_]+): (.*)$/s.exec(text);
  if (!m) return { label: text.replace(/^\((.*)\)$/, "$1"), raw: "" };
  const [, tool, raw] = m as unknown as [string, string, string];
  const get = (k: string) => new RegExp(`"${k}":"([^"]*)"`).exec(raw)?.[1];
  const failed = /"error"|"ok":false|"available":false|"held":false/.test(raw);
  const dates = get("check_in") && get("check_out") ? ` for ${get("check_in")!.replace(/^\d{4}-\d{2}-\d{2} \((.*)\)$/, "$1")} – ${get("check_out")!.replace(/^\d{4}-\d{2}-\d{2} \((.*)\)$/, "$1")}` : "";
  const labels: Record<string, () => string> = {
    check_availability: () => (/"available":true/.test(raw) ? `Checked availability${dates}: rooms free` : `Checked availability${dates}: nothing free`),
    hold_booking: () => (/"held":true/.test(raw) ? `Held ${get("room") ?? "a room"} for ${get("guest_name") ?? "the guest"}${get("reference") ? `, ${get("reference")}` : ""}` : "Tried to hold a room, but it wasn't possible"),
    confirm_booking: () => (failed ? "Tried to confirm the booking" : `Confirmed the booking${get("reference") ? ` ${get("reference")}` : ""}`),
    find_my_booking: () => "Looked up the caller's bookings",
    change_booking: () => (failed ? "Tried to change the booking" : `Changed the booking${dates}`),
    cancel_booking: () => (failed ? "Tried to cancel the booking" : "Cancelled the booking"),
    resend_payment_request: () => "Sent the M-Pesa prompt again",
    transfer_to_owner: () => "Passed the call to the owner",
    end_call: () => "Ended the call",
  };
  return { label: labels[tool]?.() ?? tool.replace(/_/g, " "), raw };
}

// ── Room key board ──
export function keySet(c: ReturnType<typeof nightCell>): string {
  const keys: string[] = [];
  const push = (n: number, cls: string, title: string) => {
    for (let i = 0; i < n; i++) keys.push(`<i class="key ${cls}" title="${h(title)}"></i>`);
  };
  push(c.confirmed, "booked", "Booked");
  push(c.held, "held", "Awaiting confirmation");
  push(c.other, "other", `Booked on ${c.otherSources || "another channel"}`);
  push(c.closed, "closed", "Closed by you");
  push(c.free, "free", "Free");
  return `<span class="key-set" role="img" aria-label="${c.free} of ${c.total} free">${keys.join("")}</span>`;
}

export function keyBoard(p: Property, date: string, opts: { actions?: boolean } = {}): string {
  const rooms = roomTypes.forProperty(p.id);
  if (!rooms.length) return "";
  const rows = rooms
    .map((r) => {
      const c = nightCell(r, date);
      const bits = [
        c.confirmed + c.held ? `${c.confirmed + c.held} booked` : "",
        c.other ? `${c.other} on ${h(c.otherSources || "other channels")}` : "",
        c.closed ? `${c.closed} closed` : "",
      ].filter(Boolean);
      return `<div class="key-row"><div><div class="key-name">${h(r.name)}</div><div class="key-meta">${c.over ? `<b class="bad-t">Overbooked</b>, ` : ""}<b class="${c.free ? "" : "muted"}">${c.free} free</b> of ${c.total}${bits.length ? `, ${bits.join(", ")}` : ""}</div></div>
<div class="key-side">${keySet(c)}${opts.actions ? `<button class="btn btn-quiet btn-sm" data-open="close-${r.id}">${c.closed ? "Change" : "Close"}</button>` : ""}</div></div>`;
    })
    .join("");
  return `<div class="keys">${rows}</div><div class="legend"><span><i class="booked"></i>Booked</span><span><i class="held"></i>Awaiting confirmation</span><span><i class="other"></i>Other channels</span><span><i class="closed"></i>Closed</span><span><i></i>Free</span></div>`;
}

/** Sheets to close/reopen rooms for a night (uses the same route as the owner USSD action). */
export function closeSheets(p: Property, date: string, back: string): string {
  return roomTypes
    .forProperty(p.id)
    .map((r: RoomType) => {
      const c = nightCell(r, date);
      const max = r.total_units;
      return sheet(
        `close-${r.id}`,
        `Close ${h(r.name)} rooms`,
        `<form method="post" action="${href("/dashboard/block", p)}" class="form">${hidden("room", r.id)}${hidden("date", date)}${hidden("_to", back)}
<p class="prose">Closed rooms are not offered to callers for <b>${dateLabel(date)}</b>. Use it for maintenance, a private guest or a room you are keeping back.</p>
${field(`Rooms closed (of ${max})`, `<input name="units" type="number" min="0" max="${max}" value="${c.closed}" required>`, `${c.confirmed + c.held} already booked${c.other ? `, ${c.other} taken on other channels` : ""}. Set 0 to reopen them all.`)}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">Save</button></div></form>`,
        { sub: dateLabel(date) },
      );
    })
    .join("");
}
