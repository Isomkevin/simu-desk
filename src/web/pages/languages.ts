// Languages: which languages the receptionist answers in, which one greets first, the keypad language menu,
// the lodge's own greetings and pronunciation notes, the country (currency and deposits), and a place to try
// a language before guests hear it. Plain words for owners; the technical detail lives in /admin/languages.
import type { Hono } from "hono";
import { connectedMoney, MONEY_NAME } from "../../payments/mobilemoney";
import { properties } from "../../repo";
import { db } from "../../db";
import { escapeHtml as h, log } from "../../lib/util";
import { current, go, hidden } from "../ctx";
import { badge, field, href, icon, layout, pageHead, panel, textarea } from "../ui";
import { langSettings, lodgeMarket, orderedLanguages, serializeSettings, type LangSettings, type MenuMode } from "../../lang/settings";
import { language, languageName, MARKETS, market } from "../../lang/languages";
import { hasPack, PACKS, phrase } from "../../lang/phrases";
import { languageStatus, OWNER_LABEL, type Status } from "../../lang/capability";
import { detectLanguage } from "../../lang/detect";
import { greeting } from "../../ai/prompt";
import { dropSession, getSession, runTurn } from "../../ai/agent";
import { synthesize } from "../../ai/tts";
import { cancelBooking } from "../../booking";
import { withUsage } from "../../governance";
import { UTTERANCES } from "../../lang/corpus";

const TONE: Record<Status, "ok" | "info" | "warn" | "muted"> = { full: "ok", limited: "info", experimental: "warn", unsupported: "muted" };

const OWNER_TEXT: Record<Status, string> = {
  full: "Used on real calls. Guests can speak it naturally.",
  limited: "Works well in tests; we're still checking it on real calls.",
  experimental: "Being tested. Try it below first, and keep your phone close: some calls may need you.",
  unsupported: "Not available yet.",
};

const MENU: Record<MenuMode, [string, string]> = {
  auto: ["Only when it's not clear", "The receptionist follows the caller's language and offers a keypad choice only if it can't tell."],
  always: ["Always, before the greeting", "\"For Kinyarwanda press 1, for English press 2…\" Best when many callers speak different languages."],
  off: ["Never", "The receptionist just follows the caller's language."],
};

/** Languages an owner can choose: those with a phrase pack, the lodge's market defaults first. */
function choosable(p: Parameters<typeof lodgeMarket>[0]): string[] {
  const m = lodgeMarket(p);
  return [...new Set([...m.defaultLanguages, ...Object.keys(PACKS)])].filter(hasPack);
}

