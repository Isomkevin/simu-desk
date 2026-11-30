// Connections → "WhatsApp and mobile money": the lodge's own WhatsApp number (guests call the receptionist from
// WhatsApp) and its own MTN MoMo / Airtel Money merchant accounts (automatic deposits).
import type { Hono } from "hono";
import type { Property } from "../../db";
import { connections, SPECS, type ConnectionKind } from "../../connections";
import { connectWhatsapp, disconnectWhatsapp, sipTarget } from "../../channels/whatsapp";
import { forgetTokens, MONEY_NAME, momoConfig, testMoney, type MoneyKind } from "../../payments/mobilemoney";
import { whatsappSipStatus } from "../../voice/whatsapp/state";
import { lodgeMarket } from "../../lang/settings";
import { webhookUrl } from "../../config";
import { escapeHtml as h, log } from "../../lib/util";
import { current, go } from "../ctx";
import { shownUrl } from "../../lib/origin";
import { ago, badge, confirmForm, copyField, field, href, icon, input, panel, sheet } from "../ui";

const KINDS: ConnectionKind[] = ["whatsapp", "mtn_momo", "airtel_money"];
const isKind = (k: string): k is ConnectionKind => (KINDS as string[]).includes(k);

/** Which cards this lodge sees: WhatsApp everywhere, mobile money where its country has a collection API we support. */
export function kindsFor(p: Property): ConnectionKind[] {
  return ["whatsapp", ...lodgeMarket(p).connectable];
}

function statusBadge(kind: ConnectionKind, p: Property): string {
  const c = connections.get(p.id, kind);
  if (!c) return badge("muted", "Not connected");
  if (c.status === "ok") return badge("ok", kind === "whatsapp" ? "Taking calls" : c.settings.environment === "production" ? "Live" : "Test account");
  if (c.status === "error") return badge("bad", "Needs attention");
  return badge("warn", kind === "whatsapp" ? "Saved, not connected" : "Saved, not tested");
}

const prefixes: Record<MoneyKind, Record<string, string>> = {
  mtn_momo: { RW: "078 and 079", UG: "076, 077, 078 and 039" },
  airtel_money: { RW: "072 and 073", UG: "070, 074 and 075", TZ: "068, 069 and 078" },
};

