// To do: guests waiting for a call back, and booking requests waiting for the owner's OK (src/tasks.ts).
import type { Hono } from "hono";
import type { Property } from "../../db";
import { calls } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import { approveTask, declineTask, ownerTasks, TASK_TITLES, type OwnerTask } from "../../tasks";
import { approvals } from "../../rules";
import { current, go, hidden, safeTo } from "../ctx";
import { agentCallButton } from "./agentcall";
import { badge, dialLink, empty, href, icon, layout, pageHead, panel, phone, when } from "../ui";

const SOURCE: Record<string, string> = {
  phone: "Phone call",
  realtime: "Phone call",
  whatsapp: "WhatsApp",
  web: "Web",
  screen: "Guest's screen",
  test: "Test in Try it out",
  staff: "Co-Pilot",
};

const KIND_ICON: Record<string, string> = { callback: "outgoing", book: "bookings", change: "calendar", cancel: "x", refund: "wallet" };

/** Buttons for one to-do. `sheets` collects the "ask the receptionist to call" sheets the page must render. */
function taskActions(p: Property, t: OwnerTask, back: string, sheets: string[]): string {
  const post = (op: "approve" | "decline", label: string, cls: string) =>
    `<form method="post" action="${href(`/dashboard/requests/${t.id}/${op}`, p)}">${hidden("_to", back)}<button class="${cls}">${label}</button></form>`;
  const call = t.guest_phone ? dialLink(t.guest_phone, "Call") : "";
  const read = t.session_id && calls.bySession(t.session_id) ? `<a class="btn btn-quiet btn-sm" href="${href(`/dashboard/calls/${calls.bySession(t.session_id)!.id}`, p)}">Read the call</a>` : "";
  const booking = t.booking_id ? `<a class="btn btn-quiet btn-sm" href="${href(`/dashboard/bookings/${t.booking_id}`, p)}">Booking</a>` : "";
  switch (t.kind) {
    case "callback": {
      const ai = t.guest_phone ? agentCallButton(p, { phone: t.guest_phone, name: t.guest_name, sessionId: t.session_id, bookingId: t.booking_id, purpose: "answer_question", back, cls: "btn btn-quiet btn-sm" }) : null;
      if (ai) sheets.push(ai.sheet);
      return `${call}${ai?.button ?? ""}${post("approve", `${icon("check", 15)}Done`, "btn btn-quiet btn-sm")}${read}`;
    }
    case "refund":
      return `${post("approve", `${icon("check", 15)}Refund sent`, "btn btn-sm")}${post("decline", "No refund", "btn btn-quiet btn-sm")}${call}${booking}`;
    default:
      return `${post("approve", `${icon("check", 15)}Approve`, "btn btn-sm")}${post("decline", "Decline", "btn btn-quiet btn-sm")}${call}${booking}${read}`;
  }
}

// What the guest asked for is their words (or the receptionist's note of them): shown as said, not translated.
const taskText = (t: OwnerTask) => `<span translate="no">${h(t.detail)}</span></p><p class="task-meta">${when(t.created_at)} · ${h(SOURCE[t.source] ?? t.source)}`;

const who = (t: OwnerTask) => h(t.guest_name || phone(t.guest_phone) || "a guest");
const taskTitle = (t: OwnerTask) => (t.kind === "callback" ? `Call back ${who(t)}` : t.guest_name || t.guest_phone ? `${TASK_TITLES[t.kind]}: ${who(t)}` : TASK_TITLES[t.kind]);

/** Open to-dos as "Needs you" items for the Today page. */
export function taskAttention(p: Property, back: string, sheets: string[]) {
  return ownerTasks.open(p.id).map((t) => ({
    tone: (t.kind === "callback" ? "info" : "warn") as "info" | "warn",
    icon: KIND_ICON[t.kind] ?? "info",
    title: taskTitle(t),
    text: taskText(t),
    actions: taskActions(p, t, back, sheets),
  }));
}

export function registerRequests(r: Hono) {
  r.get("/dashboard/requests", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const open = ownerTasks.open(p.id);
    const sheets: string[] = [];
    const back = "/dashboard/requests";
    const row = (t: OwnerTask) =>
      `<div class="attn-i"><span class="attn-ic ${t.kind === "callback" ? "info" : ""}">${icon(KIND_ICON[t.kind] ?? "info", 17)}</span><div class="attn-b"><b>${taskTitle(t)}</b><p>${taskText(t)}</p><div class="attn-a">${taskActions(p, t, back, sheets)}</div></div></div>`;
    const section = (title: string, list: OwnerTask[], none: string) =>
      panel(title, list.length ? `<div class="attn">${list.map(row).join("")}</div>` : `<p class="prose small muted" style="padding:0 20px 16px">${none}</p>`, { flush: true });
    const approvalsList = open.filter((t) => t.kind === "book" || t.kind === "change" || t.kind === "cancel");
    const rules = approvals(p);
    const asks = (["book", "change", "cancel"] as const).filter((k) => rules[k] === "owner");
    const closedRows = ownerTasks
      .closed(p.id, 30)
      .map(
        (t) =>
          `<div class="row g-row"><span class="avatar back">${icon(KIND_ICON[t.kind] ?? "info", 16)}</span><span class="row-main"><span class="row-t">${taskTitle(t)}</span><span class="row-s">${h(t.outcome || t.detail)}</span></span><span class="row-r"><span class="muted small task-when">${when(t.closed_at ?? t.created_at)}</span>${badge(
            t.status === "declined" ? "muted" : "ok",
            t.status === "declined" ? (t.kind === "refund" ? "No refund" : "Declined") : t.kind === "callback" ? "Done" : t.kind === "refund" ? "Sent" : "Approved",
          )}</span></div>`,
      )
      .join("");
    const body = `${pageHead(
      "To do",
      "Guests who asked for you, and requests waiting for your OK. The receptionist adds to this list from calls, WhatsApp and guests' screens; you get a text each time.",
      `<a class="btn btn-quiet" href="${href("/dashboard/receptionist", p)}#rules">${icon("settings", 16)}What needs your OK</a>`,
    )}
<div class="grid g-main">
<div class="stack">
 ${section(
   `Waiting for your OK${approvalsList.length ? ` ${badge("warn", String(approvalsList.length))}` : ""}`,
   approvalsList,
   asks.length ? "Nothing waiting. New requests appear here the moment a guest makes one." : `The receptionist finishes bookings, changes and cancellations itself. <a href="${href("/dashboard/receptionist", p)}#rules">Ask it to check with you first</a>.`,
 )}
 ${section("Call back", open.filter((t) => t.kind === "callback"), "No one is waiting for a call back.")}
 ${section("Refunds", open.filter((t) => t.kind === "refund"), "No refunds to decide. Cancelled bookings with a paid deposit appear here; Simu Desk never sends money itself.")}
</div>
<div class="stack">
 ${panel("Done", closedRows ? `<div class="list">${closedRows}</div>` : empty("check", "Nothing done yet", "Finished items move here."), { flush: !!closedRows })}
</div></div>`;
    return c.html(layout({ title: "To do", p, active: "requests", body, live: true, after: sheets.join("") }));
  });

  r.post("/dashboard/requests/:id/:op", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const to = safeTo(f._to, "/dashboard/requests");
    const id = Number(c.req.param("id"));
    const op = c.req.param("op");
    if (op !== "approve" && op !== "decline") return go(c, p, to);
    const res = op === "approve" ? await approveTask(p, id) : await declineTask(p, id);
    return go(c, p, to, res.ok ? { msg: res.msg } : { err: res.error });
  });
}
