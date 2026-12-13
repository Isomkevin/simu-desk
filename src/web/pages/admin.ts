// Operator admin panel (/admin): every lodge's spend and the technical guardrails, for whoever runs Simu Desk.
// Signed in as "admin" with ADMIN_PASSWORD. Lodge owners see a plain-language Usage page instead (spend.ts).
import { Hono } from "hono";
import { db, type Property } from "../../db";
import { properties } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import {
  DEFAULT_PRICES,
  budgetState,
  costliestCalls,
  dailySpend,
  getSetting,
  limitsFor,
  periodStart,
  prices,
  saveLimits,
  server,
  setSetting,
  settingSource,
  spendBreakdown,
  type Category,
  type OverBudget,
} from "../../governance";
import { status as consoleStatus } from "../../consolelink";
import { registerAdminLanguages } from "./adminlang";
import { registerAdminKeys } from "./adminkeys";
import { adminLayout, ago, badge, confirmForm, field, input, pageHead, panel, toggle } from "../ui";
import { cleanUrl, DEFAULT_LOCAL_MODEL, LOCAL_MODELS, localStt, saveLocalStt, WHISPER_LANGS, type SttFallback, type SttScope } from "../../ai/localstt";
import { testLocalStt } from "../../ai/stt";
import { LANGUAGES } from "../../lang/languages";
import { join as joinPath } from "node:path";

export const CATEGORY: Record<Category, string> = {
  ai_voice: "AI voice (realtime)",
  ai_text: "AI text (turn-by-turn, summaries)",
  tts: "Text-to-speech",
  sms: "SMS",
  telco: "Phone minutes (AT)",
  test: "Tests",
};
const OVER: Record<OverBudget, string> = {
  basic: "Basic turn-by-turn flow",
  message: "Take a message",
  forward: "Forward to owner",
  alert: "Alert only (keep AI)",
};
const kes = (n: number) => `KES ${n < 100 ? n.toFixed(2) : Math.round(n).toLocaleString("en-KE")}`;
const go = (c: any, path: string, flash: { msg?: string; err?: string } = {}) => {
  const u = new URL(path, "http://x");
  if (flash.msg) u.searchParams.set("msg", flash.msg);
  if (flash.err) u.searchParams.set("err", flash.err);
  return c.redirect(u.pathname + u.search + u.hash);
};

function monthStats(p: Property) {
  const since = periodStart("month");
  const r = db
    .query<{ n: number; booked: number }, [number, string]>("SELECT COUNT(*) AS n, SUM(booking_id IS NOT NULL) AS booked FROM calls WHERE property_id = ? AND started_at >= ? AND mode != 'voice-test' AND is_test = 0")
    .get(p.id, since)!;
  return { calls: r.n, booked: r.booked ?? 0 };
}

const statusOf = (b: ReturnType<typeof budgetState>) => {
  const pct = Math.max(b.monthPct ?? 0, b.dayPct ?? 0);
  if (b.lodgeOver) return badge("bad", "Over budget");
  if (pct >= 80) return badge("warn", `${Math.round(pct)}% used`);
  if (b.monthBudget || b.dayBudget) return badge("ok", "Within budget");
  return badge("muted", "No budget");
};

export const adminRoutes = new Hono();
registerAdminLanguages(adminRoutes);
registerAdminKeys(adminRoutes);