export async function lodgeConnectionsPanel(p: Property, c: any): Promise<string> {
  const act = (kind: string, what: string) => href(`/dashboard/integrations/conn/${kind}/${what}`, p);
  const rows: string[] = [];
  const market = lodgeMarket(p);

  for (const kind of kindsFor(p)) {
    const conn = connections.get(p.id, kind);
    const hints = conn ? await connections.hints(p.id, kind) : {};
    const err = conn?.lastError ? `<p class="small" style="color:var(--clay)">${h(conn.lastError)}</p>` : "";
    const checked = conn?.checkedAt ? ` Checked ${ago(conn.checkedAt)}.` : "";
    let logo = "";
    let name = "";
    let what = "";
    let detail = "";
    let actions = "";
    let how = "";

    if (kind === "whatsapp") {
      const sip = whatsappSipStatus();
      const target = sipTarget();
      logo = "WA";
      name = "WhatsApp calls";
      what = "Guests tap the call button in your WhatsApp chat and the receptionist answers. Their booking texts come back on WhatsApp.";
      detail = conn
        ? `<p class="muted small">${h(conn.settings.verifiedName ? `${conn.settings.verifiedName}, ` : "")}${h(conn.settings.number ?? "")}${hints.accessToken ? `. Token ${h(hints.accessToken)}` : ""}.${checked}</p>`
        : "";
      const serverNote = sip.listening
        ? `<p class="muted small">${icon("check", 14, "inl")}This server is ready for Meta's calls at <b>${h(target.hostname)}:${target.port}</b> (TLS${sip.certExpires ? `, certificate valid until ${h(sip.certExpires.slice(0, 10))}` : ""}).</p>`
        : `<p class="small" style="color:var(--clay)">${icon("alert", 14, "inl")}${h(sip.lastError || "The WhatsApp call listener is not running.")}</p>`;
      detail += serverNote;
      actions = conn
        ? `<form method="post" action="${act(kind, "test")}"><button class="btn btn-sm${conn.status === "ok" ? " btn-quiet" : ""}">${icon("refresh", 14)}${conn.status === "ok" ? "Reconnect" : "Connect"}</button></form>
<button class="btn btn-quiet btn-sm" type="button" data-open="conn-${kind}">Edit</button>
${confirmForm(act(kind, "delete"), "Remove", "WhatsApp calling is switched off for this number and its token is deleted from this server. Guests can still message you on WhatsApp.", { title: "Remove WhatsApp calls?", confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" })}`
        : `<button class="btn btn-sm" type="button" data-open="conn-${kind}">${icon("plus", 14)}Set up</button>`;
      how = `<ol>
<li>Your WhatsApp number must be on Meta's <b>Cloud API</b> (WhatsApp Manager), not the WhatsApp Business app, and your business must be <b>verified</b> in Meta Business Suite.</li>
<li>In your Meta app, make a <b>System User</b> with full control of the WhatsApp account and generate a permanent token with <code>whatsapp_business_messaging</code> and <code>whatsapp_business_management</code>.</li>
<li>Copy the <b>Phone number ID</b> from WhatsApp Manager → Phone numbers (or the app's API Setup page).</li>
<li>Press Set up, paste them, and Simu Desk switches calling on and points it at this server. Meta generates a SIP password; Simu Desk reads it and keeps it encrypted.</li>
</ol><p>Calls are free to receive. WhatsApp shows your call button to guests who chat with you; you can also send them a call link.</p>`;
    } else {
      const k = kind as MoneyKind;
      logo = k === "mtn_momo" ? "MTN" : "AM";
      name = MONEY_NAME[k];
      const pre = prefixes[k][market.code];
      what = `Guests${pre ? ` with ${pre} numbers` : ` on ${MONEY_NAME[k]}`} get a payment request for the deposit while still on the call, and approve it with their PIN. Money goes straight to your merchant account.`;
      const env = conn?.settings.environment ?? (k === "mtn_momo" ? "sandbox" : "uat");
      const live = env === "production";
      const conf = conn ? (k === "mtn_momo" ? momoConfig({ ...conn, secrets: {} }, p.country) : null) : null;
      detail = conn
        ? `<p class="muted small">${live ? "Live account" : "Test account"}${conf ? `, ${h(conf.target || "no country code")}, ${h(conf.currency)}` : `, ${h(conn.settings.country || market.code)} ${h(conn.settings.currency || market.currency)}`}${
            hints[k === "mtn_momo" ? "apiKey" : "clientSecret"] ? `. Key ${h(hints[k === "mtn_momo" ? "apiKey" : "clientSecret"]!)}` : ""
          }.${checked}${!live ? " Test accounts take play money only." : ""}</p>`
        : "";
      if (k === "airtel_money" && conn)
        detail += `<p class="field-l" style="margin-top:8px">Callback link for your Airtel app</p>${copyField(shownUrl(webhookUrl("/payments/airtel/callback"), c), "Copy link")}`;
      const sandboxUser =
        k === "mtn_momo" && conn && env === "sandbox" && !conn.settings.apiUser
          ? `<form method="post" action="${act(kind, "sandbox-user")}"><button class="btn btn-sm">Make a sandbox user</button></form>`
          : "";
      actions = conn
        ? `${sandboxUser}<form method="post" action="${act(kind, "test")}"><button class="btn btn-quiet btn-sm">${icon("refresh", 14)}Test</button></form>
<button class="btn btn-quiet btn-sm" type="button" data-open="conn-${kind}">Edit</button>
${confirmForm(act(kind, "delete"), "Remove", `Deposits from ${MONEY_NAME[k]} numbers go back to being texted to the guest and collected by you. The keys are deleted from this server.`, { title: `Remove ${MONEY_NAME[k]}?`, confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" })}`
        : `<button class="btn btn-sm" type="button" data-open="conn-${kind}">${icon("plus", 14)}Set up</button>`;
      how =
        k === "mtn_momo"
          ? `<ol>
<li>To try it, sign up at MTN's MoMo developer portal${market.code === "RW" ? " for Rwanda (momodeveloper.mtn.co.rw)" : ""}, subscribe to <b>Collection</b> and copy its primary key. Save it here with Account set to Sandbox, then press <b>Make a sandbox user</b>.</li>
<li>To take real money, apply to MTN MoMo for a merchant <b>Collection</b> account. MTN gives you an API user, API key, subscription key and the country code (for example <code>mtnrwanda</code>).</li>
<li>Simu Desk checks every payment with MTN itself before marking a deposit paid, so nothing else needs pasting.</li></ol>`
          : `<ol>
<li>Create an app at developers.airtel.africa with the <b>Collection</b> product for your country, and copy its client ID and secret. The test (UAT) keys work straight away.</li>
<li>For real money, Airtel reviews your app and gives you live keys. Paste the callback link shown here into your app's settings.</li>
<li>Simu Desk checks every payment with Airtel itself before marking a deposit paid.</li></ol>`;
    }
    rows.push(
      `<div class="int"><span class="int-logo">${logo}</span><div><div class="row-t">${name} ${statusBadge(kind, p)}</div><p class="muted small">${what}</p>${detail}${err}</div>
<div class="brain-a">${actions}</div>
<details class="more"><summary>${icon("info", 15)}How to get the details</summary><div class="prose small how">${how}</div></details></div>`,
    );
  }

  const note =
    market.autoDeposit === "mpesa"
      ? `<p class="muted small brain-note">${icon("info", 14, "inl")}Kenyan guests pay deposits by M-Pesa (under Services below).</p>`
      : market.connectable.length
        ? ""
        : `<p class="muted small brain-note">${icon("info", 14, "inl")}Automatic deposits aren't available for ${h(market.name)} yet: guests are texted how to pay by ${h(market.mobileMoney)}.</p>`;
  return panel("WhatsApp and mobile money", `<div>${rows.join("")}</div>${note}`, {
    flush: true,
    id: "lodge-connections",
    sub: "Your own WhatsApp number and payment accounts. Keys are stored encrypted on this server.",
  });
}