export function registerLanguages(r: Hono) {
  r.get("/dashboard/languages", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const ls = langSettings(p);
    const m = lodgeMarket(p);
    const codes = choosable(p);

    const rows = codes
      .map((code) => {
        const st = languageStatus(code)!;
        const def = language(code)!;
        const on = ls.enabled.includes(code);
        return `<div class="lang-row${on ? " on" : ""}">
<label class="lang-pick"><input type="checkbox" name="enabled" value="${code}"${on ? " checked" : ""}><span><b>${h(def.name)}</b>${def.native !== def.name ? ` <span class="muted">${h(def.native)}</span>` : ""}<span class="muted small lang-why">${h(OWNER_TEXT[st.status])}</span></span></label>
<span class="lang-side">${badge(TONE[st.status], OWNER_LABEL[st.status])}<label class="lang-first"><input type="radio" name="primary" value="${code}"${ls.primary === code ? " checked" : ""}> Greets first</label></span></div>`;
      })
      .join("");
    const menu = (Object.keys(MENU) as MenuMode[])
      .map((k) => `<label class="choice-c"><input type="radio" name="menu" value="${k}"${ls.menu === k ? " checked" : ""}><span><b>${MENU[k][0]}</b><span class="muted small">${h(MENU[k][1])}</span></span></label>`)
      .join("");
    const pick = `<form method="post" action="${href("/dashboard/languages", p)}" class="form">
<div class="lang-list">${rows}</div>
<fieldset class="choice" style="margin-top:6px"><legend class="field-l">Ask callers to choose a language on the keypad</legend>${menu}</fieldset>
<div class="form-foot"><button class="btn">Save languages</button></div></form>`;

    const greetings = `<form method="post" action="${href("/dashboard/languages/greetings", p)}" class="form">${orderedLanguages(ls)
      .map((code) => {
        const builtIn = greeting({ ...p, languages: serializeSettings({ ...ls, greetings: {} }) }, "standard", code);
        return field(
          `${h(languageName(code))} greeting`,
          textarea(`greeting_${code}`, ls.greetings[code] ?? "", `rows="2" maxlength="300" placeholder="${h(builtIn)}"`),
          `Leave empty to use: “<q translate="no">${h(builtIn)}</q>” <button type="button" class="linkbtn" data-hear="${h(href("/dashboard/languages/hear", p, { lang: code, text: ls.greetings[code] || builtIn }))}">${icon("volume", 14, "inl")}Hear it</button>`,
        );
      })
      .join("")}<p class="field-h">Callers hear the first two languages: “<q translate="no">${h(greeting(p, "standard"))}</q>”</p>
<div class="form-foot"><button class="btn btn-quiet">Save greetings</button></div></form>`;

    const glossary = `<form method="post" action="${href("/dashboard/languages/glossary", p)}" class="form">${field(
      "Names and how to say them",
      textarea("glossary", ls.glossary, 'rows="5" maxlength="2000" placeholder="Gisenyi = gee-SEN-yee\nNyungwe Forest\nIcyumba cya Kivu = our Kivu room\nOur driver is called Jean-Paul"'),
      "One per line: your lodge, rooms, nearby places, staff. The receptionist uses these to hear and say them right in every language.",
    )}<div class="form-foot"><button class="btn btn-quiet">Save names</button></div></form>`;

    const tryLangs = [...new Set([...orderedLanguages(ls), ...codes])];
    const samples = Object.fromEntries(tryLangs.map((l) => [l, UTTERANCES.filter((u) => u.lang === l).slice(0, 4).map((u) => u.text)]));
    const tryIt = `<form class="form" id="lang-try" data-action="${h(href("/dashboard/languages/try", p))}">
${field("Language", `<select name="lang">${tryLangs.map((l) => `<option value="${l}">${h(languageName(l))}${ls.enabled.includes(l) ? "" : " (not on yet)"}</option>`).join("")}</select>`)}
<div class="scen" id="lang-samples"></div>
${field("What a guest might say", `<input name="text" required maxlength="300" autocomplete="off" placeholder="Type or pick a question">`)}
<div class="form-foot"><button class="btn">${icon("send", 15)}Ask the receptionist</button></div></form>
<div id="lang-out" class="lang-out" hidden></div>
<p class="field-h">Uses your real rooms and rates. Nothing is booked and no texts are sent.</p>
<script>(()=>{const f=document.getElementById('lang-try'),out=document.getElementById('lang-out'),sm=document.getElementById('lang-samples'),S=${JSON.stringify(samples).replace(/</g, "\\u003c")};
const fill=()=>{const l=f.lang.value;sm.innerHTML='';(S[l]||[]).forEach(t=>{const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=()=>{f.text.value=t;f.text.focus()};sm.appendChild(b)})};f.lang.onchange=fill;fill();
f.onsubmit=async e=>{e.preventDefault();const btn=f.querySelector('button.btn');btn.disabled=true;out.hidden=false;out.textContent='Asking…';
try{const r=await fetch(f.dataset.action,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams(new FormData(f))});const j=await r.json();
out.innerHTML='';const p=(c,t)=>{const e=document.createElement('p');e.className=c;e.textContent=t;out.appendChild(e)};
if(j.error){p('note warn',j.error)}else{p('muted small','Heard as: '+j.heard);p('lang-reply',j.reply);if(j.audio){const a=document.createElement('audio');a.controls=true;a.src=j.audio;a.preload='none';out.appendChild(a)}else p('muted small','No phone voice available for this language here.');p('muted small',j.route)}}
catch(err){out.textContent='Could not reach the receptionist: '+err}finally{btn.disabled=false}};
document.addEventListener('click',e=>{const b=e.target.closest('[data-hear]');if(!b)return;const a=new Audio(b.dataset.hear);a.play().catch(()=>{})});})()</script>`;

    const country = `<form method="post" action="${href("/dashboard/languages/country", p)}" class="form">${field(
      "Country",
      `<select name="country" onchange="this.form.submit()">${MARKETS.map((x) => `<option value="${x.code}"${x.code === m.code ? " selected" : ""}>${h(x.name)}</option>`).join("")}</select>`,
    )}<p class="prose small">Prices in <b>${h(p.currency)}</b>. ${
      m.autoDeposit === "mpesa"
        ? "Deposits: guests with a Kenyan number get an M-Pesa prompt while still on the call."
        : connectedMoney(p).length
          ? `Deposits: guests on ${h(connectedMoney(p).map((k) => MONEY_NAME[k]).join(" or "))} get a payment request while still on the call; anyone else gets a text and you collect it by ${h(m.mobileMoney)}.`
          : m.connectable.length
            ? `Deposits: guests get a text with the amount, and you collect it by ${h(m.mobileMoney)}. <a href="${href("/dashboard/integrations", p)}#lodge-connections">Connect ${h(m.connectable.map((k) => MONEY_NAME[k]).join(" or "))}</a> to request deposits automatically.`
            : `Deposits: guests get a text with the amount, and you collect it by ${h(m.mobileMoney)}. Simu Desk can't send a payment prompt here yet.`
    }</p><noscript><button class="btn btn-quiet btn-sm">Save</button></noscript></form>`;

    const body = `${pageHead("Languages", "Which languages your receptionist answers in, and how it greets callers.")}
<div class="grid g-main">
<div class="stack">
 ${panel("Languages your receptionist speaks", pick, { sub: "It answers in the caller's language from this list, and switches if they do." })}
 ${panel("Greetings", greetings)}
 ${panel("Names and pronunciation", glossary)}
</div>
<div class="stack">
 ${panel("Try a language", tryIt, { sub: "Hear how the receptionist answers before you turn a language on." })}
 ${panel("Country and payments", country)}
</div></div>`;
    return c.html(layout({ title: "Languages", p, active: "languages", body }));
  });

  r.post("/dashboard/languages", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody({ all: true });
    const ls = langSettings(p);
    const enabled = ([] as unknown[]).concat(f.enabled ?? []).map(String).filter(hasPack);
    if (!enabled.length) return go(c, p, "/dashboard/languages", { err: "Choose at least one language." });
    const primary = enabled.includes(String(f.primary)) ? String(f.primary) : enabled[0]!;
    const menu = (["auto", "always", "off"].includes(String(f.menu)) ? String(f.menu) : "auto") as MenuMode;
    const next: LangSettings = { ...ls, enabled: [primary, ...enabled.filter((x) => x !== primary)], primary, menu };
    properties.update(p.id, { languages: serializeSettings(next) });
    const experimental = next.enabled.filter((x) => languageStatus(x)?.status === "experimental").map(languageName);
    log.info(`languages for ${p.name}: ${next.enabled.join(",")} (menu ${menu})`);
    return go(c, properties.byId(p.id), "/dashboard/languages", {
      msg: experimental.length ? `Saved. ${experimental.join(" and ")} ${experimental.length > 1 ? "are" : "is"} still being tested — check the call summaries.` : "Languages saved.",
    });
  });

  r.post("/dashboard/languages/greetings", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const ls = langSettings(p);
    const greetings: Record<string, string> = {};
    for (const code of ls.enabled) {
      const v = String(f[`greeting_${code}`] ?? "").trim();
      if (v) greetings[code] = v.slice(0, 300);
    }
    properties.update(p.id, { languages: serializeSettings({ ...ls, greetings }) });
    return go(c, properties.byId(p.id), "/dashboard/languages", { msg: "Greetings saved." });
  });

  r.post("/dashboard/languages/glossary", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    properties.update(p.id, { languages: serializeSettings({ ...langSettings(p), glossary: String(f.glossary ?? "").slice(0, 2000) }) });
    return go(c, properties.byId(p.id), "/dashboard/languages", { msg: "Names saved." });
  });

  r.post("/dashboard/languages/country", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const m = market(String(f.country));
    const before = lodgeMarket(p);
    // Keep the owner's own currency if they set one; move with the country if it was the old default.
    const currency = p.currency === before.currency ? m.currency : p.currency;
    properties.update(p.id, { country: m.code, currency });
    return go(c, properties.byId(p.id), "/dashboard/languages", { msg: `Country set to ${m.name}.` });
  });

  // Owner preview: one real turn with the lodge's knowledge, in the chosen language. Holds are released at once.
  r.post("/dashboard/languages/try", async (c) => {
    const p = current(c);
    if (!p) return c.json({ error: "Choose a lodge first." }, 400);
    const f = await c.req.parseBody();
    const lang = hasPack(String(f.lang)) ? String(f.lang) : "en";
    const text = String(f.text ?? "").trim().slice(0, 300);
    if (!text) return c.json({ error: "Type what a guest might say." }, 400);
    const ls = langSettings(p);
    const preview = { ...p, languages: serializeSettings({ ...ls, enabled: [lang, ...ls.enabled.filter((x) => x !== lang)], primary: lang }) };
    const sessionId = `try-${p.id}-${Date.now()}`;
    const before = db.query<{ m: number | null }, []>("SELECT MAX(id) AS m FROM bookings").get()?.m ?? 0;
    try {
      const session = getSession(sessionId, preview, p.owner_phone || "+254700000000", "web");
      const result = await withUsage({ propertyId: p.id, sessionId, test: true }, () => runTurn(session, { text }));
      for (const b of db.query<{ id: number }, [number, number]>("SELECT id FROM bookings WHERE id > ? AND property_id = ? AND status = 'held'").all(before, p.id)) cancelBooking(b.id, "language preview");
      const d = detectLanguage(text);
      const audio = await withUsage({ propertyId: p.id, sessionId, test: true }, () => synthesize(result.reply, result.lang)).catch(() => null);
      return c.json({
        reply: result.reply,
        heard: d.lang === "und" ? "not sure which language" : `${languageName(d.lang)}${d.secondary ? ` with some ${languageName(d.secondary)}` : ""}`,
        audio: audio ? `/media/${audio}` : null,
        route: plainRoute(result.lang),
      });
    } catch (err) {
      log.error("language preview", err);
      return c.json({ error: "The receptionist couldn't answer just now. Check the AI key under Connections." }, 500);
    } finally {
      dropSession(sessionId);
    }
  });

  r.get("/dashboard/languages/hear", async (c) => {
    const p = current(c);
    if (!p) return c.text("not found", 404);
    const lang = hasPack(String(c.req.query("lang"))) ? String(c.req.query("lang")) : "en";
    const text = String(c.req.query("text") ?? phrase(lang, "greeting.standard", { lodge: p.name })).slice(0, 400);
    const id = await withUsage({ propertyId: p.id, sessionId: "preview", test: true }, () => synthesize(text, lang)).catch(() => null);
    return id ? c.redirect(`/media/${id}`) : c.text("No phone voice is available for this language right now.", 503);
  });
}

function plainRoute(lang: string): string {
  const st = languageStatus(lang);
  return `${languageName(lang)}: ${OWNER_LABEL[st?.status ?? "unsupported"].toLowerCase()}.`;
}
