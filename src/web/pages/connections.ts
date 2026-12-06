// Connections → "WhatsApp and payments": the lodge's own WhatsApp number (guests call and message the receptionist
// on WhatsApp) and its own payment accounts for automatic deposits: M-Pesa (Kenya), MTN MoMo / Airtel Money, or a
// payment gateway (Paypack, IremboPay). Deposits always go straight to the lodge's own account.
import type { Hono } from "hono";
import type { Property } from "../../db";
import { connections, SPECS, type ConnectionKind } from "../../connections";
import {
  connectWhatsapp,
  disconnectWhatsapp,
  ensureWebhookIds,
  sipTarget,
  whatsappButtonsReady,
  whatsappCallLink,
  whatsappWebhookUrl,
} from "../../channels/whatsapp";
import { qrSvg } from "../../lib/qr";
import { forgetTokens, MONEY_NAME, momoConfig, testMoney, type MoneyKind } from "../../payments/mobilemoney";
import { GATEWAY_NAME, testGateway, type GatewayKind } from "../../payments/gateways";
import { testDaraja } from "../../payments/mpesa";
import { serverMpesaFor } from "../../payments/payee";
import { whatsappSipStatus } from "../../voice/whatsapp/state";
import { setWhatsappChat, whatsappChatOn } from "../../channels/whatsapp-chat";
import { lodgeMarket } from "../../lang/settings";
import { webhookUrl } from "../../config";
import { escapeHtml as h, log } from "../../lib/util";
import { current, go } from "../ctx";
import { shownUrl } from "../../lib/origin";
import { ago, badge, confirmForm, copyField, field, href, icon, input, panel, sheet } from "../ui";

const KINDS: ConnectionKind[] = ["whatsapp", "mpesa", "mtn_momo", "airtel_money", "irembopay", "paypack"];
const isKind = (k: string): k is ConnectionKind => (KINDS as string[]).includes(k);
const isGatewayKind = (k: ConnectionKind): k is GatewayKind => k === "irembopay" || k === "paypack";

/**
 * Which cards this lodge sees: WhatsApp everywhere; M-Pesa in Kenya; MTN MoMo / Airtel Money where the country has a
 * collection API we support; payment gateways where there are any (Rwanda).
 */
