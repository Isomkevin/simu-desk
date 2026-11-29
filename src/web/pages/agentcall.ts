// "Let the receptionist call": the owner has the AI receptionist call a guest, with a purpose, a note and a time.
//   - a button next to every Call back (call page, booking page, Today)
//   - the Receptionist calls page: what's coming up (change, call now, cancel), what happened (delete)
// Guardrails live in requestAgentCallback() / updateAgentCallback() in src/callbacks.ts.
import type { Hono } from "hono";
import { db, type CallbackRecord, type Property } from "../../db";
import { calls } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import {
  AGENT_PURPOSES,
  agentCallById,
  agentCallHistory,
  cancelAgentCallback,
  deleteAgentCallback,
  pendingAgentCallbacks,
  requestAgentCallback,
  updateAgentCallback,
  utcToLocalInput,
  type AgentPurpose,
} from "../../callbacks";
import { current, go, hidden } from "../ctx";
import { config } from "../../config";
import { badge, empty, field, href, icon, input, layout, pageHead, panel, phone as prettyPhone, sheet } from "../ui";

let seq = 0;
/** Where the list lives: a tab on the Calls page. */
export const OUT = "/dashboard/calls?scope=outgoing";
export const outHref = (p: Property) => href("/dashboard/calls", p, { scope: "outgoing" });

function callHoursLabel() {
  const m = /^(\d{1,2})-(\d{1,2})$/.exec((process.env.CALL_HOURS ?? "8-20").trim());
  const fmt = (n: number) => `${n % 12 || 12} ${n < 12 || n === 24 ? "am" : "pm"}`;
  return m ? `${fmt(Number(m[1]))} and ${fmt(Number(m[2]))}` : "8 am and 8 pm";
}
const timeLabel = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: config.timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const guestName = (p: Property, phone: string) =>
  db.query<{ guest_name: string }, [number, string]>("SELECT guest_name FROM bookings WHERE property_id = ? AND guest_phone = ? ORDER BY id DESC LIMIT 1").get(p.id, phone)?.guest_name ?? "";
const who = (p: Property, phone: string) => {
  const n = guestName(p, phone);
  return n ? `${h(n)} <span class="muted">${h(prettyPhone(phone))}</span>` : h(prettyPhone(phone));
};
const nowLocal = () => utcToLocalInput(new Date(Date.now() + 5 * 60_000).toISOString());

function purposeChoices(selected: AgentPurpose) {
  return `<fieldset class="choice"><legend class="field-l">What is the call for?</legend>${(Object.keys(AGENT_PURPOSES) as AgentPurpose[])
    .map((k) => `<label class="choice-c"><input type="radio" name="purpose" value="${k}"${k === selected ? " checked" : ""}><span><b>${h(AGENT_PURPOSES[k].label)}</b></span></label>`)
    .join("")}</fieldset>`;
}
const noteField = (value = "") =>
  field(
    "Anything the receptionist should know or say",
    `<textarea name="note" rows="3" maxlength="500" placeholder="e.g. The Garden Cottage is free this weekend. You can offer late check-out.">${h(value)}</textarea>`,
    "It sticks to your normal prices and rules, and only offers extras you write here.",
  );
function whenChoices(opts: [string, string][], selected: string, atValue: string) {
  return `<fieldset class="choice choice-row"><legend class="field-l">When</legend>${opts
    .map(([v, l]) => `<label class="choice-c"><input type="radio" name="when" value="${v}"${v === selected ? " checked" : ""}><span><b>${h(l)}</b></span></label>`)
    .join("")}</fieldset>
<label class="field ac-at"><span class="field-l">Date and time</span><input type="datetime-local" name="at" value="${h(atValue)}" min="${h(utcToLocalInput(new Date().toISOString()))}"></label>`;
}
const rules = (name: string) =>
  `<p class="muted small">Calls are only made between ${callHoursLabel()}. If ${name} doesn't answer, it tries once more 15 minutes later, then sends them an SMS. You get a summary when the call ends.</p>`;

