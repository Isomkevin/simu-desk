// Usage: what the AI receptionist costs this lodge, in plain words, for the owner.
// The technical guardrails (call length, simultaneous calls, rates, server limits) live in the operator's
// admin panel (admin.ts). Owners see their allowance, choose what happens when it runs out, and block numbers.
import type { Hono } from "hono";
import { db } from "../../db";
import { escapeHtml as h } from "../../lib/util";
import { budgetState, limitsFor, periodStart, saveLimits, server, spendBreakdown, type Category, type OverBudget } from "../../governance";
import { current, go } from "../ctx";
import { field, href, input, layout, pageHead, panel } from "../ui";

const PLAIN: Record<Category, string> = {
  ai_voice: "AI conversations",
  ai_text: "AI conversations (step-by-step calls)",
  tts: "Spoken replies",
  sms: "Text messages",
  telco: "Phone call minutes",
  test: "Tests you ran",
};

const OVER: Record<OverBudget, { title: string; text: string }> = {
  basic: { title: "Keep answering, more simply", text: "The receptionist still answers and books, using a slower step-by-step voice that costs less." },
  forward: { title: "Ring my phone", text: "Calls come straight to you, as if Simu Desk were off." },
  message: { title: "Take a message", text: "Callers hear a short message and you get an SMS with their number." },
  alert: { title: "Keep going as normal", text: "Nothing changes. You just get the SMS. Costs can go over your allowance." },
};

const kes = (n: number) => `KES ${n < 100 ? n.toFixed(2) : Math.round(n).toLocaleString("en-KE")}`;
const pretty = (phone: string) => phone.replace(/^\+254(\d{3})(\d{3})(\d{3})$/, "0$1 $2 $3");