// ── Overview ───────────────────────────────────────────────────────────────────────
adminRoutes.get("/admin", (c) => {
  const lodges = properties.all();
  const monthStart = periodStart("month");
  const rows = lodges.map((p) => ({ p, b: budgetState(p), s: monthStats(p), l: limitsFor(p) }));
  const total = rows.reduce((a, r) => a + r.b.month, 0);
  const calls = rows.reduce((a, r) => a + r.s.calls, 0);
  const booked = rows.reduce((a, r) => a + r.s.booked, 0);
  const sb = server.monthBudgetKes();
  const sbPct = sb ? Math.min(100, Math.round((100 * total) / sb)) : 0;

  const kill = server.killSwitch();
  const killPanel = panel(
    "Kill switch",
    `<div class="panel-b"><p>${kill ? `<b>The AI is OFF on every lodge.</b> Calls ring the owner or become messages.` : "The AI is answering calls normally."}</p>
${
  server.killSwitchForcedByEnv()
    ? `<p class="muted small">Forced on by AI_KILL_SWITCH in the server environment. Remove it there and restart to turn the AI back on.</p>`
    : server.killSwitchFromConsole()
      ? `<p class="muted small">Switched off from your operator console. Turn it back on there.</p>`
    : kill
      ? `<form method="post" action="/admin/kill"><input type="hidden" name="on" value="0"><button class="btn">Turn the AI back on</button></form>`
      : confirmForm("/admin/kill", "Turn the AI off everywhere", "Every lodge stops using the AI straight away: calls ring the owners or become messages, until you turn it back on.", {
          title: "Turn the AI off for every lodge?",
          confirmLabel: "Turn it off",
          cls: "btn btn-danger-solid",
          extra: '<input type="hidden" name="on" value="1">',
        })
}</div>`,
    { flush: true },
  );

  const table = `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Lodge</th><th class="num">This month</th><th class="num">Budget</th><th class="num">Today</th><th class="num">Calls</th><th class="num">Per call</th><th class="num">Per booking</th><th>When over</th><th>Status</th></tr></thead><tbody>${rows
    .sort((a, b) => b.b.month - a.b.month)
    .map(
      ({ p, b, s, l }) =>
        `<tr><td><a href="/admin/lodges/${p.id}">${h(p.name)}</a></td><td class="num">${kes(b.month)}</td><td class="num">${b.monthBudget ? kes(b.monthBudget) : "–"}</td><td class="num">${kes(b.day)}${b.dayBudget ? ` / ${kes(b.dayBudget)}` : ""}</td><td class="num">${s.calls}</td><td class="num">${s.calls ? kes(b.month / s.calls) : "–"}</td><td class="num">${s.booked ? kes(b.month / s.booked) : "–"}</td><td>${h(OVER[l.overBudget])}</td><td>${statusOf(b)}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;

  const cats = db
    .query<{ category: Category; cost: number }, [string]>("SELECT category, SUM(cost_kes) AS cost FROM usage_events WHERE created_at >= ? GROUP BY category ORDER BY cost DESC")
    .all(monthStart);
  const catRows = cats.length
    ? `<table class="tbl small"><tbody>${cats.map((x) => `<tr><td>${h(CATEGORY[x.category] ?? x.category)}</td><td class="num">${kes(x.cost)}</td><td class="num muted">${total ? Math.round((100 * x.cost) / total) : 0}%</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted small">Nothing spent this month yet.</p>`;

  const alerts = db
    .query<{ property_id: number; period: string; threshold: number; sent_at: string }, []>("SELECT * FROM budget_alerts ORDER BY sent_at DESC LIMIT 8")
    .all();
  const alertList = alerts.length
    ? `<ul class="plain small">${alerts.map((a) => `<li>${h(properties.byId(a.property_id)?.name ?? "?")}: ${a.threshold}% of ${a.period.startsWith("day:") ? "the daily" : "the monthly"} budget <span class="muted">${ago(a.sent_at)}</span></li>`).join("")}</ul>`
    : `<p class="muted small">No budget alerts yet.</p>`;

  const body = `${pageHead("Overview", "Spend and guardrails across every lodge on this server.")}
${kill ? `<div class="banner bad">The AI is switched off for every lodge.</div>` : ""}
<div class="facts">
<div class="fact"><div class="fact-n num">${kes(total)}</div><div class="fact-l">spent this month${sb ? ` of ${kes(sb)} (${sbPct}%)` : ""}</div></div>
<div class="fact"><div class="fact-n num">${calls}</div><div class="fact-l">calls this month</div></div>
<div class="fact"><div class="fact-n num">${calls ? kes(total / calls) : "–"}</div><div class="fact-l">average per call</div></div>
<div class="fact"><div class="fact-n num">${booked ? kes(total / booked) : "–"}</div><div class="fact-l">AI cost per booking</div></div>
</div>
<div class="stack">
${panel("Lodges", table, { flush: true })}
<div class="grid g-3">
${panel("Where it goes (all lodges)", catRows)}
${panel("Recent budget alerts", alertList)}
${killPanel}
</div></div>`;
  return c.html(adminLayout({ title: "Overview", active: "overview", body }));
});