export async function lodgeConnectionsSheets(p: Property): Promise<string> {
  const out: string[] = [];
  for (const kind of kindsFor(p)) {
    const conn = connections.get(p.id, kind);
    const hints = conn ? await connections.hints(p.id, kind) : {};
    const market = lodgeMarket(p);
    const fields = SPECS[kind].fields
      .map((f) => {
        const value = f.secret ? "" : (conn?.settings[f.key] ?? (f.key === "country" ? market.code : f.key === "currency" ? market.currency : ""));
        const req = f.required && !(f.secret && hints[f.key]) ? " required" : "";
        const ph = f.secret && hints[f.key] ? `Saved (${hints[f.key]}). Leave empty to keep it.` : (f.placeholder ?? "");
        const control = f.options
          ? `<select name="${f.key}">${f.options.map(([v, l]) => `<option value="${h(v)}"${(conn?.settings[f.key] ?? f.options![0]![0]) === v ? " selected" : ""}>${h(l)}</option>`).join("")}</select>`
          : input(f.key, value, `${f.secret ? 'type="password" autocomplete="off"' : 'autocomplete="off"'} placeholder="${h(ph)}"${req}`);
        return field(h(f.label), control, f.help ? h(f.help) : "");
      })
      .join("\n");
    const cta = kind === "whatsapp" ? "Save and connect" : "Save and test";
    out.push(
      sheet(
        `conn-${kind}`,
        `${conn ? "Edit" : "Set up"} ${h(SPECS[kind].name)}`,
        `<form method="post" action="${href(`/dashboard/integrations/conn/${kind}/save`, p)}" class="form">${fields}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">${cta}</button></div></form>`,
      ),
    );
  }
  return out.join("");
}

async function check(kind: ConnectionKind, p: Property): Promise<{ ok: boolean; message: string }> {
  if (kind === "whatsapp") return connectWhatsapp(p.id);
  const r = await testMoney(kind, p);
  connections.setStatus(p.id, kind, r.ok ? "ok" : "error", r.ok ? "" : r.message);
  return r;
}

/** MTN's sandbox lets anyone with a subscription key make an API user and key for themselves. */
async function makeMomoSandboxUser(p: Property): Promise<{ ok: boolean; message: string }> {
  const conn = await connections.withSecrets(p.id, "mtn_momo");
  if (!conn?.secrets.subscriptionKey) return { ok: false, message: "Save the Collection subscription key first." };
  const cfg = momoConfig(conn, p.country);
  const user = crypto.randomUUID();
  let host = "localhost";
  try {
    host = new URL(webhookUrl("/")).hostname;
  } catch {}
  try {
    const mk = await fetch(`${cfg.base}/v1_0/apiuser`, {
      method: "POST",
      headers: { "X-Reference-Id": user, "Ocp-Apim-Subscription-Key": cfg.subKey, "Content-Type": "application/json" },
      body: JSON.stringify({ providerCallbackHost: host }),
      signal: AbortSignal.timeout(15_000),
    });
    if (mk.status !== 201) return { ok: false, message: `MTN refused to make a sandbox user (HTTP ${mk.status}). Check the subscription key.` };
    const kr = await fetch(`${cfg.base}/v1_0/apiuser/${user}/apikey`, {
      method: "POST",
      headers: { "Ocp-Apim-Subscription-Key": cfg.subKey },
      signal: AbortSignal.timeout(15_000),
    });
    const j: any = await kr.json().catch(() => ({}));
    if (!kr.ok || !j.apiKey) return { ok: false, message: `MTN made the user but not its key (HTTP ${kr.status}).` };
    connections.setSetting(p.id, "mtn_momo", "apiUser", user);
    await connections.setSecret(p.id, "mtn_momo", "apiKey", String(j.apiKey));
    return { ok: true, message: "Sandbox user made." };
  } catch (e) {
    return { ok: false, message: `Could not reach MTN: ${(e as Error).message}` };
  }
}

