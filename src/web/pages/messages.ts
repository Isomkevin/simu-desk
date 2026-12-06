// Messages: every text Simu Desk sent to guests and to the owner, with delivery status.
import type { Hono } from "hono";
import { escapeHtml as h } from "../../lib/util";
import { config } from "../../config";
import { allMessages } from "../data";
import { current } from "../ctx";
import { kindLabel, smsBadge } from "./bookings";
import { empty, filterBar, href, icon, layout, pageHead, phone, when } from "../ui";
import { db, type Booking } from "../../db";

const GROUP: Record<string, string> = {
  "guest-confirmation": "guests",
  "guest-change": "guests",
  "guest-cancel": "guests",
  payment: "guests",
  callback: "guests",
  "owner-message": "guests",
  "owner-alert": "you",
  "owner-summary": "you",
  setup: "you",
};

export function registerMessages(r: Hono) {
  r.get("/dashboard/messages", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const msgs = allMessages(p.id);
    const bookingByPhone = new Map<string, Booking>();
    for (const b of db.query<Booking, [number]>("SELECT * FROM bookings WHERE property_id = ? ORDER BY id").all(p.id)) bookingByPhone.set(b.guest_phone, b);
    const failed = msgs.filter((m) => !/^(success|sent|delivered|dry-run|queued|submitted|buffered)$/i.test(m.status)).length;
    const chips: [string, string, number][] = [
      ["", "All", msgs.length],
      ["guests", "To guests", msgs.filter((m) => (GROUP[m.kind] ?? "guests") === "guests").length],
      ["you", "To you", msgs.filter((m) => GROUP[m.kind] === "you").length],
      ["payment", "Deposits", msgs.filter((m) => m.kind === "payment").length],
      ["problem", "Not sent", failed],
    ];
    const rows = msgs
      .map((m) => {
        const to = GROUP[m.kind] === "you" ? "you" : "guests";
        const b = to === "guests" ? bookingByPhone.get(m.to_phone) : undefined;
        const bad = !/^(success|sent|delivered|dry-run|queued|submitted|buffered)$/i.test(m.status);
        const tags = [to, m.kind, bad ? "problem" : ""].join(" ");
        return `<div class="row m-row" data-search="${h([m.to_phone, m.body, m.kind, b?.guest_name ?? "", b?.ref ?? ""].join(" "))}" data-tags="${h(tags)}">
<span class="avatar ${to === "you" ? "back" : ""}">${icon(to === "you" ? "user" : "messages", 16)}</span>
<span class="row-main"><span class="row-t">${to === "you" ? "You" : b ? h(b.guest_name) : h(phone(m.to_phone))}<span class="muted small" style="font-weight:500">${h(kindLabel(m.kind))}${m.channel === "whatsapp" ? ", on WhatsApp" : m.channel === "push" ? ", as a phone notification" : ""}</span></span>
<span class="m-body" translate="no">${h(m.body)}</span>
<span class="row-s">${when(m.created_at)}${to === "you" ? `, ${h(phone(m.to_phone))}` : b ? `, ${h(phone(m.to_phone))}, <a href="${href(`/dashboard/bookings/${b.id}`, p)}">${h(b.ref)}</a>` : ""}</span></span>
<span class="row-r">${smsBadge(m.status)}</span></div>`;
      })
      .join("");
    const dry = !config.at.apiKey;
    const body = `${pageHead("Messages", "Texts sent to guests and to you: confirmations, deposit receipts, changes and call summaries.")}
${dry ? `<p class="note warn" style="margin-bottom:16px">${icon("info", 16)}<span>Africa's Talking isn't connected, so texts are logged here but not sent. <a href="${href("/dashboard/integrations", p)}">Connect it</a>.</span></p>` : ""}
${msgs.length ? filterBar("mlist", "Search number, name, reference or text", chips.filter(([v, , n]) => !v || n > 0)) : ""}
<section class="panel">${
      msgs.length
        ? `<div class="list" id="mlist">${rows}<p class="no-results">No messages match.</p></div>`
        : empty("messages", "No messages yet", "Booking confirmations, deposit receipts and your call summaries appear here as they are sent.")
    }</section>`;
    return c.html(layout({ title: "Messages", p, active: "messages", body, live: true }));
  });
}