/** Button + sheet to schedule a call. `back` is where to return afterwards. */
export function agentCallButton(
  p: Property,
  o: { phone: string; name?: string; sessionId?: string; bookingId?: number | null; purpose?: AgentPurpose; back: string; cls?: string },
): { button: string; sheet: string } {
  const id = `ac-${++seq}`;
  const name = o.name || guestName(p, o.phone).split(" ")[0] || prettyPhone(o.phone);
  const body = `<form method="post" action="${href("/dashboard/agent-call", p)}" class="form">
${hidden("phone", o.phone)}${hidden("session", o.sessionId ?? "")}${hidden("booking", o.bookingId ? String(o.bookingId) : "")}${hidden("back", o.back)}
${purposeChoices(o.purpose ?? (o.bookingId ? "confirm_booking" : "finish_booking"))}
${noteField()}
${whenChoices([["now", "Now"], ["30m", "In 30 minutes"], ["morning", "Tomorrow morning"], ["at", "Pick a time"]], "now", nowLocal())}
${rules(h(name))}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${icon("calls", 15)}Schedule the call</button></div></form>`;
  return {
    button: `<button type="button" class="${o.cls ?? "btn btn-quiet btn-sm"}" data-open="${id}">${icon("sparkle", 15)}Let the receptionist call</button>`,
    sheet: sheet(id, `Have the receptionist call ${h(name)}`, body, { sub: "It calls from your Simu Desk number, like a ring-back." }),
  };
}

/** Scheduled receptionist calls, for the Today page. */
export function pendingAgentCalls(p: Property): { title: string; text: string; actions: string }[] {
  return pendingAgentCallbacks(p.id).map((cb) => ({
    title: `Receptionist ${cb.status === "dialing" ? "is calling" : "will call"} ${h(guestName(p, cb.guest_phone) || prettyPhone(cb.guest_phone))}`,
    text: `${h(AGENT_PURPOSES[cb.purpose as AgentPurpose]?.label ?? "Follow-up")}${cb.status === "dialing" ? "" : `, ${h(timeLabel(cb.scheduled_for))}`}${cb.note ? `. Your note: “${h(cb.note.slice(0, 80))}${cb.note.length > 80 ? "…" : ""}”` : ""}`,
    actions: `<a class="btn btn-quiet btn-sm" href="${outHref(p)}">${cb.status === "scheduled" ? "Change or cancel" : "See all"}</a>`,
  }));
}

// ── The page ─────────────────────────────────────────────────────────────────────
function outcome(p: Property, cb: CallbackRecord): { badge: string; detail: string } {
  if (cb.status === "answered") {
    const call = cb.callback_session_id ? calls.bySession(cb.callback_session_id) : null;
    return {
      badge: call?.booking_id ? badge("ok", "Answered, booked") : badge("ok", "Answered"),
      detail: call ? `${call.summary ? h(call.summary) + " " : ""}<a href="${href(`/dashboard/calls/${call.id}`, p)}">Read the call</a>` : "",
    };
  }
  if (cb.status === "no_answer") return { badge: badge("warn", "No answer"), detail: `Tried ${cb.attempts} time${cb.attempts === 1 ? "" : "s"}, then sent them an SMS.` };
  if (cb.status === "failed") return { badge: badge("bad", "Couldn't call"), detail: h(cb.reason.split("; ").slice(1).join("; ") || "The call couldn't be placed.") };
  return { badge: badge("muted", "Cancelled"), detail: "" };
}

function editSheet(p: Property, cb: CallbackRecord): { button: string; sheet: string } {
  const id = `ac-edit-${cb.id}`;
  const name = guestName(p, cb.guest_phone).split(" ")[0] || prettyPhone(cb.guest_phone);
  const body = `<form method="post" action="${href(`/dashboard/receptionist-calls/${cb.id}`, p)}" class="form">
${purposeChoices((cb.purpose as AgentPurpose) || "other")}
${noteField(cb.note ?? "")}
<p class="small">Now set for <b>${h(timeLabel(cb.scheduled_for))}</b>.</p>
${whenChoices([["keep", "Keep that time"], ["now", "Call now"], ["at", "Pick a time"]], "keep", utcToLocalInput(cb.scheduled_for))}
${rules(h(name))}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Close</button><button class="btn">Save changes</button></div></form>`;
  return {
    button: `<button type="button" class="btn btn-quiet btn-sm" data-open="${id}">${icon("edit", 14)}Change</button>`,
    sheet: sheet(id, `Change the call to ${h(name)}`, body),
  };
}