adminRoutes.post("/admin/kill", async (c) => {
  const f = await c.req.parseBody();
  const on = String(f.on) === "1";
  setSetting("kill_switch", on ? "1" : null);
  return go(c, "/admin", { msg: on ? "The AI is now off for every lodge." : "The AI is answering calls again." });
});

// ── One lodge ──────────────────────────────────────────────────────────────────────
adminRoutes.get("/admin/lodges/:id", (c) => {
  const p = properties.byId(Number(c.req.param("id")));
  if (!p) return go(c, "/admin", { err: "No such lodge." });
  const l = limitsFor(p);
  const b = budgetState(p);
  const monthStart = periodStart("month");
  const breakdown = spendBreakdown(p.id, monthStart);
  const top = costliestCalls(p.id, monthStart, 10);
  const days = dailySpend(p.id, 30);
  const maxDay = Math.max(0.01, ...days.map((d) => d.cost));
  const ceiling = server.callMinutesCeiling();
  const opt = (v: number, cur: number, label: string) => `<option value="${v}"${v === cur ? " selected" : ""}>${label}</option>`;

  const form = `<form method="post" action="/admin/lodges/${p.id}" class="form spend-limits">
<div class="grid g-2" style="gap:16px">
${field("Monthly AI budget (KES)", input("budget_month_kes", l.monthBudgetKes || "", 'type="number" min="0" step="50" placeholder="No limit"'), "The lodge's allowance. Owners see it, can't raise it.")}
${field("Daily AI budget (KES)", input("budget_day_kes", l.dayBudgetKes || "", 'type="number" min="0" step="10" placeholder="No limit"'))}
</div>
${field("When the budget runs out", `<select name="over_budget">${(Object.keys(OVER) as OverBudget[]).map((k) => `<option value="${k}"${k === l.overBudget ? " selected" : ""}>${h(OVER[k])}</option>`).join("")}</select>`, "The owner can change this too, in plain words.")}
<div class="grid g-3" style="gap:16px">
${field("Max call length", `<select name="max_call_minutes">${[3, 5, 8, 10, 15, 20, 30, 45, 60].filter((m) => m <= ceiling).map((m) => opt(m, l.maxCallMinutes, `${m} min`)).join("")}</select>`, `Server ceiling ${ceiling} min.`)}
${field("Calls per number per day", `<select name="max_calls_per_caller">${[3, 5, 8, 12, 20, 50, 0].map((n) => opt(n, l.maxCallsPerCaller, n ? String(n) : "No limit")).join("")}</select>`)}
${field("Concurrent AI calls", `<select name="max_concurrent">${[1, 2, 3, 5, 10, 20, 0].map((n) => opt(n, l.maxConcurrent, n ? String(n) : "No limit")).join("")}</select>`)}
</div>
${field("Blocked numbers", `<textarea name="blocklist" rows="3">${h(l.blocklist.join("\n"))}</textarea>`, "One per line. Owners can add and remove these too.")}
<div class="form-foot"><button class="btn">Save limits</button></div></form>`;

  const rows = breakdown.length
    ? `<table class="tbl small"><tbody>${breakdown.map((x) => `<tr><td>${h(CATEGORY[x.category] ?? x.category)}</td><td class="num">${kes(x.cost)}</td><td class="num muted">${Math.round(x.quantity).toLocaleString("en-KE")}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted small">Nothing this month.</p>`;
  const calls = top.length
    ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Session</th><th>Caller</th><th class="num">Length</th><th>Brain</th><th>Booked</th><th class="num">Cost</th></tr></thead><tbody>${top
        .map(
          (x) =>
            `<tr><td><a href="/dashboard/calls/${encodeURIComponent(x.session_id)}?p=${encodeURIComponent(p.slug)}"><code>${h(x.session_id.slice(0, 18))}</code></a></td><td>${h(x.caller || "–")} <span class="muted">${ago(x.started_at)}</span></td><td class="num">${x.duration_seconds ?? "–"} s</td><td>${h(x.engine || "turn-by-turn")}</td><td>${x.booking_id ? "Yes" : "–"}</td><td class="num">${kes(x.cost)}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<p class="muted small">No calls this month.</p>`;

  const body = `${pageHead(p.name, `<a href="/admin">All lodges</a> · <a href="/dashboard/spend?p=${encodeURIComponent(p.slug)}">What the owner sees</a>`)}
<div class="grid g-main">
${panel(
  "This month",
  `<p class="num"><b>${kes(b.month)}</b>${b.monthBudget ? ` of ${kes(b.monthBudget)} (${Math.round(b.monthPct ?? 0)}%)` : ""} · today ${kes(b.day)}${b.dayBudget ? ` of ${kes(b.dayBudget)}` : ""} ${statusOf(b)}</p>
<div class="spark">${days.map((d) => `<i style="height:${Math.max(3, Math.round((d.cost / maxDay) * 100))}%" title="${d.day}: ${kes(d.cost)}"></i>`).join("")}</div>`,
)}
${panel("By cost type", rows, { sub: "Quantity in seconds, tokens, characters or SMS segments." })}
</div>
<div class="stack" style="margin-top:var(--s4)">
${panel("Guardrails", form)}
${panel("Most expensive calls this month", calls, { flush: !!top.length })}
</div>`;
  return c.html(adminLayout({ title: p.name, active: "overview", body }));
});

adminRoutes.post("/admin/lodges/:id", async (c) => {
  const p = properties.byId(Number(c.req.param("id")));
  if (!p) return go(c, "/admin");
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
  return go(c, `/admin/lodges/${p.id}`, { msg: `Guardrails saved for ${p.name}.` });
});

// ── Usage log ──────────────────────────────────────────────────────────────────────
function usageQuery(q: Record<string, string>, limit: number) {
  const where: string[] = [];
  const args: (string | number)[] = [];
  if (q.lodge) (where.push("u.property_id = ?"), args.push(Number(q.lodge)));
  if (q.category) (where.push("u.category = ?"), args.push(q.category));
  if (q.session) (where.push("u.session_id = ?"), args.push(q.session));
  const days = Math.min(366, Math.max(1, Number(q.days ?? 30) || 30));
  where.push("u.created_at >= ?");
  args.push(new Date(Date.now() - days * 86400e3).toISOString());
  return db
    .query<any, any[]>(
      `SELECT u.*, p.name AS lodge FROM usage_events u LEFT JOIN properties p ON p.id = u.property_id WHERE ${where.join(" AND ")} ORDER BY u.id DESC LIMIT ${limit}`,
    )
    .all(...args);
}

adminRoutes.get("/admin/usage", (c) => {
  const q = c.req.query();
  const rows = usageQuery(q, 300);
  const sel = (name: string, opts: [string, string][], cur = "") =>
    `<select name="${name}" onchange="this.form.submit()">${opts.map(([v, l]) => `<option value="${h(v)}"${v === cur ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`;
  const filters = `<form method="get" class="form-row" style="gap:10px;flex-wrap:wrap;margin-bottom:12px">
${sel("lodge", [["", "All lodges"], ...properties.all().map((p): [string, string] => [String(p.id), p.name])], q.lodge)}
${sel("category", [["", "All cost types"], ...Object.entries(CATEGORY)], q.category)}
${sel("days", [["1", "Today"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]], q.days ?? "30")}
<a class="btn btn-quiet btn-sm" href="/admin/usage.csv?${new URLSearchParams(q)}">Download CSV</a></form>`;
  const table = rows.length
    ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>When</th><th>Lodge</th><th>Type</th><th>Item</th><th class="num">Quantity</th><th>Call</th><th class="num">KES</th></tr></thead><tbody>${rows
        .map(
          (r) =>
            `<tr><td>${ago(r.created_at)}</td><td>${h(r.lodge ?? "Server")}</td><td>${h(CATEGORY[r.category as Category] ?? r.category)}</td><td>${h(r.item)}${r.actual ? ` ${badge("ok", "billed")}` : ""}</td><td class="num">${Math.round(r.quantity).toLocaleString("en-KE")} ${h(r.unit)}</td><td>${r.session_id ? `<a href="/admin/usage?session=${encodeURIComponent(r.session_id)}"><code>${h(r.session_id.slice(0, 14))}</code></a>` : "–"}</td><td class="num">${r.cost_kes.toFixed(2)}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<p class="muted small">No usage in this period.</p>`;
  const body = `${pageHead("Usage log", "Every metered cost. \"Billed\" means the provider reported the amount; the rest are estimates from your rates.")}
${panel("", filters + table)}`;
  return c.html(adminLayout({ title: "Usage log", active: "usage", body }));
});

adminRoutes.get("/admin/usage.csv", (c) => {
  const rows = usageQuery(c.req.query(), 100_000);
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = ["created_at,lodge,category,item,quantity,unit,session_id,cost_kes,billed"]
    .concat(rows.map((r) => [r.created_at, r.lodge ?? "", r.category, r.item, r.quantity, r.unit, r.session_id, r.cost_kes, r.actual ? 1 : 0].map(esc).join(",")))
    .join("\n");
  return c.body(csv, 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="simu-desk-usage.csv"` });
});

// ── Server settings ────────────────────────────────────────────────────────────────
adminRoutes.get("/admin/settings", (c) => {
  const pb = prices();
  const src = (key: string, env: string) =>
    ({ console: "Set by your operator console", panel: "Set here", env: `From ${env}`, default: "Default" })[settingSource(key, env)];
  const link = consoleStatus;
  const consoleNote = process.env.CONSOLE_URL
    ? `<div class="banner">${link.lastOk ? `Connected to the operator console (last report ${ago(link.lastOk)}).` : "Not connected to the operator console yet."}${link.lastError ? ` Last error: ${h(link.lastError)}.` : ""} Values the console sets take priority over this page.</div>`
    : "";
  const priceField = (label: string, name: string, v: number, hint = "") => field(label, input(name, v, 'type="number" min="0" step="any"'), hint);
  const body = `${pageHead("Server settings", "Limits no lodge can loosen, and the rates used to estimate AI costs.")}
${consoleNote}
<form method="post" action="/admin/settings" class="form stack spend-limits">
${panel(
  "Server limits",
  `<div class="grid g-3" style="gap:16px">
${field("Server monthly budget (KES)", input("server_budget_month_kes", server.monthBudgetKes() || "", 'type="number" min="0" step="100" placeholder="No limit"'), `All lodges together. ${src("server_budget_month_kes", "SERVER_BUDGET_MONTH_KES")}.`)}
${field("Longest call any lodge may allow (min)", input("max_call_minutes_ceiling", server.callMinutesCeiling(), 'type="number" min="1" max="120"'), `${src("max_call_minutes_ceiling", "MAX_CALL_MINUTES_CEILING")}.`)}
${field("Booking steps per call", input("max_tool_calls_per_call", server.toolCallsCeiling(), 'type="number" min="5" max="200"'), `${src("max_tool_calls_per_call", "MAX_TOOL_CALLS_PER_CALL")}.`)}
</div>`,
)}
${panel(
  "Rates",
  `<p class="muted small">AI providers bill in US dollars; set what you actually pay. Africa's Talking call costs come from AT when it reports them. ${getSetting("prices") ? "Saved here." : process.env.COST_PRICES ? "Currently from COST_PRICES." : "Currently the built-in estimates."}</p>
<div class="grid g-3" style="gap:16px;margin-top:10px">
${priceField("USD → KES", "usdToKes", pb.usdToKes)}
${Object.keys({ ...DEFAULT_PRICES.voiceUsdPerMin, ...pb.voiceUsdPerMin })
  .map((k) => priceField(`${k} voice, USD per minute`, `voice_${k}`, pb.voiceUsdPerMin[k] ?? 0))
  .join("")}
${priceField("Text in, USD per million tokens", "textUsdPerMTokIn", pb.textUsdPerMTokIn)}
${priceField("Text out, USD per million tokens", "textUsdPerMTokOut", pb.textUsdPerMTokOut)}
${priceField("Text-to-speech, USD per 1,000 characters", "ttsUsdPer1kChars", pb.ttsUsdPer1kChars)}
${priceField("SMS, KES per segment", "smsKes", pb.smsKes)}
${priceField("Phone minute estimate, KES", "telcoKesPerMin", pb.telcoKesPerMin, "Used only when AT reports no cost.")}
</div>`,
)}
<div class="form-foot"><button class="btn">Save settings</button></div>
</form>
${speechPanel(c.req.query("stt"))}`;
  return c.html(adminLayout({ title: "Server settings", active: "settings", body }));
});

adminRoutes.post("/admin/settings", async (c) => {
  const f = await c.req.parseBody();
  const n = (k: string) => {
    const raw = String(f[k] ?? "").trim();
    if (!raw) return null;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : null;
  };
  const budget = n("server_budget_month_kes");
  setSetting("server_budget_month_kes", budget ? String(budget) : null);
  const ceil = n("max_call_minutes_ceiling");
  setSetting("max_call_minutes_ceiling", ceil ? String(Math.min(120, Math.max(1, Math.round(ceil)))) : null);
  const tools = n("max_tool_calls_per_call");
  setSetting("max_tool_calls_per_call", tools ? String(Math.min(200, Math.max(5, Math.round(tools)))) : null);
  const pb = prices();
  const voice: Record<string, number> = {};
  for (const k of Object.keys({ ...DEFAULT_PRICES.voiceUsdPerMin, ...pb.voiceUsdPerMin })) voice[k] = n(`voice_${k}`) ?? pb.voiceUsdPerMin[k] ?? 0;
  const saved = {
    usdToKes: n("usdToKes") || pb.usdToKes,
    voiceUsdPerMin: voice,
    textUsdPerMTokIn: n("textUsdPerMTokIn") ?? pb.textUsdPerMTokIn,
    textUsdPerMTokOut: n("textUsdPerMTokOut") ?? pb.textUsdPerMTokOut,
    ttsUsdPer1kChars: n("ttsUsdPer1kChars") ?? pb.ttsUsdPer1kChars,
    smsKes: n("smsKes") ?? pb.smsKes,
    telcoKesPerMin: n("telcoKesPerMin") ?? pb.telcoKesPerMin,
  };
  setSetting("prices", JSON.stringify(saved));
  return go(c, "/admin/settings", { msg: "Server settings saved. New rates apply to costs from now on." });
});

// ── Speech-to-text on this server (src/ai/localstt.ts) ────────────────────────────────

const SAMPLE_TEXT = "Hello, I would like to book the Lake View Cottage for two nights from Friday.";

/** A labelled group of radio rows (not a <label>: the rows are labels themselves) */
const group = (title: string, body: string) => `<div class="field"><span class="field-l">${title}</span>${body}</div>`;

function speechPanel(result?: string) {
  let cfg = localStt();
  // After Test, show the form as it was tested (not yet saved)
  try {
    const t = result ? (JSON.parse(result).form as Partial<typeof cfg> | undefined) : undefined;
    if (t) cfg = { ...cfg, ...t, url: cleanUrl(t.url) || cfg.url };
  } catch {}
  const radios = (name: string, v: string, opts: [string, string, string][]) =>
    `<div class="stack radio-group" style="gap:8px" role="radiogroup">${opts
      .map(([val, label, hint]) => `<label class="radio-row"><input type="radio" name="${name}" value="${val}"${v === val ? " checked" : ""}><span><b>${label}</b><span class="field-h">${hint}</span></span></label>`)
      .join("")}</div>`;
  const known = LOCAL_MODELS.some((m) => m.id === cfg.model);
  const models = `<select name="model">${LOCAL_MODELS.map((m) => `<option value="${h(m.id)}"${m.id === cfg.model ? " selected" : ""}>${h(m.label)}</option>`).join("")}${
    known ? "" : `<option value="${h(cfg.model)}" selected>${h(cfg.model)}</option>`
  }</select>`;
  const notHeard = LANGUAGES.filter((l) => !WHISPER_LANGS.has(l.code)).map((l) => l.name);
  const from = result ? "Tested below; not saved yet." : { panel: "Set here.", env: "From STT_URL in the environment until you save here.", off: "Not set up yet." }[cfg.source];
  let tested = "";
  if (result) {
    try {
      const r = JSON.parse(result) as { ok: boolean; text?: string; error?: string; ms: number };
      tested = r.ok
        ? `<div class="note ok" role="status"><span><b>It works.</b> Heard in ${(r.ms / 1000).toFixed(1)} s: “${h(r.text || "(nothing)")}”<br><span class="muted small">The sample says: “${SAMPLE_TEXT}”</span></span></div>`
        : `<div class="note warn" role="alert"><span><b>That didn't work.</b> ${h(friendly(r.error ?? ""))}</span></div>`;
    } catch {}
  }
  return `<form method="post" action="/admin/settings/speech" class="form stack" id="speech">
${panel(
  "Speech-to-text on this server",
  `<p class="muted small" style="margin:0 0 12px">Transcribe calls with a Whisper server you run yourself, so call audio doesn't go to an AI provider to be written down. ${from}</p>
${tested}
${toggle("on", cfg.on, "Transcribe on this server", "Off: transcription uses each language's usual route (Gemini unless you've set another).")}
<div class="grid g-2" style="gap:16px;margin-top:12px">
${field("Speech server address", input("url", cfg.url, 'placeholder="http://127.0.0.1:8000" required'), "An OpenAI-compatible server such as speaches. To start one on this machine: <code>docker compose --profile speech-cpu up -d</code> (see deploy/speech-local).")}
${field("Model", models, "The server downloads it on first use. Larger models hear better and need more CPU or a GPU.")}
</div>
<div class="grid g-2" style="gap:16px;margin-top:16px">
${group("Use it for", radios("scope", cfg.scope, [
  ["desk", "Desk-phone calls", "Co-Pilot and calls staff make from the desk phone."],
  ["all", "Every call", "The AI receptionist's calls too. It then hears through this server and switches from Gemini Live to step-by-step turns, which are a little slower."],
]))}
${group("If the speech server is down", radios("fallback", cfg.fallback, [
  ["cloud", "Fall back to the cloud", "The language's usual route transcribes instead, so nothing is missed."],
  ["none", "Don't send audio out", "That part of the call goes untranscribed. Lodges can choose differently in their own Settings."],
]))}
</div>
<p class="field-h" style="margin-top:12px">Whisper doesn't know ${h(notHeard.join(", "))}: those keep their usual route. A language with its own server (<code>STT_URL_RW</code> and so on) keeps that server. This covers transcription only: the AI receptionist still thinks with its language model.</p>`,
)}
<div class="form-foot"><button class="btn btn-quiet" formaction="/admin/settings/speech/test">Test with a sample call</button><button class="btn">Save speech settings</button></div>
</form>`;
}

/** Speech server errors in plain words */
function friendly(err: string) {
  if (/ECONNREFUSED|Unable to connect|ConnectionRefused|fetch failed/i.test(err)) return "Nothing answered at that address. Is the speech server running? (docker compose --profile speech-cpu up -d)";
  if (/timed? ?out|TimeoutError|aborted/i.test(err)) return "The speech server took too long. The model may still be downloading or loading; try again in a minute, or pick a smaller model.";
  if (/HTTP 404/.test(err)) return "The speech server answered, but doesn't have that model yet. Download it with ./speech-local/pull-model.sh, then test again.";
  return err;
}

const speechForm = async (c: any) => {
  const f = await c.req.parseBody();
  return {
    on: f.on === "1",
    url: cleanUrl(String(f.url ?? "")),
    model: String(f.model ?? "").trim().slice(0, 120) || DEFAULT_LOCAL_MODEL,
    scope: (f.scope === "all" ? "all" : "desk") as SttScope,
    fallback: (f.fallback === "none" ? "none" : "cloud") as SttFallback,
  };
};

adminRoutes.post("/admin/settings/speech", async (c) => {
  const v = await speechForm(c);
  if (!v.url) return go(c, "/admin/settings#speech", { err: "Give the speech server's address, starting with http:// or https://." });
  saveLocalStt(v);
  return go(c, "/admin/settings#speech", {
    msg: v.on ? `Calls are now transcribed on ${v.url}${v.scope === "all" ? ", the AI receptionist's too" : " (desk-phone calls)"}.` : "Speech-to-text on this server is off.",
  });
});

/** Transcribe the bundled sample with the address and model in the form (saved or not). */
adminRoutes.post("/admin/settings/speech/test", async (c) => {
  const v = await speechForm(c);
  if (!v.url) return go(c, "/admin/settings#speech", { err: "Give the speech server's address, starting with http:// or https://." });
  const wav = await Bun.file(joinPath(import.meta.dir, "..", "assets", "stt-sample.wav")).arrayBuffer();
  const r = await testLocalStt(v.url, v.model, { mimeType: "audio/wav", data: Buffer.from(wav).toString("base64") });
  const u = new URL("/admin/settings", "http://x");
  u.searchParams.set("stt", JSON.stringify({ ...r, form: v }));
  return c.redirect(u.pathname + u.search + "#speech");
});
