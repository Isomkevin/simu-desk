// Receptionist: is it answering, on which number, how it greets callers, when it hands over, and missed-call pickup.
import { hasGeminiKey } from "../../ai/keys";
import type { Hono } from "hono";
import { config } from "../../config";
import { escapeHtml as h } from "../../lib/util";
import { greeting } from "../../ai/prompt";
import { forwardingCodes } from "../../callbacks";
import { sipStatus } from "../../voice/sip/ua";
import { current, hidden } from "../ctx";
import { badge, field, href, icon, input, layout, pageHead, panel, phone, toggle } from "../ui";
import { langSettings, orderedLanguages } from "../../lang/settings";
import { languageName } from "../../lang/languages";

const speaks = (p: Parameters<typeof langSettings>[0]) => {
  const n = orderedLanguages(langSettings(p)).map(languageName);
  return n.length > 1 ? `${n.slice(0, -1).join(", ")} or ${n[n.length - 1]}` : n[0]!;
};

export function registerReceptionist(r: Hono) {
  r.get("/dashboard/receptionist", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const sip = sipStatus();
    const owner = p.owner_name || "you";
    const offBehaviour =
      p.forwarding_enabled || !p.owner_phone
        ? `Callers hear a short message and you get an SMS to call them back.`
        : `Calls ring straight through to ${h(owner)} on ${h(phone(p.owner_phone))}.`;

    const status = `<div class="rx ${p.ai_enabled ? "on" : "off"}">
<div class="rx-l"><span class="rx-dot"></span><div><h2>${p.ai_enabled ? "Answering every call" : "Paused"}</h2>
<p>${p.ai_enabled ? `Guests calling <b>${h(p.at_number || "your Simu Desk number")}</b> are greeted, answered and booked any time of day, in ${h(speaks(p))}.` : `Nobody is answering for you. ${offBehaviour}`}</p></div></div>
<form method="post" action="${href("/dashboard/ai", p)}">${hidden("on", p.ai_enabled ? "0" : "1")}${hidden("_to", "/dashboard/receptionist")}<button class="btn ${p.ai_enabled ? "btn-quiet" : ""}">${icon("power", 16)}${p.ai_enabled ? "Pause the receptionist" : "Turn it on"}</button></form></div>`;

    const numbers = `<form method="post" action="${href("/dashboard/settings/property", p)}" class="form">${hidden("_to", "/dashboard/receptionist")}${hidden("_msg", "Numbers saved.")}
<div class="form-row">${field("Simu Desk number", input("at_number", p.at_number, 'type="tel" inputmode="tel" placeholder="+254711082000"'), "Your Africa's Talking number. This is the number guests call.")}
${field("Your phone", input("owner_phone", p.owner_phone, 'type="tel" inputmode="tel" placeholder="0722 000 111"'), "For booking alerts, call summaries, transfers and the USSD menu.")}
${field("Your name", input("owner_name", p.owner_name, 'placeholder="Wanjiku"'), "Callers who ask for the owner hear this name.")}</div>
<div class="form-foot"><button class="btn btn-quiet">Save numbers</button></div></form>`;

    const greet = (label: string, text: string, when: string) =>
      `<div class="greet"><div class="greet-h"><b>${label}</b><span class="muted small">${when}</span></div><p translate="no">"${h(text)}"</p></div>`;
    const sounds = `${greet("Most calls", greeting(p, "standard"), p.forwarding_enabled ? "When guests call the Simu Desk number directly" : "Every incoming call")}
${p.forwarding_enabled ? greet("Calls forwarded from your phone", greeting(p, "forwarded"), "When you don't pick up") : ""}
${p.auto_callback ? greet("Ring-backs", greeting(p, "callback"), "When it calls back a guest who hung up") : ""}
<p class="prose small" style="margin-top:12px">It answers in the language the guest uses (${h(speaks(p))}) and copes with callers who mix languages. The greeting uses your lodge name${p.forwarding_enabled ? " and your name" : ""}. <a href="${href("/dashboard/languages", p)}">Change languages and greetings</a>.</p>`;

    const voice = `<dl class="kv"><dt>Conversation</dt><dd>${
      sip?.registered
        ? `${badge("ok", "Realtime")} Talks naturally, and guests can interrupt.`
        : `${badge("muted", "Step by step")} Listens, then replies. Guests press 1 on the keypad to confirm a booking.`
    }</dd><dt>Voice line</dt><dd>${sip ? (sip.registered ? h(sip.address) : `${h(sip.address)}, not connected${sip.lastError ? `: ${h(sip.lastError)}` : ""}`) : "Africa's Talking voice callbacks"}</dd><dt>Understanding</dt><dd>${hasGeminiKey() ? "Google Gemini" : `<span style="color:var(--clay)">No Gemini key. Calls can't be understood yet.</span>`}</dd></dl>${
      sip?.registered ? "" : `<p class="prose small" style="margin-top:12px">For natural conversation, ask Africa's Talking for a SIP login on your number and add it to the server settings. Calls fall back to step-by-step automatically if it ever drops.</p>`
    }`;

    const handover = `<ul class="rules">
<li>${icon("check", 16)}<span>Answers questions using only <a href="${href("/dashboard/knowledge", p)}">what you've told it</a>. If it doesn't know, it says so.</span></li>
<li>${icon("check", 16)}<span>Checks real availability before quoting, holds the room for ${config.holdMinutes} minutes, and asks the guest to confirm.</span></li>
<li>${icon("check", 16)}<span>${p.deposit_percent ? `Asks for a ${p.deposit_percent}% deposit by M-Pesa while the guest is still on the line.` : "Takes bookings without a deposit."} <a href="${href("/dashboard/rooms", p)}">Change</a></span></li>
<li>${icon("check", 16)}<span>Finds, moves and cancels existing bookings for callers.</span></li>
<li>${icon("user", 16)}<span>Hands over to ${h(owner)} for complaints, groups over 8, events, discounts and emergencies, and texts you a message to call back.</span></li>
<li>${icon("lock", 16)}<span>Never invents prices, facilities or availability, and never offers discounts.</span></li></ul>`;

    const fc = p.at_number ? forwardingCodes(p) : null;
    const codeRow = (label: string, code: string) => `<div class="code-r"><div><b>${label}</b><div><code>${h(code)}</code></div></div><button type="button" class="btn btn-quiet btn-sm" data-copy="${h(code)}">${icon("copy", 14)}Copy</button></div>`;
    const missed = `<form method="post" action="${href("/dashboard/settings/missed", p)}" class="form">${hidden("_to", "/dashboard/receptionist#missed")}
${toggle("forwarding_enabled", !!p.forwarding_enabled, "Catch the calls you miss on your own phone", "Guests keep calling your usual number. When you don't answer, are busy or have no network, the call comes to the receptionist, which explains it's the lodge's assistant.")}
${toggle("auto_callback", !!p.auto_callback, "Ring back guests who hang up early", "If a caller hangs up before speaking or the line drops, the receptionist calls them back a minute later. If they don't answer, they get an SMS.")}
<div class="form-row" style="max-width:520px;align-items:end">${field("Your phone rings for", `<select name="ring_seconds">${[5, 10, 15, 20, 25, 30].map((s) => `<option value="${s}"${(fc?.seconds ?? p.ring_seconds) === s ? " selected" : ""}>${s} seconds</option>`).join("")}</select>`, "before the call is passed on.")}<div><button class="btn btn-quiet">Save</button></div></div></form>
${
  fc
    ? `<div class="codes-wrap"><p class="field-l" style="margin:22px 0 4px">Switch it on: dial these once on ${p.owner_phone ? h(phone(p.owner_phone)) : "your phone"}</p><p class="field-h" style="margin-bottom:12px">Standard call-forwarding codes. They work on Safaricom, Airtel and Telkom, and your phone shows a confirmation for each.</p>
<div class="codes">${codeRow("When you don't answer", fc.noAnswer)}${codeRow("When you're busy", fc.busy)}${codeRow("When your phone is off", fc.unreachable)}${codeRow("To switch all forwarding off", fc.cancelAll)}</div>
<form method="post" action="${href("/dashboard/settings/missed/sms", p)}" style="margin-top:14px">${hidden("_to", "/dashboard/receptionist#missed")}<button class="btn btn-quiet btn-sm"${p.owner_phone ? "" : " disabled"}>${icon("send", 15)}Text these codes to my phone</button></form></div>`
    : `<p class="note" style="margin-top:16px">${icon("info", 16)}<span>Add the Simu Desk number above to get your forwarding codes.</span></p>`
}`;

    const body = `${pageHead("Receptionist", "Your AI receptionist answers the lodge phone. Here's how it behaves and how to reach it.", `<a class="btn btn-quiet" href="${href("/dashboard/console", p)}">${icon("console", 16)}Try it out</a>`)}
${status}
<div class="grid g-main" style="margin-top:16px">
<div class="stack">
 ${panel("Phone numbers", numbers)}
 ${panel("What callers hear", sounds)}
 ${panel("Missed calls", missed, { id: "missed", sub: "Turn calls you can't take into bookings." })}
</div>
<div class="stack">
 ${panel("What it does for you", handover)}
 ${panel("Voice", voice)}
 ${panel(
   "From any phone, without data",
   `<p class="prose small">Dial <b>${h(config.at.ussdServiceCode)}</b> from ${p.owner_phone ? h(phone(p.owner_phone)) : "your phone"} to check tonight's rooms and arrivals, close or reopen rooms, switch the receptionist on or off and hear recent calls.</p>`,
 )}
</div></div>`;
    return c.html(layout({ title: "Receptionist", p, active: "receptionist", body }));
  });
}