export function registerLodgeConnections(r: Hono) {
  const back = (c: any, p: Property | null, flash: { msg?: string; err?: string } = {}) => go(c, p, "/dashboard/integrations#lodge-connections", flash);

  r.post("/dashboard/integrations/conn/:kind/save", async (c) => {
    const p = current(c);
    const kind = c.req.param("kind");
    if (!p || !isKind(kind) || !kindsFor(p).includes(kind)) return back(c, p, { err: "Unknown connection." });
    const f = await c.req.parseBody();
    const hints = await connections.hints(p.id, kind);
    const settings: Record<string, string> = {};
    const secrets: Record<string, string> = {};
    // In MTN's sandbox the API user and key can be made for the lodge from the subscription key alone.
    const momoSandbox = kind === "mtn_momo" && String(f.environment ?? "sandbox") === "sandbox";
    for (const spec of SPECS[kind].fields) {
      const v = String(f[spec.key] ?? "").trim();
      if (spec.secret) {
        if (v) secrets[spec.key] = v;
        else if (spec.required && !hints[spec.key] && !(momoSandbox && spec.key === "apiKey")) return back(c, p, { err: `${spec.label} is needed.` });
      } else {
        if (spec.required && !v && !(momoSandbox && spec.key === "apiUser")) return back(c, p, { err: `${spec.label} is needed.` });
        settings[spec.key] = v;
      }
    }
    if (kind === "whatsapp") {
      const n = settings.number?.replace(/[^\d+]/g, "") ?? "";
      if (!/^\+?\d{8,15}$/.test(n)) return back(c, p, { err: "Enter the WhatsApp number with its country code, like +250788123456." });
      settings.number = n.startsWith("+") ? n : `+${n}`;
      if (!/^\d{6,25}$/.test(settings.phoneNumberId ?? "")) return back(c, p, { err: "The phone number ID is a long number from WhatsApp Manager, not the phone number." });
    }
    await connections.save(p.id, kind, settings, secrets);
    forgetTokens(p.id);
    // A sandbox MoMo account with only a subscription key: offer to make the user rather than failing a test.
    if (kind === "mtn_momo" && (settings.environment ?? "sandbox") === "sandbox" && !settings.apiUser) {
      const made = await makeMomoSandboxUser(p);
      if (!made.ok) return back(c, p, { err: made.message });
    }
    const res = await check(kind, p);
    log.info(`Connections: ${SPECS[kind].name} saved for ${p.name}: ${res.message}`);
    return back(c, p, res.ok ? { msg: res.message } : { err: res.message });
  });

  r.post("/dashboard/integrations/conn/:kind/test", async (c) => {
    const p = current(c);
    const kind = c.req.param("kind");
    if (!p || !isKind(kind) || !connections.get(p.id, kind)) return back(c, p);
    const res = await check(kind, p);
    return back(c, p, res.ok ? { msg: res.message } : { err: res.message });
  });

  r.post("/dashboard/integrations/conn/mtn_momo/sandbox-user", async (c) => {
    const p = current(c);
    if (!p) return back(c, p);
    const made = await makeMomoSandboxUser(p);
    if (!made.ok) return back(c, p, { err: made.message });
    const res = await check("mtn_momo", p);
    return back(c, p, res.ok ? { msg: `${made.message} ${res.message}` } : { err: res.message });
  });

  r.post("/dashboard/integrations/conn/:kind/delete", async (c) => {
    const p = current(c);
    const kind = c.req.param("kind");
    if (!p || !isKind(kind)) return back(c, p);
    if (kind === "whatsapp") await disconnectWhatsapp(p.id);
    connections.remove(p.id, kind);
    forgetTokens(p.id);
    return back(c, p, { msg: `${SPECS[kind].name} removed.` });
  });
}
