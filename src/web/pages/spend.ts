// Spend: what Simu Desk costs this lodge, the budget, and the guardrails (src/governance.ts).
import type { Hono } from "hono";
import { escapeHtml as h } from "../../lib/util";
import {
  budgetState,
  costliestCalls,
  dailySpend,
  limitsFor,
  periodStart,
  prices,
  saveLimits,
  server,
  spendBreakdown,
  type Category,
  type OverBudget,
} from "../../governance";
import { current, go } from "../ctx";
import { ago, badge, field, href, input, layout, pageHead, panel } from "../ui";

const CATEGORY: Record<Category, string> = {
  ai_voice: "AI voice (realtime calls)",
  ai_text: "AI replies and summaries",
  tts: "Spoken replies (text-to-speech)",
  sms: "SMS",
  telco: "Phone minutes (Africa's Talking)",
  test: "Tests (Talk to it, comparisons)",
};

const OVER: Record<OverBudget, string> = {
  basic: "Switch to the basic voice flow (cheaper, still books)",
  message: "Take a message and text you",
  forward: "Ring your phone instead",
  alert: "Keep answering with the AI, just alert me",
};

const kes = (n: number) => `KES ${n < 100 ? n.toFixed(2) : Math.round(n).toLocaleString("en-KE")}`;
const mins = (s: number | null) => (s == null ? "–" : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`);

export function registerSpend(r: Hono) {
  r.get("/dashboard/spend", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const l = limitsFor(p);
    const b = budgetState(p);
    const monthStart = periodStart("month");
    const breakdown = spendBreakdown(p.id, monthStart);
    const days = dailySpend(p.id, 30);
    const top = costliestCalls(p.id, monthStart, 8);
    const pct = (x: number | null) => (x == null ? 0 : Math.min(100, Math.round(x)));
    const tone = (x: number | null) => (x == null ? "" : x >= 100 ? "bad" : x >= 80 ? "warn" : "");

    const warn = server.killSwitch()
      ? `<div class="banner bad">The operator has switched the AI off for every lodge (AI_KILL_SWITCH). Calls are forwarded or turned into messages.</div>`
      : b.serverOver
        ? `<div class="banner bad">The server's monthly AI budget is used up. ${h(OVER[l.overBudget])}.</div>`
        : b.lodgeOver
          ? `<div class="banner bad">This lodge's AI budget is used up. ${h(OVER[l.overBudget])}.</div>`
          : "";

    const meterRow = (label: string, spent: number, budget: number, p2: number | null) =>
      `<div class="spend-meter"><div class="row-t">${label}<span class="num">${kes(spent)}${budget ? ` <span class="muted">of ${kes(budget)}</span>` : ""}</span></div>${
        budget
          ? `<div class="meter ${tone(p2)}" role="progressbar" aria-valuenow="${pct(p2)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct(p2)}%"></i></div>`
          : `<p class="muted small">No budget set.</p>`
      }</div>`;

    const maxDay = Math.max(0.01, ...days.map((d) => d.cost));
    const chart = days.length
      ? `<div class="spark" aria-label="Spend per day, last 30 days">${days
          .map((d) => `<i style="height:${Math.max(3, Math.round((d.cost / maxDay) * 100))}%" title="${d.day}: ${kes(d.cost)}"></i>`)
          .join("")}</div><p class="muted small">Last 30 days. Highest day ${kes(maxDay)}.</p>`
      : `<p class="muted small">Nothing spent yet.</p>`;

    const total = breakdown.reduce((a, x) => a + x.cost, 0);
    const rows = breakdown.length
      ? `<table class="tbl small"><tbody>${breakdown
          .map((x) => `<tr><td>${h(CATEGORY[x.category] ?? x.category)}</td><td class="num">${kes(x.cost)}</td><td class="num muted">${total ? Math.round((100 * x.cost) / total) : 0}%</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="muted small">Nothing spent this month yet.</p>`;

    const calls = top.length
      ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Call</th><th>Length</th><th>Brain</th><th>Booked</th><th class="num">Cost</th></tr></thead><tbody>${top
          .map(
            (x) =>
              `<tr><td><a href="${href(`/dashboard/calls/${encodeURIComponent(x.session_id)}`, p)}">${h(x.caller || "Unknown")}</a> <span class="muted">${ago(x.started_at)}</span></td><td class="num">${mins(x.duration_seconds)}</td><td>${h(x.engine || "Basic")}</td><td>${x.booking_id ? "Yes" : "–"}</td><td class="num">${kes(x.cost)}</td></tr>`,
          )
          .join("")}</tbody></table></div>`
      : `<p class="muted small">No calls this month yet.</p>`;

    const ceiling = server.callMinutesCeiling();
    const opt = (v: number, cur: number, label: string) => `<option value="${v}"${v === cur ? " selected" : ""}>${label}</option>`;
    const form = `<form method="post" action="${href("/dashboard/spend", p)}" class="form spend-limits">
<div class="grid g-2" style="gap:16px">
${field("Monthly AI budget (KES)", input("budget_month_kes", l.monthBudgetKes || "", 'type="number" min="0" step="50" inputmode="numeric" placeholder="No limit"'), "Leave empty for no limit.")}
${field("Daily AI budget (KES)", input("budget_day_kes", l.dayBudgetKes || "", 'type="number" min="0" step="10" inputmode="numeric" placeholder="No limit"'), "Stops one busy or abused day from using the month.")}
</div>
${field("When the budget runs out", `<select name="over_budget">${(Object.keys(OVER) as OverBudget[]).map((k) => `<option value="${k}"${k === l.overBudget ? " selected" : ""}>${h(OVER[k])}</option>`).join("")}</select>`, "You get an SMS at 50%, 80% and 100% of the monthly budget either way.")}
<div class="grid g-3" style="gap:16px">
${field("Longest call", `<select name="max_call_minutes">${[3, 5, 8, 10, 15, 20, 30].filter((m) => m <= ceiling).map((m) => opt(m, l.maxCallMinutes, `${m} minutes`)).join("")}</select>`, "Near the end the receptionist wraps up politely.")}
${field("Calls per number per day", `<select name="max_calls_per_caller">${[3, 5, 8, 12, 20, 0].map((n) => opt(n, l.maxCallsPerCaller, n ? String(n) : "No limit")).join("")}</select>`, "After that, callers leave a message.")}
${field("AI calls at the same time", `<select name="max_concurrent">${[1, 2, 3, 5, 10, 0].map((n) => opt(n, l.maxConcurrent, n ? String(n) : "No limit")).join("")}</select>`, "Extra callers ring your phone or leave a message.")}
</div>
${field("Blocked numbers", `<textarea name="blocklist" rows="3" placeholder="0712 345 678">${h(l.blocklist.join("\n"))}</textarea>`, "One per line. Their calls are rejected without using the AI.")}
<div class="form-foot"><button class="btn">Save limits</button></div></form>`;

    const pb = prices();
    const priceNote = `<div class="panel-b prose small"><p>AI costs are estimates from these rates (USD 1 = KES ${pb.usdToKes}): ${Object.entries(pb.voiceUsdPerMin)
      .map(([k, v]) => `${h(k)} $${v}/min`)
      .join(", ")}; text $${pb.textUsdPerMTokIn} in / $${pb.textUsdPerMTokOut} out per million tokens; speech $${pb.ttsUsdPer1kChars} per 1,000 characters; SMS KES ${pb.smsKes}. Phone minutes use the cost Africa's Talking reports. Whoever runs the server sets real rates with <code>COST_PRICES</code>.</p>
<p>Server limits: calls can't be longer than ${ceiling} minutes, at most ${server.toolCallsCeiling()} booking steps per call${server.monthBudgetKes() ? `, server budget ${kes(server.monthBudgetKes())} a month (${kes(b.serverMonth)} used)` : ""}.</p></div>`;

    const body = `${pageHead("Spend", `What the AI receptionist costs ${h(p.name)}, and the limits that keep it in check.`)}
${warn}
<div class="grid g-main">
${panel("This month", `${meterRow("This month", b.month, b.monthBudget, b.monthPct)}${meterRow("Today", b.day, b.dayBudget, b.dayPct)}${chart}`, { sub: "Includes tests." })}
${panel("Where it goes", rows)}
</div>
<div class="stack" style="margin-top:var(--s4)">
${panel("Limits", form, { id: "limits" })}
${panel("Most expensive calls this month", calls, { flush: !!top.length })}
${panel("How costs are counted", priceNote, { flush: true })}
</div>`;
    return c.html(layout({ title: "Spend", p, active: "spend", body }));
  });

  r.post("/dashboard/spend", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const num = (k: string, min = 0, max = 1e9) => {
      const v = Number(String(f[k] ?? "").replace(/[^\d.]/g, ""));
      return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
    };
    const over = String(f.over_budget ?? "basic");
    saveLimits(p.id, {
      monthBudgetKes: num("budget_month_kes"),
      dayBudgetKes: num("budget_day_kes"),
      overBudget: (Object.keys(OVER).includes(over) ? over : "basic") as OverBudget,
      maxCallMinutes: num("max_call_minutes", 1, server.callMinutesCeiling()) || 10,
      maxCallsPerCaller: num("max_calls_per_caller", 0, 1000),
      maxConcurrent: num("max_concurrent", 0, 100),
      blocklist: String(f.blocklist ?? "")
        .split(/[\n,;]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 500),
    });
    return go(c, p, "/dashboard/spend", { msg: "Limits saved." });
  });
}
