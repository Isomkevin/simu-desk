// What it knows: the lodge facts and answers the receptionist uses, how complete they are, and the exact text it reads.
import type { Hono } from "hono";
import { faqs } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import { systemPrompt } from "../../ai/prompt";
import { knowledgeChecks } from "../data";
import { current, hidden } from "../ctx";
import { confirmForm, empty, field, href, icon, input, layout, pageHead, panel, sheet, textarea } from "../ui";

const SUGGESTED: [string, string][] = [
  ["Is breakfast included?", ""],
  ["Is there parking?", ""],
  ["Do you have Wi-Fi?", ""],
  ["Can we bring children?", ""],
  ["Are pets allowed?", ""],
  ["Can I pay the balance by M-Pesa?", ""],
  ["What is your cancellation policy?", ""],
  ["Do you serve lunch and dinner?", ""],
  ["Can you arrange airport or town pickup?", ""],
];

export function registerKnowledge(r: Hono) {
  r.get("/dashboard/knowledge", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const checks = knowledgeChecks(p);
    const done = checks.filter((x) => x.done).length;
    const qa = faqs.forProperty(p.id);
    const have = new Set(qa.map((f) => f.question.toLowerCase().replace(/[?.!]/g, "").trim()));
    const missing = SUGGESTED.filter(([q]) => !have.has(q.toLowerCase().replace(/[?.!]/g, "").trim()));

    const readiness = `<div class="ready"><div class="ready-h"><b class="num">${done} of ${checks.length}</b><span class="muted small">${done === checks.length ? "The receptionist has everything it needs." : "Fill the gaps so guests get answers instead of \"I'll ask the owner\"."}</span></div>
<div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="${checks.length}" aria-valuenow="${done}"><i style="width:${Math.round((done / checks.length) * 100)}%"></i></div>
<ul class="checks">${checks.map((x) => `<li class="${x.done ? "done" : ""}">${icon(x.done ? "check" : "info", 15)}<span><b>${x.title}</b><span class="muted small"> ${h(x.detail)}</span></span></li>`).join("")}</ul></div>`;

    const lodgeForm = `<form method="post" action="${href("/dashboard/settings/property", p)}" class="form">${hidden("_to", "/dashboard/knowledge")}${hidden("_msg", "Saved. The receptionist uses this from the next call.")}
${field("About the lodge", textarea("description", p.description, 'rows="4" placeholder="Eight cottages on the shore of Lake Naivasha, with a garden, a fire pit and hippos at night…"'), "Two or three sentences. This is how the receptionist describes the place.")}
${field("Directions", textarea("directions", p.directions, 'rows="3" placeholder="From Naivasha town take Moi South Lake Road for 12 km…"'), "Also included in every booking confirmation text.")}
${field(
  "Map pin",
  `<div class="pin-row">${input("map_link", p.map_link ?? "", 'inputmode="url" placeholder="https://maps.app.goo.gl/… or -0.7754, 36.3622"')}${p.map_link ? `<a class="btn btn-quiet btn-sm" href="${h(p.map_link)}" target="_blank" rel="noopener">${icon("external", 14)}Open</a>` : ""}</div>`,
  "A share link from Google Maps, Apple Maps, Bing Maps, OpenStreetMap or Waze, or coordinates. Sent with the directions in booking texts and whenever a guest asks the way.",
)}
<div class="form-row">${field("Location", input("location", p.location, 'placeholder="Moi South Lake Road, Naivasha"'))}${field("Check-in from", `<input type="time" name="checkin_time" value="${h(p.checkin_time)}">`)}${field("Check-out by", `<input type="time" name="checkout_time" value="${h(p.checkout_time)}">`)}</div>
<div class="form-foot"><button class="btn">Save lodge facts</button></div></form>
<p class="note" style="margin-top:14px">${icon("info", 16)}<span>The cancellation policy and what needs your OK are under <a href="${href("/dashboard/receptionist", p)}#rules">Receptionist › Rules and approvals</a>.</span></p>`;

    const faqList = qa.length
      ? qa
          .map(
            (f) => `<div class="faq"><div><b>${h(f.question)}</b><p>${h(f.answer)}</p></div><div class="faq-a"><button class="btn-icon" data-open="faq-${f.id}" aria-label="Edit answer">${icon("edit", 17)}</button></div></div>`,
          )
          .join("")
      : empty("knowledge", "No answers yet", "Add the questions guests ask you most. The receptionist answers them word for word.");
    const suggest = missing.length
      ? `<div class="suggest"><p class="muted small">Guests often ask:</p><div class="chips">${missing
          .slice(0, 6)
          .map(([q]) => `<button type="button" class="chip" data-fill='${h(JSON.stringify({ question: q }))}' data-target="add-faq-form">${icon("plus", 14)}${h(q)}</button>`)
          .join("")}</div></div>`
      : "";

    const preview = systemPrompt(p, "phone", "+2547XXXXXXXX");
    const body = `${pageHead("What the receptionist knows", "Everything it tells guests comes from this page and from Rooms & rates. It never makes up facts, prices or availability.", `<a class="btn btn-quiet" href="${href("/dashboard/console", p)}">${icon("console", 16)}Test an answer</a>`)}
<div class="grid g-main">
<div class="stack">
 ${panel("Lodge facts", lodgeForm)}
 ${panel("Answers to common questions", `<div>${faqList}</div>${suggest}`, { flush: true, id: "faqs", action: `<button class="btn btn-sm" data-open="add-faq">${icon("plus", 15)}Add answer</button>` })}
</div>
<div class="stack">
 ${panel("How complete it is", readiness)}
 ${panel(
   "What it reads before every call",
   `<p class="prose small">This is the briefing the receptionist gets at the start of each call, built from your lodge facts, rooms, rates and answers.</p><details class="more" style="margin-top:12px"><summary>${icon("right", 15)}Show the briefing</summary><pre class="preview">${h(preview)}</pre></details>`,
 )}
</div></div>`;
    const faqForm = (id: string, action: string, q = "", a = "") =>
      `<form method="post" action="${action}" class="form" id="${id}">${hidden("_to", "/dashboard/knowledge#faqs")}
${field("Guest asks", input("question", q, 'required placeholder="Is breakfast included?"'))}
${field("Receptionist answers", textarea("answer", a, 'required rows="4" placeholder="Yes, a full breakfast is included from 7 to 10 am."'), "Write it the way you'd say it on the phone. Keep it short.")}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">Save answer</button></div></form>`;
    const after =
      sheet("add-faq", "Add an answer", faqForm("add-faq-form", href("/dashboard/settings/faq", p))) +
      qa
        .map((f) =>
          sheet(
            `faq-${f.id}`,
            "Edit answer",
            faqForm(`faq-form-${f.id}`, href(`/dashboard/settings/faq/${f.id}`, p), f.question, f.answer) +
              `<div style="margin-top:24px;padding-top:16px;border-top:1px solid var(--line)">${confirmForm(href(`/dashboard/settings/faq/${f.id}/delete`, p), `${icon("trash", 15)}Remove this answer`, `The receptionist will no longer know: "${f.question}"`, { title: "Remove this answer?", confirmLabel: "Remove" })}</div>`,
          ),
        )
        .join("");
    return c.html(layout({ title: "What it knows", p, active: "knowledge", body, after }));
  });
}
