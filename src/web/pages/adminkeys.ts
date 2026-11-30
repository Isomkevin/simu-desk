// Operator view (/admin/keys): every AI key and account balance, which are running low or used up, the server's
// spare Gemini keys, and whether calls switch to the next key automatically or ask first.
import type { Hono } from "hono";
import { config } from "../../config";
import { setSetting } from "../../governance";
import { escapeHtml as h } from "../../lib/util";
import { properties } from "../../repo";
import {
  adminKeyStore,
  autoSwitch,
  describeState,
  keyHealth,
  keySwitches,
  lodgeSwitchSetting,
  PROVIDER_NAME,
  serverGeminiKeys,
  type KeyHealth,
  type KeyProvider,
} from "../../ai/keys";
import { AT_REF, atLowBalance, refreshBalances } from "../../ai/balances";
import { KIND_SPECS, serverBrains, voiceConnections } from "../../voice/brains";
import { registerKeySwitchRoutes } from "../keyswitch";
import { adminLayout, ago, badge, confirmForm, field, input, pageHead, panel } from "../ui";

const go = (c: any, path: string, flash: { msg?: string; err?: string } = {}) => {
  const u = new URL(path, "http://x");
  if (flash.msg) u.searchParams.set("msg", flash.msg);
  if (flash.err) u.searchParams.set("err", flash.err);
  return c.redirect(u.pathname + u.search + u.hash);
};

/** Badge for a key's state. */
export function stateBadge(hl: KeyHealth | null): string {
  if (!hl) return badge("muted", "Not used yet");
  const expired = hl.until && Date.parse(hl.until) <= Date.now();
  if (expired && (hl.state === "exhausted" || hl.state === "busy" || hl.state === "invalid")) return badge("info", "Trying again");
  switch (hl.state) {
    case "ok":
      return badge("ok", "Working");
    case "low":
      return badge("warn", "Running low");
    case "busy":
      return badge("warn", "Busy");
    case "exhausted":
      return badge("bad", "Used up");
    case "invalid":
      return badge("bad", "Refused");
  }
}

function usage(hl: KeyHealth | null, limit = 0): string {
  if (!hl) return "–";
  if (hl.balance !== null && hl.balance_unit) return h(hl.detail);
  const today = hl.used_day === new Date().toISOString().slice(0, 10) ? hl.used_today : 0;
  return `${today.toLocaleString("en-KE")}${limit ? ` of ${limit.toLocaleString("en-KE")}` : ""} today`;
}

function keyRow(o: { ref: string; label: string; provider: KeyProvider; source: string; limit?: number; actions?: string }): string {
  const hl = keyHealth.get(o.ref);
  const state = hl && hl.state !== "ok" ? `<div class="row-s">${h(describeState(hl))}${hl.detail && hl.state !== "low" ? `: ${h(hl.detail.slice(0, 140))}` : ""}</div>` : "";
  return `<tr><td><b>${h(o.label)}</b><div class="row-s">${h(PROVIDER_NAME[o.provider])}, ${h(o.source)}</div></td><td>${stateBadge(hl)}${state}</td><td>${usage(hl, o.limit)}</td><td>${ago(hl?.last_ok_at)}</td>
<td class="row-r"><div class="brain-a">${o.actions ?? ""}${
    hl && hl.state !== "ok"
      ? `<form method="post" action="/admin/keys/reset"><input type="hidden" name="ref" value="${h(o.ref)}"><button class="btn btn-quiet btn-sm" title="Use it again now">Try again now</button></form>`
      : ""
  }</div></td></tr>`;
}

const TABLE_HEAD = `<thead><tr><th>Key</th><th>State</th><th>Use</th><th>Last worked</th><th></th></tr></thead>`;