export function registerSpend(r: Hono) {
  r.get("/dashboard/spend", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const l = limitsFor(p);
    const b = budgetState(p);
    const since = periodStart("month");
    const breakdown = spendBreakdown(p.id, since).filter((x) => x.cost >= 0.005);
    const stats = db
      .query<{ n: number; booked: number }, [number, string]>("SELECT COUNT(*) AS n, SUM(booking_id IS NOT NULL) AS booked FROM calls WHERE property_id = ? AND started_at >= ? AND mode != 'voice-test' AND is_test = 0")
      .get(p.id, since)!;
    const booked = stats.booked ?? 0;
    const pct = b.monthPct == null ? null : Math.round(b.monthPct);

    const headline =
      server.killSwitch() || b.serverOver
        ? `<div class="banner bad">The AI receptionist is paused by Simu Desk right now. ${h(OVER[l.overBudget].text)}</div>`
        : b.lodgeOver
          ? `<div class="banner bad">You've reached your ${b.dayBudget && b.day >= b.dayBudget ? "daily" : "monthly"} allowance. ${h(OVER[l.overBudget].text)}</div>`
          : "";

    const allowance = b.monthBudget
      ? `<p class="usage-big num">${kes(b.month)} <span class="muted">of ${kes(b.monthBudget)} this month</span></p>
<div class="meter ${pct! >= 100 ? "bad" : pct! >= 80 ? "warn" : ""}" role="progressbar" aria-valuenow="${Math.min(100, pct!)}" aria-valuemin="0" aria-valuemax="100" aria-label="Allowance used"><i style="width:${Math.min(100, pct!)}%"></i></div>
<p class="muted small">${pct! >= 100 ? "Allowance used up." : `${100 - pct!}% left.`} We text you at 50%, 80% and 100%.${b.dayBudget ? ` Daily allowance: ${kes(b.day)} of ${kes(b.dayBudget)} used today.` : ""}</p>`
      : `<p class="usage-big num">${kes(b.month)} <span class="muted">this month</span></p><p class="muted small">No monthly allowance is set for your lodge. Ask Simu Desk support if you'd like one.</p>`;

    const facts = `<div class="facts facts-3">
<div class="fact"><div class="fact-n num">${stats.n}</div><div class="fact-l">calls this month</div></div>
<div class="fact"><div class="fact-n num">${booked}</div><div class="fact-l">${booked === 1 ? "booking" : "bookings"} from calls</div></div>
<div class="fact"><div class="fact-n num">${booked ? kes(b.month / booked) : "–"}</div><div class="fact-l">cost per booking</div></div>
</div>`;

    const total = breakdown.reduce((a, x) => a + x.cost, 0);
    const where = breakdown.length
      ? `<ul class="usage-list">${breakdown
          .map((x) => `<li><span>${h(PLAIN[x.category] ?? x.category)}</span><span class="num">${kes(x.cost)}</span><i style="width:${total ? Math.round((100 * x.cost) / total) : 0}%"></i></li>`)
          .join("")}</ul>`
      : `<p class="muted small">Nothing yet this month.</p>`;

    const choice = `<form method="post" action="${href("/dashboard/spend/when-full", p)}" class="form"><fieldset class="choice"><legend class="sr">When the allowance runs out</legend>${(Object.keys(OVER) as OverBudget[])
      .map(
        (k) =>
          `<label class="choice-c"><input type="radio" name="over_budget" value="${k}"${k === l.overBudget ? " checked" : ""} onchange="this.form.submit()"><span><b>${h(OVER[k].title)}</b><span class="muted small">${h(OVER[k].text)}</span></span></label>`,
      )
      .join("")}</fieldset><noscript><button class="btn btn-sm">Save</button></noscript></form>`;

    const blocked = `${
      l.blocklist.length
        ? `<ul class="usage-list plain">${l.blocklist
            .map(
              (n) =>
                `<li><span class="num">${h(pretty(n))}</span><form method="post" action="${href("/dashboard/spend/unblock", p)}"><input type="hidden" name="number" value="${h(n)}"><button class="btn btn-quiet btn-sm">Unblock</button></form></li>`,
            )
            .join("")}</ul>`
        : `<p class="muted small">No blocked numbers.</p>`
    }
<form method="post" action="${href("/dashboard/spend/block", p)}" class="form-row" style="gap:8px;margin-top:10px;align-items:end">${field("Block a number", input("number", "", 'type="tel" inputmode="tel" placeholder="0712 345 678" required'))}<div><button class="btn btn-quiet">Block</button></div></form>
<p class="muted small">Calls from blocked numbers are turned away before the receptionist answers, so they cost almost nothing.</p>`;

    const safety = `<div class="panel-b prose small"><p>To keep costs predictable, Simu Desk also:</p><ul>
<li>wraps up and ends calls that go past ${l.maxCallMinutes} minutes, after offering to text the details;</li>
<li>hangs up on silent lines after about a minute;</li>
${l.maxCallsPerCaller ? `<li>takes a message after ${l.maxCallsPerCaller} calls from the same number in a day;</li>` : ""}
${l.maxConcurrent ? `<li>rings your phone if more than ${l.maxConcurrent} people call at the same moment;</li>` : ""}
<li>rings back a missed caller at most once a day.</li></ul><p>Amounts include Africa's Talking call charges and estimates for the AI. Questions about your bill? Contact Simu Desk support.</p></div>`;

    const body = `${pageHead("Usage", `What the AI receptionist has cost ${h(p.name)} this month.`)}
${headline}
<div class="grid g-main">
<div class="stack">
${panel("Your allowance", allowance)}
${facts}
${panel("When your allowance runs out", choice)}
</div>
<div class="stack">
${panel("Where it goes", where)}
${panel("Blocked numbers", blocked)}
${panel("Built-in limits", safety, { flush: true })}
</div></div>`;
    return c.html(layout({ title: "Usage", p, active: "spend", body }));
  });

  r.post("/dashboard/spend/when-full", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const v = String((await c.req.parseBody()).over_budget ?? "");
    if (!(v in OVER)) return go(c, p, "/dashboard/spend");
    saveLimits(p.id, { overBudget: v as OverBudget });
    return go(c, p, "/dashboard/spend", { msg: `Saved: ${OVER[v as OverBudget].title.toLowerCase()}.` });
  });

  r.post("/dashboard/spend/block", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const raw = String((await c.req.parseBody()).number ?? "").trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length < 9) return go(c, p, "/dashboard/spend", { err: "That doesn't look like a phone number." });
    const norm = digits.startsWith("254") ? `+${digits}` : digits.startsWith("0") ? `+254${digits.slice(1)}` : `+${digits}`;
    const l = limitsFor(p);
    if (p.owner_phone && norm === p.owner_phone) return go(c, p, "/dashboard/spend", { err: "That's your own number." });
    if (!l.blocklist.includes(norm)) saveLimits(p.id, { blocklist: [...l.blocklist, norm].slice(0, 500) });
    return go(c, p, "/dashboard/spend", { msg: `${pretty(norm)} is blocked.` });
  });

  r.post("/dashboard/spend/unblock", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const n = String((await c.req.parseBody()).number ?? "");
    saveLimits(p.id, { blocklist: limitsFor(p).blocklist.filter((x) => x !== n) });
    return go(c, p, "/dashboard/spend", { msg: `${pretty(n)} is unblocked.` });
  });
}
