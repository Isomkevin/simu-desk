// Operator view of languages (/admin/languages): the capability matrix with its evidence, the route each
// language takes (and pinning a different one), native-speaker review links, reviewer corrections that can be
// applied to the fixed phrases, and the clips reviewers recorded for speech-recognition testing.
import type { Hono } from "hono";
import { randomBytes } from "node:crypto";
import { db, nowIso } from "../../db";
import { escapeHtml as h } from "../../lib/util";
import { adminLayout, badge, copyField, field, pageHead, panel } from "../ui";
import { allStatuses, BARS, evidenceFor, languageStatus, reviewSummary, STATUS_LABEL, type Status } from "../../lang/capability";
import { language, LANGUAGES, languageName } from "../../lang/languages";
import { hasPack, PACKS, phrase, phraseOverrideKey, type PhraseKey } from "../../lang/phrases";
import { routeFor, saveRoute, savedRoute, type Route } from "../../lang/routing";
import { getSetting, setSetting } from "../../governance";
import { config } from "../../config";

const TONE: Record<Status, "ok" | "info" | "warn" | "muted"> = { full: "ok", limited: "info", experimental: "warn", unsupported: "muted" };
const CAP_LABEL: Record<string, string> = { stt: "Hear", lid: "Detect", llm: "Think", tts: "Speak", live: "Live" };

const go = (c: any, path: string, flash: { msg?: string; err?: string } = {}) => {
  const u = new URL(path, "http://x");
  if (flash.msg) u.searchParams.set("msg", flash.msg);
  if (flash.err) u.searchParams.set("err", flash.err);
  return c.redirect(u.pathname + u.search + u.hash);
};

interface ReviewLink {
  token: string;
  lang: string;
  label: string;
  revoked: number;
  created_at: string;
}
interface Correction {
  id: number;
  item_kind: string;
  item_key: string;
  item_text: string;
  correction: string;
  reviewer: string;
  rating_natural: number | null;
}

