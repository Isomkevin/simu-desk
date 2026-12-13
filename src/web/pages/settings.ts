// Settings (lodge profile, provider links, more lodges) and the go-live checklist.
import type { Hono } from "hono";
import { config, webhookUrl } from "../../config";
import { properties } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import { goLiveChecks } from "../data";
import { current, go, hidden } from "../ctx";
import { isUiLang, UI_LANGS } from "../../i18n/catalog";
import { LANG_COOKIE, ownerLang, setOwnerLang, uiLang } from "../../i18n/owner";
import { alertsPanelBody } from "./alerts";
import { shownBaseUrl, shownUrl } from "../../lib/origin";
import { localStt, lodgeFallback, setLodgeFallback } from "../../ai/localstt";
import { copyField, field, href, icon, input, layout, pageHead, panel, sheet } from "../ui";

export function registerSettings(r: Hono) {
  r.get("/dashboard/settings", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const all = properties.all();
    const profile = `<form method="post" action="${href("/dashboard/settings/property", p)}" class="form">${hidden("_to", "/dashboard/settings")}${hidden("_msg", "Lodge details saved.")}
<div class="form-row">${field("Lodge name", input("name", p.name, 'required maxlength="80"'), "Used in greetings and every text message.")}${field("Location", input("location", p.location, 'placeholder="Moi South Lake Road, Naivasha"'))}</div>
<div class="form-row">${field("Your name", input("owner_name", p.owner_name, 'placeholder="Wanjiku"'))}${field("Your phone", input("owner_phone", p.owner_phone, 'type="tel" inputmode="tel"'), "Alerts, summaries, transfers and USSD access.")}${field("Simu Desk number", input("at_number", p.at_number, 'type="tel" inputmode="tel"'), "The number guests call.")}</div>
<div class="form-foot"><button class="btn">Save details</button></div></form>`;

    const base = shownBaseUrl(c);
    const link = (label: string, url: string, where: string) =>
      `<div class="linkrow"><div><p class="field-l">${label}</p><p class="field-h">${where}</p></div>${copyField(shownUrl(url, c))}</div>`;
    const showcase = process.env.SHOWCASE === "1";
    const links = `${
      !base.startsWith("https://")
        ? `<p class="note warn" style="margin-bottom:16px">${icon("alert", 16)}<span>Simu Desk is running at <b>${h(base)}</b>, which phone networks can't reach. Start it with <code>tunnel.cmd</code> (or <code>bun run tunnel</code>) or deploy it, and these links switch to the public address.</span></p>`
        : showcase
          ? `<p class="note" style="margin-bottom:16px">${icon("info", 16)}<span>This is the showcase, so these links reach the stand-in AI, not Gemini. For real calls, stop the showcase and start <code>tunnel.cmd</code>.</span></p>`
          : ""
    }
<div class="links">
${link("Voice link", webhookUrl("/voice/africastalking"), "Africa's Talking → Voice → Phone numbers → your number → Callback URL")}
${link("Voice events link (optional)", webhookUrl("/voice-events"), "Same screen → Events callback URL")}
${link("USSD link", webhookUrl("/ussd"), `Africa's Talking → USSD → Service codes → ${h(config.at.ussdServiceCode)}`)}
${link("M-Pesa link", webhookUrl("/payments/mpesa/callback"), "Sent automatically with every deposit prompt. Nothing to paste.")}
${config.sautikit.enabled ? link("SautiKit voice link", webhookUrl("/voice/sautikit"), "SautiKit → your number → voice_callback_url") : ""}
</div>
<p class="field-h" style="margin-top:14px">${config.webhookSecret ? `${icon("lock", 13, "inl")}These links include your secret key, so only your providers can use them. Don't share them.` : "Tip: set WEBHOOK_SECRET in the server settings to lock these links."}</p>
<details class="more" style="margin-top:16px"><summary>${icon("right", 15)}Advanced: external realtime bridge</summary><p class="prose small">If you run your own FreeSWITCH or Asterisk media bridge, point it at <code>${h(base.replace(/^http/, "ws"))}/realtime/sip?property=${h(p.slug)}&amp;rate=16000${config.webhookSecret ? "&amp;key=…" : ""}</code> and set <code>VOICE_SIP_AGENT</code> to its SIP address. Most lodges don't need this; the built-in SIP phone covers it.</p></details>`;

    const lodgeLang = ownerLang(p);
    const shown = uiLang(c, p);
    const option = (code: string, native: string, on: string) => `<option value="${code}"${code === on ? " selected" : ""} lang="${code}">${native}</option>`;
    const language = `<form method="post" action="${href("/dashboard/settings/language", p)}" class="form">
${field("Language for this lodge", `<select name="lang">${UI_LANGS.map((l) => option(l.code, l.native, lodgeLang)).join("")}</select>`, "Everyone who manages this lodge, and its SMS alerts.")}
<label class="tgl"><input type="checkbox" name="device" value="1"${shown !== lodgeLang ? " checked" : ""}><span class="tgl-ui" aria-hidden="true"></span><span><span class="tgl-l">Only on this device</span><span class="field-h">Use the language for this phone or computer only, and leave the lodge's as it is.</span></span></label>
<div class="form-foot"><button class="btn">Save language</button></div></form>${
      shown !== lodgeLang ? `<p class="field-h">This device shows ${h(UI_LANGS.find((l) => l.code === shown)?.native ?? shown)}. The lodge's language is ${h(UI_LANGS.find((l) => l.code === lodgeLang)?.native ?? lodgeLang)}.</p>` : ""
    }<p class="field-h">Other than English, the wording hasn't been checked by native speakers yet. Tell us anything that reads wrong.</p>`;
    const lodges = `<div class="list">${all
      .map(
        (x) => `<a class="row g-row" href="${href("/dashboard", x)}"><span class="avatar">${h(x.name.slice(0, 1))}</span><span class="row-main"><span class="row-t">${h(x.name)}${x.id === p.id ? ` <span class="badge ok">Viewing</span>` : ""}</span><span class="row-s">${h(x.at_number || "No number yet")}${x.location ? `, ${h(x.location)}` : ""}</span></span>${icon("right", 16)}</a>`,
      )
      .join("")}</div><div class="list-foot"><button class="btn btn-quiet btn-sm" data-open="new-lodge">${icon("plus", 15)}Add another lodge</button></div>`;

    // Install prompt: buttons and hints are shown or hidden by the page script (see SCRIPT in ui.ts).
    const install = `<div class="install" data-install>
<p class="prose small">Add Simu Desk to this device's home screen to open the dashboard like an app. Your password is still needed to sign in.</p>
<div class="install-a"><button type="button" class="btn btn-sm" data-install-btn hidden>${icon("plus", 15)}Install Simu Desk</button></div>
<p class="field-h" data-install-done hidden>${icon("check", 14, "inl")}Simu Desk is installed on this device.</p>
<p class="field-h" data-install-ios hidden>On iPhone or iPad, tap Share, then Add to Home Screen.</p>
<p class="field-h" data-install-other>In Chrome or Edge, use the install icon in the address bar or the browser menu.</p>
</div>`;

    // Where this lodge's calls are written down, and what happens if this server's speech server is down
    const stt = localStt();
    const mine = lodgeFallback(p.id);
    const pick = (v: string, label: string, hint: string) =>
      `<label class="radio-row"><input type="radio" name="fallback" value="${v}"${(mine ?? "default") === v ? " checked" : ""}><span><b>${label}</b><span class="field-h">${hint}</span></span></label>`;
    const transcription = stt.on
      ? `<p class="prose small">${
          stt.scope === "all"
            ? "Calls are transcribed on your own server, including the AI receptionist's calls, so the audio isn't sent to an AI provider to be written down."
            : "Calls made from the desk phone (Co-Pilot) are transcribed on your own server, so the audio isn't sent to an AI provider to be written down."
        }</p>
<form method="post" action="${href("/dashboard/settings/transcription", p)}" class="form stack" style="gap:8px;margin-top:10px">
<p class="field-l" style="margin:0">If your speech server is down</p>
${pick("default", stt.fallback === "none" ? "Use the server's choice (don't send audio out)" : "Use the server's choice (fall back to the cloud)", "Set by whoever runs your Simu Desk server.")}
${pick("cloud", "Fall back to the cloud", "The usual cloud service transcribes instead, so nothing is missed.")}
${pick("none", "Never send call audio out", "That part of the call isn't transcribed.")}
<div class="form-foot"><button class="btn">Save</button></div></form>`
      : `<p class="prose small">Calls are transcribed by the cloud AI service your receptionist uses. Whoever runs your Simu Desk server can switch transcription to the server itself, in its admin settings.</p>`;

    // Whisper in this browser: per computer, so the widget is drawn by the page (burn-ui/stt/settings.ts)
    const host = process.env.BROWSER_STT_MODEL_HOST?.trim();
    const browserStt = `<div class="sub-sec" style="margin-top:18px;padding-top:16px;border-top:1px solid var(--line,#E3E8E5)">
<p class="field-l" style="margin:0 0 6px">On this computer</p>
<div id="browser-stt"><p class="field-h">Loading…</p></div>
<noscript><p class="field-h">Turn on JavaScript to transcribe in this browser.</p></noscript>
${host ? `<script>window.__BROWSER_STT_HOST__=${JSON.stringify(host).replace(/</g, "\\u003c")}</script>` : ""}<script type="module" src="/dashboard/burn/assets/browser-stt.js"></script></div>`;

    const body = `${pageHead("Settings", "Lodge details, the links your phone provider needs, and your lodges.")}
<div class="grid g-main">
<div class="stack">
 ${panel("Lodge details", profile)}
 ${panel("Links for your phone provider", links, { id: "links", sub: "Paste these once so calls, USSD and payments reach Simu Desk." })}
</div>
<div class="stack">
 ${panel("Language", language, { id: "language", sub: "For this dashboard, your alerts and call summaries, and your USSD menu. Guests are always answered in their own language." })}
 ${panel("Your lodges", lodges, { flush: true })}
 ${panel(
   "Dashboard access",
   `<p class="prose small">Sign in as <b>owner</b> with the password set in the server settings (<code>DASHBOARD_PASSWORD</code>). Change it there to change your password.</p>`,
 )}
 ${panel("Install the app", install, { sub: "Open the dashboard from your home screen." })}
 ${panel("Phone alerts", await alertsPanelBody(p), { id: "alerts", sub: "How Simu Desk tells you about bookings and calls." })}
 ${panel("Call transcription", transcription + browserStt, { id: "transcription", sub: "Where your calls are written down." })}
 ${panel("More settings", `<div class="list">${[
   ["/dashboard/simulator", "calls", "Simulator", "Test calls on an on-screen phone"],
   ["/dashboard/receptionist", "receptionist", "Receptionist", "On/off, numbers, missed calls"],
   ["/dashboard/knowledge", "knowledge", "What it knows", "Lodge facts and answers"],
   ["/dashboard/rooms", "rooms", "Rooms & rates", "Room types, prices, deposit"],
   ["/dashboard/integrations", "integrations", "Connections", "Calendar sync and services"],
 ]
   .map(([u, ic, t, d]) => `<a class="row g-row" href="${href(u!, p)}"><span class="avatar call">${icon(ic!, 16)}</span><span class="row-main"><span class="row-t">${t}</span><span class="row-s">${d}</span></span>${icon("right", 16)}</a>`)
   .join("")}</div>`, { flush: true })}
</div></div>`;
    const after = sheet(
      "new-lodge",
      "Add another lodge",
      `<form method="post" action="/dashboard/settings/new" class="form">${field("Lodge name", input("name", "", 'required placeholder="e.g. Lakeside Bandas"'))}${field("Location", input("location", ""))}
<div class="form-row">${field("Simu Desk number", input("at_number", "", 'type="tel" inputmode="tel"'), "Each lodge needs its own number.")}${field("Owner phone", input("owner_phone", "", 'type="tel" inputmode="tel"'))}</div>
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">Create lodge</button></div></form>`,
      { sub: "One dashboard for several properties. Each gets its own receptionist, rooms and number." },
    );
    return c.html(layout({ title: "Settings", p, active: "settings", body, after }));
  });

  r.post("/dashboard/settings/transcription", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const v = String(f.fallback ?? "");
    setLodgeFallback(p.id, v === "cloud" || v === "none" ? v : null);
    return go(c, p, "/dashboard/settings#transcription", { msg: "Transcription setting saved." });
  });

  r.post("/dashboard/settings/language", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const lang = String(f.lang ?? "");
    if (!isUiLang(lang)) return go(c, p, "/dashboard/settings#language", { err: "Choose a language." });
    if (String(f.device ?? "") === "1") {
      c.header("Set-Cookie", `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`);
    } else {
      setOwnerLang(p.id, lang);
      c.header("Set-Cookie", `${LANG_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`);
    }
    return go(c, p, "/dashboard/settings#language", { msg: "Language saved." });
  });

  r.get("/dashboard/setup", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const checks = goLiveChecks(p);
    const need = checks.filter((x) => !x.optional);
    const opt = checks.filter((x) => x.optional);
    const done = need.filter((x) => x.done).length;
    const nextIdx = need.findIndex((x) => !x.done);
    const step = (x: (typeof checks)[number], i: number, numbered: boolean) =>
      `<div class="step ${x.done ? "done" : i === nextIdx && numbered ? "next" : ""}"><span class="step-ic">${x.done ? icon("check", 15) : numbered ? i + 1 : icon("plus", 14)}</span><div class="step-b"><b>${x.title}</b><p>${h(x.detail)}</p>${
        !x.done && x.href ? `<a class="btn ${i === nextIdx && numbered ? "" : "btn-quiet"} btn-sm" href="${href(x.href.split("#")[0]!, p)}${x.href.includes("#") ? "#" + x.href.split("#")[1] : ""}">${x.action ?? "Open"}</a>` : ""
      }</div></div>`;
    const pct = Math.round((done / need.length) * 100);
    const body = `${pageHead("Go-live checklist", done === need.length ? "Everything essential is in place. Guests can call and book." : "Work down the list. Most lodges are live in under an hour.")}
<section class="panel" style="margin-bottom:16px"><div class="panel-b"><div class="ready-h"><b class="num">${done} of ${need.length} done</b><span class="muted small">${done === need.length ? "You're live." : `Next: ${h(need[nextIdx]?.title ?? "")}`}</span></div><div class="meter" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div></div></section>
<div class="grid g-main">
 ${panel("Essentials", `<div class="steps">${need.map((x, i) => step(x, i, true)).join("")}</div>`, { flush: true })}
 ${panel("When you're ready", `<div class="steps">${opt.map((x, i) => step(x, i, false)).join("")}</div>`, { flush: true, sub: "Optional extras that make the receptionist even more useful." })}
</div>`;
    return c.html(layout({ title: "Go-live checklist", p, active: "setup", body }));
  });
}
