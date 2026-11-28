// "Let the receptionist call": next to every Call back button, the owner can have the AI receptionist make
// the call instead, with a purpose, an optional note and a time. Guardrails live in requestAgentCallback().
import type { Hono } from "hono";
import type { Property } from "../../db";
import { escapeHtml as h } from "../../lib/util";
import { AGENT_PURPOSES, cancelAgentCallback, pendingAgentCallbacks, requestAgentCallback, type AgentPurpose } from "../../callbacks";
import { current, go, hidden } from "../ctx";
import { config } from "../../config";
import { field, href, icon, phone as prettyPhone, sheet } from "../ui";

let seq = 0;

/** Button + sheet. `back` is where to return after scheduling. */
export function agentCallButton(
  p: Property,
  o: { phone: string; name?: string; sessionId?: string; bookingId?: number | null; purpose?: AgentPurpose; back: string; cls?: string },
): { button: string; sheet: string } {
  const id = `ac-${++seq}`;
  const who = o.name || prettyPhone(o.phone);
  const purposes = (Object.keys(AGENT_PURPOSES) as AgentPurpose[])
    .map(
      (k) =>
        `<label class="choice-c"><input type="radio" name="purpose" value="${k}"${k === (o.purpose ?? (o.bookingId ? "confirm_booking" : "finish_booking")) ? " checked" : ""}><span><b>${h(AGENT_PURPOSES[k].label)}</b></span></label>`,
    )
    .join("");
  const body = `<form method="post" action="${href("/dashboard/agent-call", p)}" class="form">
${hidden("phone", o.phone)}${hidden("session", o.sessionId ?? "")}${hidden("booking", o.bookingId ? String(o.bookingId) : "")}${hidden("back", o.back)}
<fieldset class="choice"><legend class="field-l">What is the call for?</legend>${purposes}</fieldset>
${field("Anything the receptionist should know or say", `<textarea name="note" rows="3" maxlength="500" placeholder="e.g. The Garden Cottage is free this weekend. You can offer late check-out."></textarea>`, "It sticks to your normal prices and rules, and only offers extras you write here.")}
<fieldset class="choice choice-row"><legend class="field-l">When</legend>
<label class="choice-c"><input type="radio" name="when" value="now" checked><span><b>Now</b></span></label>
<label class="choice-c"><input type="radio" name="when" value="30m"><span><b>In 30 minutes</b></span></label>
<label class="choice-c"><input type="radio" name="when" value="morning"><span><b>Tomorrow morning</b></span></label></fieldset>
<p class="muted small">Calls are only made between ${callHoursLabel()}. If ${h(who)} doesn't answer, it tries once more 15 minutes later, then sends them an SMS. You get a summary when the call ends.</p>
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${icon("calls", 15)}Schedule the call</button></div></form>`;
  return {
    button: `<button type="button" class="${o.cls ?? "btn btn-quiet btn-sm"}" data-open="${id}">${icon("sparkle", 15)}Let the receptionist call</button>`,
    sheet: sheet(id, `Have the receptionist call ${h(who)}`, body, { sub: "It calls from your Simu Desk number, like a ring-back." }),
  };
}

function callHoursLabel() {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec((process.env.CALL_HOURS ?? "8-20").trim());
  const fmt = (n: number) => `${n % 12 || 12} ${n < 12 || n === 24 ? "am" : "pm"}`;
  return m ? `${fmt(Number(m[1]))} and ${fmt(Number(m[2]))}` : "8 am and 8 pm";
}

const timeLabel = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { timeZone: config.timezone, weekday: "short", hour: "2-digit", minute: "2-digit" });

/** Scheduled receptionist calls, for the Today page. */
export function pendingAgentCalls(p: Property): { title: string; text: string; actions: string }[] {
  return pendingAgentCallbacks(p.id).map((cb) => ({
    title: `Receptionist ${cb.status === "dialing" ? "is calling" : "will call"} ${h(prettyPhone(cb.guest_phone))}`,
    text: `${h(AGENT_PURPOSES[cb.purpose as AgentPurpose]?.label ?? "Follow-up")}${cb.status === "dialing" ? "" : `, ${h(timeLabel(cb.scheduled_for))}`}${cb.note ? `. Your note: “${h(cb.note.slice(0, 80))}${cb.note.length > 80 ? "…" : ""}”` : ""}`,
    actions:
      cb.status === "scheduled"
        ? `<form method="post" action="${href(`/dashboard/agent-call/${cb.id}/cancel`, p)}"><button class="btn btn-quiet btn-sm">Cancel</button></form>`
        : "",
  }));
}

export function registerAgentCall(r: Hono) {
  r.post("/dashboard/agent-call", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const back = String(f.back ?? "/dashboard");
    const safeBack = back.startsWith("/dashboard") ? back : "/dashboard";
    const res = requestAgentCallback(p, {
      phone: String(f.phone ?? ""),
      purpose: String(f.purpose ?? "") as AgentPurpose,
      note: String(f.note ?? ""),
      when: (["now", "30m", "morning"].includes(String(f.when)) ? String(f.when) : "now") as "now" | "30m" | "morning",
      sourceSessionId: String(f.session ?? "") || undefined,
      bookingId: Number(f.booking) || null,
    });
    if (!res.ok) return go(c, p, safeBack, { err: res.error });
    const when = Date.parse(res.cb.scheduled_for) - Date.now() < 90_000 ? "in a moment" : `at ${timeLabel(res.cb.scheduled_for)}`;
    return go(c, p, safeBack, {
      msg: `The receptionist will call ${prettyPhone(res.cb.guest_phone)} ${when}${res.moved ? " (the first time inside calling hours)" : ""}.`,
    });
  });

  r.post("/dashboard/agent-call/:id/cancel", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const ok = cancelAgentCallback(p.id, Number(c.req.param("id")));
    return go(c, p, "/dashboard", ok ? { msg: "Call cancelled." } : { err: "That call has already started or finished." });
  });
}