export function registerAdminLanguages(r: Hono) {
  r.get("/admin/languages", (c) => {
    const statuses = allStatuses();
    const matrix = `<div class="tbl-wrap"><table class="tbl small cap-tbl"><thead><tr><th>Language</th><th>Status</th>${Object.values(CAP_LABEL)
      .map((x) => `<th>${x}</th>`)
      .join("")}<th>Route</th></tr></thead><tbody>${statuses
      .map((s) => {
        const route = routeFor(s.code);
        const cell = (cap: string) => {
          const v = s.capabilities.find((x) => x.capability === cap)!;
          return `<td title="${h(v.basis)}">${badge(TONE[v.status], STATUS_LABEL[v.status].replace("Supported with limitations", "Limited").replace("Fully supported", "Full"))}<br><span class="muted">${h(v.provider || "—")}</span></td>`;
        };
        return `<tr><td><a href="#lang-${s.code}"><b>${h(s.name)}</b></a><br><span class="muted">${h(language(s.code)!.markets.join(" · "))}</span></td><td>${badge(TONE[s.status], STATUS_LABEL[s.status])}</td>${["stt", "lid", "llm", "tts", "live"].map(cell).join("")}<td>${
          hasPack(s.code) ? `${route.pipeline} · ${route.stt} · ${route.llm} · ${route.tts}` : '<span class="muted">no phrase pack</span>'
        }</td></tr>`;
      })
      .join("")}</tbody></table></div>
<p class="field-h">Status is computed, never typed in: provider documentation, then measurements (<code>bun run lang-eval</code>), then native-speaker reviews. Bars for “Fully supported”: ${Object.values(BARS)
      .map((b) => h(b.label))
      .join("; ")}.</p>`;

    const details = LANGUAGES.filter((l) => hasPack(l.code))
      .map((def) => {
        const s = languageStatus(def.code)!;
        const route = routeFor(def.code);
        const pinned = savedRoute(def.code);
        const ev = evidenceFor(def.code).slice(0, 12);
        const rev = reviewSummary(def.code);
        const links = db.query<ReviewLink, [string]>("SELECT * FROM review_links WHERE lang = ? ORDER BY created_at DESC").all(def.code);
        const corrections = db
          .query<Correction, [string]>("SELECT id, item_kind, item_key, item_text, correction, reviewer, rating_natural FROM language_reviews WHERE lang = ? AND correction != '' ORDER BY id DESC LIMIT 40")
          .all(def.code);
        const clips = db.query<{ n: number; reviewers: number }, [string]>("SELECT COUNT(*) AS n, COUNT(DISTINCT reviewer) AS reviewers FROM review_clips WHERE lang = ?").get(def.code)!;
        const sel = (name: keyof Route, opts: string[]) =>
          `<select name="${name}"><option value="">Automatic (${h(String(route[name]))})</option>${opts.map((o) => `<option value="${o}"${(pinned as any)[name] === o ? " selected" : ""}>${o}</option>`).join("")}</select>`;
        const base = config.publicBaseUrl.replace(/\/$/, "");
        return `<section class="panel" id="lang-${def.code}"><header class="panel-h"><div><h2>${h(def.name)} <span class="muted">${h(def.native)}</span></h2><p class="panel-sub">${badge(TONE[s.status], STATUS_LABEL[s.status])} ${h(def.notes)}</p></div></header><div class="panel-b stack">
<div><p class="field-l">Why this status</p><ul class="prose small">${s.reasons.map((x) => `<li>${h(x)}</li>`).join("")}</ul></div>
<div><p class="field-l">Route</p><ul class="prose small">${route.reasons.map((x) => `<li>${h(x)}</li>`).join("")}</ul>
<form method="post" action="/admin/languages/${def.code}/route" class="form"><div class="form-row">${field("Realtime calls", sel("pipeline", ["live", "cascade"]))}${field("Hearing", sel("stt", ["gemini", "gemini-transcribe", "elevenlabs", "openai-compatible"]))}${field("Thinking", sel("llm", ["native", "pivot"]))}${field("Voice", sel("tts", ["gemini", "openai-compatible"]))}</div><div class="form-foot"><button class="btn btn-quiet btn-sm">Pin route</button></div></form></div>
<div><p class="field-l">Measurements</p>${
          ev.length
            ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>When</th><th>What</th><th>Provider</th><th>Result</th><th>n</th><th>Source</th></tr></thead><tbody>${ev
                .map((e) => `<tr><td>${h(e.created_at.slice(0, 10))}</td><td>${h(e.capability)} ${h(e.metric)}</td><td>${h(e.provider)}</td><td class="num">${e.metric === "latency_ms" ? Math.round(e.value) + " ms" : (e.value * (e.metric === "mos" ? 1 : 100)).toFixed(e.metric === "mos" ? 1 : 1) + (e.metric === "mos" ? "/5" : "%")}</td><td class="num">${e.n}</td><td>${h(e.source)}</td></tr>`)
                .join("")}</tbody></table></div>`
            : `<p class="muted small">None yet. Run <code>bun run lang-eval ${def.code}</code> on a machine with your API keys.</p>`
        }</div>
<div><p class="field-l">Native-speaker reviews</p><p class="prose small">${rev.tts.n} voice ratings (${rev.tts.natural?.toFixed(1) ?? "–"}/5 natural, ${rev.tts.clear?.toFixed(1) ?? "–"}/5 clear) · ${rev.reply.n} reply ratings (${rev.reply.natural?.toFixed(1) ?? "–"}/5) · ${rev.phrase.n} phrase checks (${rev.phrase.wrong ?? 0} marked wrong) · ${clips.n} recorded clips from ${clips.reviewers} people. Fixed phrases: ${PACKS[def.code]!.reviewed ? "reviewed" : "<b>not yet reviewed</b>"}.</p>
${links
  .filter((l) => !l.revoked)
  .map(
    (l) =>
      `<div class="linkrow"><div><p class="field-l">${h(l.label || "Review link")}</p><p class="field-h">Created ${h(l.created_at.slice(0, 10))}</p></div>${copyField(`${base}/review/${l.token}`)}<form method="post" action="/admin/review-links/${l.token}/revoke"><button class="btn btn-quiet btn-sm">Revoke</button></form></div>`,
  )
  .join("")}
<form method="post" action="/admin/languages/${def.code}/review-link" class="form"><div class="form-row" style="align-items:end">${field("New review link for", `<input name="label" maxlength="60" placeholder="e.g. Kigali hotel staff, Nov 2026">`)}<div><button class="btn btn-sm">Create link</button></div></div></form></div>
${
  corrections.length
    ? `<div><p class="field-l">Suggested wording</p><div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Item</th><th>Now</th><th>Suggested</th><th>By</th><th></th></tr></thead><tbody>${corrections
        .map(
          (x) =>
            `<tr><td>${h(x.item_kind)}<br><span class="muted">${h(x.item_key)}</span></td><td>${h(x.item_text)}</td><td><b>${h(x.correction)}</b></td><td>${h(x.reviewer)}</td><td>${
              x.item_kind === "phrase"
                ? `<form method="post" action="/admin/languages/${def.code}/phrase"><input type="hidden" name="key" value="${h(x.item_key)}"><input type="hidden" name="text" value="${h(x.correction)}"><button class="btn btn-quiet btn-sm">Use this</button></form>`
                : ""
            }</td></tr>`,
        )
        .join("")}</tbody></table></div></div>`
    : ""
}
</div></section>`;
      })
      .join("");

    const body = `${pageHead("Languages", "What Simu Desk can honestly offer in each language, how each is routed, and the evidence behind it.")}
<div class="stack">${panel("Capability matrix", matrix, { flush: false })}${details}</div>`;
    return c.html(adminLayout({ title: "Languages", active: "languages", body }));
  });

  r.post("/admin/languages/:code/route", async (c) => {
    const code = c.req.param("code");
    if (!language(code)) return go(c, "/admin/languages", { err: "Unknown language." });
    const f = await c.req.parseBody();
    const pick = <T extends string>(v: unknown, ok: T[]) => (ok.includes(String(v) as T) ? (String(v) as T) : undefined);
    saveRoute(code, {
      pipeline: pick(f.pipeline, ["live", "cascade"]),
      stt: pick(f.stt, ["gemini", "gemini-transcribe", "elevenlabs", "openai-compatible"]),
      llm: pick(f.llm, ["native", "pivot"]),
      tts: pick(f.tts, ["gemini", "openai-compatible"]),
    });
    return go(c, `/admin/languages#lang-${code}`, { msg: `${languageName(code)} route saved.` });
  });

  r.post("/admin/languages/:code/review-link", async (c) => {
    const code = c.req.param("code");
    if (!hasPack(code)) return go(c, "/admin/languages", { err: "That language has no phrase pack to review." });
    const f = await c.req.parseBody();
    const token = randomBytes(12).toString("base64url");
    db.query("INSERT INTO review_links (token, lang, label, created_at) VALUES (?, ?, ?, ?)").run(token, code, String(f.label ?? "").slice(0, 60), nowIso());
    return go(c, `/admin/languages#lang-${code}`, { msg: "Review link created. Send it to native speakers." });
  });

  r.post("/admin/review-links/:token/revoke", (c) => {
    const row = db.query<ReviewLink, [string]>("SELECT * FROM review_links WHERE token = ?").get(c.req.param("token"));
    db.query("UPDATE review_links SET revoked = 1 WHERE token = ?").run(c.req.param("token"));
    return go(c, `/admin/languages${row ? `#lang-${row.lang}` : ""}`, { msg: "Link revoked." });
  });

  r.post("/admin/languages/:code/phrase", async (c) => {
    const code = c.req.param("code");
    const f = await c.req.parseBody();
    const key = String(f.key ?? "") as PhraseKey;
    if (!hasPack(code) || !(key in PACKS[code]!.text)) return go(c, "/admin/languages", { err: "Unknown phrase." });
    const text = String(f.text ?? "").trim().slice(0, 400);
    // Placeholders must survive, or a greeting would lose the lodge name.
    const need = [...PACKS[code]!.text[key].matchAll(/\{(\w+)\}/g)].map((m) => m[0]);
    const missing = need.filter((v) => !text.includes(v));
    if (missing.length) return go(c, `/admin/languages#lang-${code}`, { err: `Keep ${missing.join(", ")} in the wording; Simu Desk fills it in.` });
    setSetting(phraseOverrideKey(code, key), text || null);
    return go(c, `/admin/languages#lang-${code}`, { msg: `Now saying: “${phrase(code, key)}”` });
  });
}

/** For tests and the overview: current override text, if any. */
export const phraseOverride = (code: string, key: PhraseKey) => getSetting(phraseOverrideKey(code, key));