export function registerAdminKeys(r: Hono) {
  registerKeySwitchRoutes(r, "/admin/keys/switch", (_c, s) => s.scope === "server", (c, msg) => go(c, "/admin/keys", msg ? { msg } : {}));

  r.get("/admin/keys", (c) => {
    const all = keyHealth.all();
    const counts = { out: 0, low: 0 };
    for (const k of all) {
      const live = !k.until || Date.parse(k.until) > Date.now();
      if ((k.state === "exhausted" || k.state === "invalid") && live) counts.out++;
      if (k.state === "low") counts.low++;
    }
    const at = keyHealth.get(AT_REF);
    const auto = autoSwitch("server");

    const summary = `<div class="facts facts-3">
<div class="fact"><div class="fact-n">${counts.out}</div><div class="fact-l">Used up or refused</div></div>
<div class="fact"><div class="fact-n">${counts.low}</div><div class="fact-l">Running low</div></div>
<div class="fact"><div class="fact-n">${at?.balance !== null && at?.balance !== undefined ? `${h(at.balance_unit)} ${Math.round(at.balance).toLocaleString("en-KE")}` : "–"}</div><div class="fact-l">Africa's Talking credit${at?.state === "low" ? ` ${badge("warn", "Low")}` : at?.state === "exhausted" ? ` ${badge("bad", "Empty")}` : ""}</div></div>
</div>`;

    const policy = `<form method="post" action="/admin/keys/settings" class="form">
<fieldset class="choice"><legend class="field-l">When a key runs out</legend>
<label class="choice-c"><input type="radio" name="auto" value="1"${auto ? " checked" : ""}><span><b>Switch automatically</b><span class="muted small">Calls move to the nearest working key straight away (same provider first). The owner (their own keys) or you (server keys) get a pop-up with a Cancel button.</span></span></label>
<label class="choice-c"><input type="radio" name="auto" value="0"${auto ? "" : " checked"}><span><b>Ask first</b><span class="muted small">Nothing switches until the owner or you approve it in the pop-up. Meanwhile calls go to the owner or become messages.</span></span></label>
</fieldset>
${field("Warn when Africa's Talking credit falls below", input("at_low", String(atLowBalance()), 'inputmode="decimal"'), "In the account's currency.")}
<div class="form-foot"><button class="btn">Save</button></div></form>`;

    // Server Gemini keys: env ones, then the ones added here (including switched-off ones).
    const active = serverGeminiKeys();
    const adminRows = adminKeyStore.list().filter((r) => r.provider === "gemini");
    const geminiRows = [
      ...active
        .filter((k) => k.source === "env")
        .map((k) => keyRow({ ref: k.ref, label: k.label, provider: "gemini", source: "server setting", limit: k.dailyLimit })),
      ...adminRows.map((r, i) => {
        const ref = `srv:${r.id}`;
        const acts = `${i > 0 ? `<form method="post" action="/admin/keys/${r.id}/up"><button class="btn btn-quiet btn-sm" aria-label="Use earlier">↑</button></form>` : ""}${
          i < adminRows.length - 1 ? `<form method="post" action="/admin/keys/${r.id}/down"><button class="btn btn-quiet btn-sm" aria-label="Use later">↓</button></form>` : ""
        }<form method="post" action="/admin/keys/${r.id}/${r.enabled ? "disable" : "enable"}"><button class="btn btn-quiet btn-sm">${r.enabled ? "Switch off" : "Switch on"}</button></form>${confirmForm(
          `/admin/keys/${r.id}/delete`,
          "Remove",
          "The key is deleted from this server.",
          { title: `Remove ${r.label}?`, confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" },
        )}`;
        return keyRow({ ref, label: `${r.label}${r.enabled ? "" : " (switched off)"}`, provider: "gemini", source: "added here", limit: r.daily_limit, actions: acts });
      }),
    ].join("");
    const addForm = `<details class="more" style="padding:12px 20px"><summary>Add a Gemini key</summary>
<form method="post" action="/admin/keys/add" class="form">
${field("Name", input("label", "", 'placeholder="Spare key 2" maxlength="60"'))}
${field("Gemini API key", input("key", "", 'type="password" autocomplete="off" required placeholder="AIza…"'), "From aistudio.google.com/apikey. A key from another Google project has its own quota.")}
${field("Requests a day (optional)", input("limit", "", 'inputmode="numeric" placeholder="e.g. 1500"'), "Only used to warn you when it's running low.")}
<div class="form-foot"><button class="btn">Add key</button></div></form></details>`;
    const geminiPanel = panel(
      "Server Gemini keys",
      `<div class="tbl-wrap"><table class="tbl keys-tbl">${TABLE_HEAD}<tbody>${geminiRows || `<tr><td colspan="5" class="muted">No Gemini key yet. Add one below or set GEMINI_API_KEY.</td></tr>`}</tbody></table></div>${addForm}`,
      { flush: true, sub: "Used in this order for summaries, Kinyarwanda and other cascade calls, speech, and the voice of lodges without their own brain." },
    );

    const otherServer = serverBrains()
      .filter((b) => b.kind !== "gemini")
      .map((b) => keyRow({ ref: b.keyRef ?? b.id, label: b.label, provider: b.kind, source: "server setting" }))
      .join("");
    const atRow = config.at.apiKey
      ? keyRow({ ref: AT_REF, label: `Africa's Talking (${config.at.username})`, provider: "africastalking", source: "voice and SMS credit" })
      : `<tr><td colspan="5" class="muted">AT_API_KEY isn't set, so the credit can't be read.</td></tr>`;
    const serverPanel = panel("Other server accounts", `<div class="tbl-wrap"><table class="tbl keys-tbl">${TABLE_HEAD}<tbody>${atRow}${otherServer}</tbody></table></div>`, {
      flush: true,
      action: `<form method="post" action="/admin/keys/refresh"><button class="btn btn-quiet btn-sm">Check balances now</button></form>`,
    });

    const lodgeRows = properties
      .all()
      .map((p) => {
        const conns = voiceConnections.forProperty(p.id).filter((r) => r.enabled);
        const setting = lodgeSwitchSetting(p.id);
        const select = `<form method="post" action="/admin/keys/lodge/${p.id}" class="inline-select"><select name="mode" onchange="this.form.requestSubmit()" aria-label="When ${h(p.name)}'s key runs out">
<option value="follow"${setting === "follow" ? " selected" : ""}>Like the server (${auto ? "switch" : "ask"})</option>
<option value="auto"${setting === "auto" ? " selected" : ""}>Switch automatically</option>
<option value="ask"${setting === "ask" ? " selected" : ""}>Ask first</option></select><noscript><button class="btn btn-sm">Save</button></noscript></form>`;
        const keys = conns.length
          ? conns.map((r) => keyRow({ ref: `conn:${r.id}`, label: r.label || KIND_SPECS[r.kind].name, provider: r.kind, source: "lodge's own key" })).join("")
          : `<tr><td colspan="5" class="muted">Uses the server's keys.</td></tr>`;
        return `<tbody><tr class="grp"><th colspan="4">${h(p.name)}</th><th class="row-r">${select}</th></tr>${keys}</tbody>`;
      })
      .join("");
    const lodgesPanel = panel("Lodges' own keys", `<div class="tbl-wrap"><table class="tbl keys-tbl">${TABLE_HEAD}${lodgeRows}</table></div>`, {
      flush: true,
      sub: "Keys owners added under Connections → Voice brain. Each lodge can follow the server's switching choice or have its own.",
    });

    const recent = keySwitches.recent(20);
    const STATE: Record<string, string> = { auto: "Switched", pending: "Waiting for approval", approved: "Approved", cancelled: "Cancelled", ended: "Back on the main key" };
    const log = recent.length
      ? `<ul class="usage-list plain">${recent
          .map((s) => `<li><span>${h(s.lodge ?? "Server")}: ${h(s.from_label)} → ${h(s.to_label)} <span class="muted small">${h(s.reason)}</span></span><span>${badge(s.state === "pending" ? "warn" : s.state === "cancelled" ? "muted" : "info", STATE[s.state] ?? s.state)} <span class="muted small">${ago(s.created_at)}</span></span></li>`)
          .join("")}</ul>`
      : `<p class="muted">No key has run out yet.</p>`;

    const body = `${pageHead("Keys and balances", "Which keys calls use, which are running low or used up, and what happens when one runs out.")}
${summary}
<div class="grid g-2" style="margin:var(--s4) 0">${panel("Switching", policy)}${panel("Recent switches", log)}</div>
<div class="stack">${geminiPanel}${serverPanel}${lodgesPanel}</div>`;
    return c.html(adminLayout({ title: "Keys and balances", active: "keys", body }));
  });

  r.post("/admin/keys/settings", async (c) => {
    const f = await c.req.parseBody();
    setSetting("auto_switch_keys", String(f.auto) === "0" ? "0" : "1");
    const low = Number(String(f.at_low ?? "").replace(/,/g, ""));
    if (Number.isFinite(low) && low > 0) setSetting("at_low_balance", String(low));
    return go(c, "/admin/keys", { msg: String(f.auto) === "0" ? "Calls now wait for approval before switching keys." : "Calls now switch keys automatically." });
  });

  r.post("/admin/keys/lodge/:id", async (c) => {
    const p = properties.byId(Number(c.req.param("id")));
    if (!p) return go(c, "/admin/keys");
    const mode = String((await c.req.parseBody()).mode);
    setSetting(`auto_switch_keys:${p.id}`, mode === "auto" ? "1" : mode === "ask" ? "0" : null);
    return go(c, "/admin/keys", { msg: `${p.name}: ${mode === "auto" ? "switches automatically" : mode === "ask" ? "asks first" : "follows the server"}.` });
  });

  r.post("/admin/keys/add", async (c) => {
    const f = await c.req.parseBody();
    const key = String(f.key ?? "").trim();
    if (key.length < 20) return go(c, "/admin/keys", { err: "That doesn't look like a Gemini API key." });
    if (serverGeminiKeys().some((k) => k.key === key)) return go(c, "/admin/keys", { err: "That key is already in the list." });
    const label = String(f.label ?? "").trim() || `Gemini key ${serverGeminiKeys().length + 1}`;
    await adminKeyStore.add("gemini", label, key, Math.max(0, Number(f.limit) || 0));
    return go(c, "/admin/keys", { msg: `${label} added. It's used when the keys above it run out.` });
  });

  r.post("/admin/keys/:id/:action", async (c) => {
    const id = Number(c.req.param("id"));
    const action = c.req.param("action");
    if (action === "up" || action === "down") await adminKeyStore.move(id, action === "up" ? -1 : 1);
    else if (action === "enable" || action === "disable") await adminKeyStore.setEnabled(id, action === "enable");
    else if (action === "delete") await adminKeyStore.remove(id);
    return go(c, "/admin/keys");
  });

  r.post("/admin/keys/reset", async (c) => {
    const ref = String((await c.req.parseBody()).ref ?? "");
    keyHealth.reset(ref);
    return go(c, "/admin/keys", { msg: "It will be tried again on the next call." });
  });

  r.post("/admin/keys/refresh", async (c) => {
    await refreshBalances();
    return go(c, "/admin/keys", { msg: "Balances checked." });
  });
}