export function kindsFor(p: Property): ConnectionKind[] {
  const m = lodgeMarket(p);
  return ["whatsapp", ...(m.autoDeposit === "mpesa" ? (["mpesa"] as const) : []), ...m.connectable, ...m.gateways];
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
    /** Full-width block under the row (WhatsApp's link, QR code and payment-button setup). */
    let extra = "";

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
      const link = whatsappCallLink(p.id);
      if (link) {
        extra += `<div class="wa-link">
<div class="wa-qr">${qrSvg(link, { title: `Call ${p.name} on WhatsApp` })}</div>
<div><p class="field-l">Call link</p>${copyField(link, "Copy link")}
<p class="muted small">Guests who scan this or tap the link start a WhatsApp call to you. It's added to booking confirmations sent by SMS, and you can put it on your website, menus and reception desk.</p>
<p class="wa-actions"><a class="btn btn-quiet btn-sm" href="${href("/dashboard/integrations/conn/whatsapp/poster", p)}" target="_blank" rel="noopener">${icon("external", 14)}Print a poster</a>
<a class="btn btn-quiet btn-sm" href="${href("/dashboard/integrations/conn/whatsapp/qr.svg", p)}" download="whatsapp-call-qr.svg">Download QR code</a></p>
<details class="more"><summary>${icon("info", 15)}Button for your website</summary><div class="small">${copyField(websiteButton(link), "Copy code")}</div></details></div></div>`;
        const hookUrl = whatsappWebhookUrl(p.id);
        const buttonsOn = whatsappButtonsReady(p.id);
        const appSecretSet = conn?.settings.appSecretSet === "1";
        extra += `<div class="wa-hook"><p class="row-t" style="margin:12px 0 4px">Payment buttons ${buttonsOn ? badge("ok", "On") : badge("muted", "Off")}</p>
<p class="muted small">${
          buttonsOn
            ? "After a WhatsApp call, the guest's confirmation comes with buttons to resend the deposit request or pay from another MTN MoMo or Airtel Money number."
            : `Lets guests resend the deposit request or pay from another number with buttons in WhatsApp. ${[
                !appSecretSet ? "Add your Meta app secret (Edit)." : "",
                conn?.settings.webhookVerifiedAt ? "" : "Paste this address and token in your Meta app under WhatsApp → Configuration → Webhook, and subscribe to <b>messages</b>.",
              ]
                .filter(Boolean)
                .join(" ")}`
        }</p>${
          hookUrl && !buttonsOn
            ? `<p class="field-l">Callback URL</p>${copyField(hookUrl, "Copy")}<p class="field-l" style="margin-top:6px">Verify token</p>${copyField((await connections.withSecrets(p.id, "whatsapp"))?.secrets.verifyToken ?? "", "Copy")}`
            : ""
        }</div>`;
        const chatOn = whatsappChatOn(p.id);
        const hooked = !!conn?.settings.webhookVerifiedAt;
        extra += `<div class="wa-hook"><p class="row-t" style="margin:12px 0 4px">Replies to messages ${chatOn && hooked ? badge("ok", "On") : chatOn ? badge("warn", "Waiting for the webhook") : badge("muted", "Off")}</p>
<p class="muted small">${
          chatOn
            ? "Guests who write to your WhatsApp number get an answer from the receptionist in the language they write in, any language: questions, availability, bookings and deposits. Each conversation is under Calls, with an English translation of every message."
            : "Messages to your WhatsApp number are logged under Calls and you're told about them, but nobody answers them automatically."
        }${chatOn && !hooked ? " It starts once the webhook above is set up." : ""}</p>
<form method="post" action="${act("whatsapp", "chat")}"><input type="hidden" name="on" value="${chatOn ? "0" : "1"}"><button class="btn btn-quiet btn-sm">${chatOn ? "Stop answering messages" : "Answer messages"}</button></form></div>`;
      } else if (conn) {
        detail += `<p class="muted small">Until WhatsApp is connected, nothing changes: guests call your phone line and get texts by SMS.</p>`;
      }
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
<li>Optional: add the app secret (App settings → Basic) and paste the webhook address shown here into the app, so guests get payment buttons.</li>
</ol><p>Meta only turns calling on for numbers allowed to message at least 2,000 people a day. Calls are free to receive.</p>`;
    } else if (kind === "mpesa") {
      logo = "M";
      name = "M-Pesa";
      const server = serverMpesaFor(p);
      what = "Kenyan guests get an M-Pesa prompt for the deposit while still on the call, and approve it with their PIN. Money goes straight to your own till or paybill.";
      detail = conn
        ? `<p class="muted small">${conn.settings.environment === "production" ? "Live" : "Sandbox"}, ${
            conn.settings.type === "paybill" ? `paybill ${h(conn.settings.shortcode ?? "")}` : `till ${h(conn.settings.till || conn.settings.shortcode || "")}`
          }${hints.consumerKey ? `. Key ${h(hints.consumerKey)}` : ""}.${checked}</p>`
        : `<p class="muted small">${
            server === "live"
              ? "Deposits use this server's M-Pesa account, which belongs to your business. Connect your own till or paybill here to use that instead."
              : server === "demo"
                ? "This server is in demo mode: M-Pesa deposits are simulated and no money moves. Connect your own till or paybill to take real deposits."
                : "Not connected: guests are texted how to pay and you collect the deposit yourself. Connect your own till or paybill for automatic prompts."
          }</p>`;
      actions = conn
        ? `<form method="post" action="${act(kind, "test")}"><button class="btn btn-quiet btn-sm">${icon("refresh", 14)}Test</button></form>
<button class="btn btn-quiet btn-sm" type="button" data-open="conn-${kind}">Edit</button>
${confirmForm(act(kind, "delete"), "Remove", "Deposits go back to being texted to the guest and collected by you. The keys are deleted from this server.", { title: "Remove M-Pesa?", confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" })}`
        : `<button class="btn btn-sm" type="button" data-open="conn-${kind}">${icon("plus", 14)}Set up</button>`;
      how = `<ol>
<li>You need a Safaricom till (Buy Goods) or paybill in your business's name, with <b>Lipa na M-Pesa Online</b> (STK push) switched on. Your bank or Safaricom business team can switch it on.</li>
<li>Make an app on developer.safaricom.co.ke and copy its consumer key and secret. Safaricom emails the passkey when your short code goes live.</li>
<li>For a till, the business short code is the <b>store number</b> (head office) and the till number is where guests pay. For a paybill, both are the paybill number.</li>
<li>Simu Desk never holds your money: Safaricom pays your till or paybill directly.</li></ol>`;
    } else if (isGatewayKind(kind)) {
      const g = kind;
      logo = g === "irembopay" ? "IP" : "PP";
      name = GATEWAY_NAME[g];
      what =
        g === "irembopay"
          ? "One account for every way to pay. Guests with MTN MoMo or Airtel Money numbers get a payment request on their phone; anyone else, like a foreign guest, gets a payment link to pay by card, mobile money or bank. Money goes to your IremboPay account."
          : "One account for both networks: guests with MTN MoMo or Airtel Money numbers get a payment request on their phone. Money goes to your Paypack account.";
      const live = g === "irembopay" ? conn?.settings.environment === "production" : conn?.settings.mode !== "development";
      detail = conn
        ? `<p class="muted small">${live ? "Live account" : "Test account"}${g === "irembopay" && conn.settings.accountIdentifier ? `, payment account ${h(conn.settings.accountIdentifier)}` : ""}${
            hints[g === "irembopay" ? "secretKey" : "clientSecret"] ? `. Key ${h(hints[g === "irembopay" ? "secretKey" : "clientSecret"]!)}` : ""
          }.${checked}</p>
<p class="field-l" style="margin-top:8px">${g === "irembopay" ? "Callback URL for IremboPay" : "Webhook address for Paypack"}</p>${copyField(shownUrl(webhookUrl(`/payments/${g}/callback`), c), "Copy link")}`
        : "";
      if (connections.ready(p.id, "mtn_momo") || connections.ready(p.id, "airtel_money"))
        detail += `<p class="muted small">Your own ${["mtn_momo", "airtel_money"].filter((k) => connections.ready(p.id, k as MoneyKind)).map((k) => MONEY_NAME[k as MoneyKind]).join(" and ")} account is used first for its own network.</p>`;
      actions = conn
        ? `<form method="post" action="${act(kind, "test")}"><button class="btn btn-quiet btn-sm">${icon("refresh", 14)}Test</button></form>
<button class="btn btn-quiet btn-sm" type="button" data-open="conn-${kind}">Edit</button>
${confirmForm(act(kind, "delete"), "Remove", `Deposits stop going through ${GATEWAY_NAME[g]}. The keys are deleted from this server.`, { title: `Remove ${GATEWAY_NAME[g]}?`, confirmLabel: "Remove", cls: "btn btn-quiet btn-sm" })}`
        : `<button class="btn btn-sm" type="button" data-open="conn-${kind}">${icon("plus", 14)}Set up</button>`;
      how =
        g === "irembopay"
          ? `<ol>
<li>Open a merchant account at irembo.com/irembopay. IremboPay checks your business documents and gives you a sandbox account straight away.</li>
<li>In the IremboPay portal, note your <b>payment account identifier</b>, create a product called "Booking deposit" and copy its <b>product code</b>, and copy your <b>secret key</b>.</li>
<li>Paste the callback URL shown here into the portal so paid deposits show up at once.</li>
<li>Simu Desk never holds your money: IremboPay pays your own account.</li></ol>`
          : `<ol>
<li>Sign up at paypack.rw as a business and create an <b>application</b> in the dashboard. Copy its ID and secret.</li>
<li>Add a <b>webhook</b> with the address shown here, in the same mode you chose (live or development), and copy its secret.</li>
<li>Simu Desk never holds your money: Paypack pays your own account, which you withdraw from.</li></ol>`;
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
<div class="brain-a">${actions}</div>${extra ? `<div class="int-extra">${extra}</div>` : ""}
<details class="more"><summary>${icon("info", 15)}How to get the details</summary><div class="prose small how">${how}</div></details></div>`,
    );
  }

  const note =
    market.autoDeposit === "mpesa"
      ? ""
      : market.connectable.length || market.gateways.length
        ? ""
        : `<p class="muted small brain-note">${icon("info", 14, "inl")}Automatic deposits aren't available for ${h(market.name)} yet: guests are texted how to pay by ${h(market.mobileMoney)}.</p>`;
  const payee = `<p class="muted small brain-note">${icon("info", 14, "inl")}Deposits always go straight to your own account. Simu Desk never holds your guests' money.</p>`;
  return panel("WhatsApp and payments", `<div>${rows.join("")}</div>${note}${payee}`, {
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
  let r: { ok: boolean; message: string };
  if (kind === "mpesa") {
    const conn = await connections.withSecrets(p.id, "mpesa");
    r = conn ? await testDaraja(conn) : { ok: false, message: "Not saved yet." };
  } else if (isGatewayKind(kind)) r = await testGateway(kind, p);
  else r = await testMoney(kind, p);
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

/** A self-contained link styled as a button, for the lodge's own website. */
function websiteButton(link: string): string {
  return `<a href="${link}" style="display:inline-flex;align-items:center;gap:8px;padding:10px 16px;border-radius:999px;background:#25D366;color:#073b1d;font:600 15px/1.2 system-ui,sans-serif;text-decoration:none">Call us free on WhatsApp</a>`;
}

function posterPage(p: Property, link: string): string {
  const number = connections.get(p.id, "whatsapp")?.settings.number ?? "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${h(p.name)}: call us on WhatsApp</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
@page{size:A5;margin:12mm}
*{box-sizing:border-box}
body{margin:0;font-family:"Segoe UI",system-ui,sans-serif;color:#0c2a1a;background:#fff;display:grid;place-items:center;min-height:100vh}
.card{width:min(128mm,92vw);text-align:center;padding:10mm 8mm;border:2px solid #0c2a1a;border-radius:6mm}
h1{font-size:30pt;line-height:1.05;margin:0 0 3mm;letter-spacing:-.01em}
.sub{font-size:14pt;margin:0 0 7mm}
.qr{width:72mm;margin:0 auto 6mm}
.qr svg{width:100%;height:auto;display:block}
.num{font-size:18pt;font-weight:700;letter-spacing:.02em;margin:0}
.lodge{font-size:12pt;margin:6mm 0 0;opacity:.75}
.hint{font-size:10pt;margin:2mm 0 0;opacity:.65}
@media print{.noprint{display:none}}
.noprint{position:fixed;top:12px;right:12px;font:600 14px system-ui;padding:8px 14px;border-radius:999px;border:1px solid #0c2a1a;background:#fff;cursor:pointer}
</style></head><body>
<button class="noprint" onclick="print()">Print</button>
<main class="card">
<h1>Call us free on WhatsApp</h1>
<p class="sub">Scan with your phone camera to book a room or ask anything, any time.</p>
<div class="qr">${qrSvg(link, { title: `Call ${p.name} on WhatsApp`, fg: "#0c2a1a" })}</div>
<p class="num">${h(number.replace(/^\+(\d{3})(\d{3})(\d{3})(\d+)$/, "+$1 $2 $3 $4"))}</p>
<p class="lodge">${h(p.name)}</p>
<p class="hint">Opens WhatsApp on your phone. Calls over Wi-Fi or data are free.</p>
</main></body></html>`;
}

export function registerLodgeConnections(r: Hono) {
  r.get("/dashboard/integrations/conn/whatsapp/qr.svg", (c) => {
    const p = current(c);
    const link = p && whatsappCallLink(p.id);
    if (!link) return c.text("WhatsApp calling isn't connected.", 404);
    return c.body(qrSvg(link, { title: `Call ${p!.name} on WhatsApp` }), 200, {
      "content-type": "image/svg+xml",
      "content-disposition": 'attachment; filename="whatsapp-call-qr.svg"',
    });
  });

  r.get("/dashboard/integrations/conn/whatsapp/poster", (c) => {
    const p = current(c);
    const link = p && whatsappCallLink(p.id);
    if (!link) return go(c, p, "/dashboard/integrations#lodge-connections", { err: "Connect WhatsApp first." });
    return c.html(posterPage(p!, link));
  });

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
    if (kind === "whatsapp") {
      await ensureWebhookIds(p.id);
      if (secrets.appSecret || hints.appSecret) connections.setSetting(p.id, "whatsapp", "appSecretSet", "1");
    }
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

  r.post("/dashboard/integrations/conn/whatsapp/chat", async (c) => {
    const p = current(c);
    if (!p) return back(c, p);
    const on = String((await c.req.parseBody()).on ?? "") === "1";
    setWhatsappChat(p.id, on);
    return back(c, p, { msg: on ? "The receptionist answers WhatsApp messages." : "WhatsApp messages are no longer answered automatically." });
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