function newCallSheet(p: Property): string {
  const body = `<form method="post" action="${href("/dashboard/agent-call", p)}" class="form">${hidden("back", OUT)}
${field("Guest's phone number", input("phone", "", 'type="tel" inputmode="tel" placeholder="0712 345 678" required autocomplete="off"'))}
${purposeChoices("answer_question")}
${noteField()}
${whenChoices([["now", "Now"], ["30m", "In 30 minutes"], ["morning", "Tomorrow morning"], ["at", "Pick a time"]], "now", nowLocal())}
${rules("they")}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${icon("calls", 15)}Schedule the call</button></div></form>`;
  return sheet("ac-new", "New receptionist call", body, { sub: "The receptionist calls from your Simu Desk number." });
}


/** Calls → Receptionist calls: what's coming up and what's done. */
export function receptionistCallsTab(p: Property): { body: string; sheets: string; newButton: string } {
    const upcoming = pendingAgentCallbacks(p.id);
    const history = agentCallHistory(p.id, 100);
    const sheets: string[] = [newCallSheet(p)];

    const upRows = upcoming.length
      ? `<ul class="ac-list">${upcoming
          .map((cb) => {
            const e = editSheet(p, cb);
            if (cb.status === "scheduled") sheets.push(e.sheet);
            const purpose = AGENT_PURPOSES[cb.purpose as AgentPurpose]?.label ?? "Follow-up";
            return `<li class="ac-item"><div class="ac-when">${cb.status === "dialing" ? `<span class="live-dot" aria-hidden="true"></span><b>Calling now</b>` : `<b>${h(timeLabel(cb.scheduled_for))}</b>`}${cb.attempts ? `<span class="muted small">Try ${cb.attempts + 1} of 2</span>` : ""}</div>
<div class="ac-main"><div class="row-t">${who(p, cb.guest_phone)}</div><p class="small">${h(purpose)}${cb.note ? ` · <span class="muted">“${h(cb.note)}”</span>` : ""}</p>${cb.source_session_id ? `<p class="muted small">Asked from a call on ${h(timeLabel(cb.created_at.includes("T") ? cb.created_at : cb.created_at.replace(" ", "T") + "Z"))}</p>` : ""}</div>
<div class="ac-actions">${
              cb.status === "scheduled"
                ? `${e.button}<form method="post" action="${href(`/dashboard/receptionist-calls/${cb.id}`, p)}">${hidden("when", "now")}${hidden("only_time", "1")}<button class="btn btn-quiet btn-sm">${icon("calls", 14)}Call now</button></form><form method="post" action="${href(`/dashboard/agent-call/${cb.id}/cancel`, p)}">${hidden("back", OUT)}<button class="btn btn-quiet btn-sm">Cancel</button></form>`
                : `<span class="muted small">Can't be changed while it's ringing.</span>`
            }</div></li>`;
          })
          .join("")}</ul>`
      : empty("calls", "Nothing scheduled", `Use <b>Let the receptionist call</b> next to any Call back button, or start one here.`, `<button type="button" class="btn btn-sm" data-open="ac-new">New call</button>`);

    const histRows = history.length
      ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>When</th><th>Guest</th><th>For</th><th>Result</th><th></th></tr></thead><tbody>${history
          .map((cb) => {
            const o = outcome(p, cb);
            const when = cb.updated_at.includes("T") ? cb.updated_at : cb.updated_at.replace(" ", "T") + "Z";
            return `<tr><td>${h(timeLabel(when))}</td><td>${who(p, cb.guest_phone)}</td><td>${h(AGENT_PURPOSES[cb.purpose as AgentPurpose]?.label ?? "Follow-up")}${cb.note ? `<br><span class="muted">“${h(cb.note.slice(0, 90))}${cb.note.length > 90 ? "…" : ""}”</span>` : ""}</td><td>${o.badge}${o.detail ? `<br><span class="muted">${o.detail}</span>` : ""}</td><td class="num"><form method="post" action="${href(`/dashboard/receptionist-calls/${cb.id}/delete`, p)}"><button class="btn-icon" aria-label="Remove from the list" title="Remove from the list">${icon("trash", 16)}</button></form></td></tr>`;
          })
          .join("")}</tbody></table></div>`
      : `<div class="panel-b"><p class="muted small">Calls the receptionist has made for you will show here.</p></div>`;

    const answered = history.filter((x) => x.status === "answered").length;
    const newButton = `<button type="button" class="btn" data-open="ac-new">${icon("plus", 16)}New call</button>`;
    const body = `<p class="muted small" style="margin:0 0 12px">Calls you've asked the receptionist to make for you.</p>
<div class="stack">
${panel(`Coming up${upcoming.length ? ` (${upcoming.length})` : ""}`, upRows, { flush: !!upcoming.length })}
${panel("Done", histRows, { flush: true, sub: history.length ? `${answered} of ${history.length} answered` : "" })}
</div>`;
    return { body, sheets: sheets.join(""), newButton };
}

export function registerAgentCall(r: Hono) {
  // The list now lives under Calls → Receptionist calls; keep the old address working.
  r.get("/dashboard/receptionist-calls", (c) => {
    const p = current(c);
    return p ? c.redirect(outHref(p)) : c.redirect("/dashboard");
  });

  r.post("/dashboard/agent-call", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const back = String(f.back ?? "/dashboard");
    const safeBack = back.startsWith("/dashboard") && !back.startsWith("//") ? back : "/dashboard";
    const when = String(f.when);
    const res = requestAgentCallback(p, {
      phone: String(f.phone ?? ""),
      purpose: String(f.purpose ?? "") as AgentPurpose,
      note: String(f.note ?? ""),
      when: (["now", "30m", "morning", "at"].includes(when) ? when : "now") as "now" | "30m" | "morning" | "at",
      at: String(f.at ?? ""),
      sourceSessionId: String(f.session ?? "") || undefined,
      bookingId: Number(f.booking) || null,
    });
    if (!res.ok) return go(c, p, safeBack, { err: res.error });
    const soon = Date.parse(res.cb.scheduled_for) - Date.now() < 90_000;
    return go(c, p, safeBack, {
      msg: `The receptionist will call ${prettyPhone(res.cb.guest_phone)} ${soon ? "in a moment" : `on ${timeLabel(res.cb.scheduled_for)}`}${res.moved ? " (the first time inside calling hours)" : ""}.`,
    });
  });

  r.post("/dashboard/receptionist-calls/:id", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const id = Number(c.req.param("id"));
    const f = await c.req.parseBody();
    const when = String(f.when ?? "keep");
    const onlyTime = String(f.only_time ?? "") === "1";
    const res = updateAgentCallback(p.id, id, {
      ...(onlyTime ? {} : { purpose: String(f.purpose ?? "") as AgentPurpose, note: String(f.note ?? "") }),
      ...(when === "now" ? { when: "now" as const } : when === "at" ? { when: "at" as const, at: String(f.at ?? "") } : {}),
    });
    if (!res.ok) return go(c, p, OUT, { err: res.error });
    const soon = Date.parse(res.cb.scheduled_for) - Date.now() < 90_000;
    return go(c, p, OUT, {
      msg: soon ? "Calling in a moment." : `Saved. The call is on ${timeLabel(res.cb.scheduled_for)}${res.moved ? " (moved inside calling hours)" : ""}.`,
    });
  });

  r.post("/dashboard/agent-call/:id/cancel", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const back = String((await c.req.parseBody()).back ?? "/dashboard");
    const ok = cancelAgentCallback(p.id, Number(c.req.param("id")));
    return go(c, p, back.startsWith("/dashboard") ? back : "/dashboard", ok ? { msg: "Call cancelled." } : { err: "That call has already started or finished." });
  });

  r.post("/dashboard/receptionist-calls/:id/delete", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const cb = agentCallById(p.id, Number(c.req.param("id")));
    if (cb && (cb.status === "scheduled" || cb.status === "dialing")) return go(c, p, OUT, { err: "Cancel the call before removing it." });
    const ok = deleteAgentCallback(p.id, Number(c.req.param("id")));
    return go(c, p, OUT, ok ? { msg: "Removed from the list." } : {});
  });
}
