// Which language the lodge's own people see: the dashboard, alerts, call summaries and the owner's USSD menu.
// Each lodge picks one (Settings → Language); a phone or computer can pick another for itself (the language menu
// in the sidebar), kept in a cookie. Guests are unaffected: they're answered in their own language.
import type { Context, Next } from "hono";
import type { Property } from "../db";
import { getSetting, setSetting } from "../governance";
import { properties } from "../repo";
import { CATALOGS, isUiLang, localizeDates, lookup, type Lang } from "./catalog";
import { translateHtml } from "./html";

const KEY = (pid: number) => `owner_lang:${pid}`;

/** The lodge's language for its owner and staff (English until chosen). */
export function ownerLang(p: Pick<Property, "id">): Lang {
  const v = getSetting(KEY(p.id));
  return isUiLang(v) ? v : "en";
}
export function setOwnerLang(pid: number, lang: Lang) {
  setSetting(KEY(pid), lang === "en" ? null : lang);
}

export const LANG_COOKIE = "sd_lang";

/** The language for this request: the device's own choice, else the lodge's. */
export function uiLang(c: Context, p: Pick<Property, "id"> | null): Lang {
  const cookie = /(?:^|;\s*)sd_lang=(\w+)/.exec(c.req.header("cookie") ?? "")?.[1];
  if (isUiLang(cookie)) return cookie;
  return p ? ownerLang(p) : "en";
}

/** Texts the page's own script shows (toasts, the softphone): sent with each translated page. */
export const CLIENT_STRINGS = [
  "Copied",
  "Copied.",
  "Call ended",
  "Call ended.",
  "Calling ",
  "Collapse sidebar",
  "Expand sidebar",
  "Connected",
  "Could not answer: ",
  "Could not change notifications: ",
  "Could not get a phone session.",
  "Could not start the call: ",
  "Could not start the phone.",
  "Enter a full phone number, e.g. 0712 345 678.",
  "Incoming call from ",
  "Incoming…",
  "No device gets notifications yet.",
  "Notifications are off for this device.",
  "Notifications are on for this device.",
  "Notifications were not allowed.",
  "On a call",
  "Ready. Calls go out from your lodge number.",
  "The phone is not ready. Check your internet connection.",
  "The phone session expired. Press Call to reconnect.",
  "Mute",
  "Unmute",
  "Saved",
  "Saving…",
  "Connecting…",
  "Thinking…",
  "Something went wrong. Try again.",
];

function clientDictionary(lang: Lang, extra: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of [...CLIENT_STRINGS, ...extra]) {
    const t = lookup(lang, s.trim());
    if (t !== null) out[s] = s.endsWith(" ") && !t.endsWith(" ") ? `${t} ` : t;
  }
  return out;
}

/**
 * Hono middleware for the lodge dashboard: translate HTML pages into the owner's language after they're rendered,
 * with the page script's own strings (and this request's toast message) alongside.
 */
export async function translateDashboard(c: Context, next: Next) {
  await next();
  // Registered for "/dashboard" and "/dashboard/*", which can both match: translate once.
  if (!(c.res.headers.get("content-type") ?? "").includes("text/html") || c.res.headers.has("content-language")) return;
  const slug = c.req.query("p");
  const p = (slug && properties.bySlug(slug)) || properties.all()[0] || null;
  const lang = uiLang(c, p);
  if (lang === "en" || !CATALOGS[lang as Exclude<Lang, "en">]) return;
  const html = await c.res.text();
  const flash = ["msg", "err"].map((k) => c.req.query(k)).filter((x): x is string => !!x);
  const dict = clientDictionary(lang, flash);
  const boot = `<script>window.SD_T=${JSON.stringify(dict).replace(/</g, "\\u003c")};window.SD_TR=function(s){if(s==null)return s;var t=window.SD_T;if(t[s])return t[s];for(var k in t){if(k.slice(-1)===' '&&s.indexOf(k)===0)return t[k]+s.slice(k.length)}return s};</script>`;
  const out = translateHtml(html, lang).replace("</head>", `${boot}</head>`);
  const headers = new Headers(c.res.headers);
  headers.delete("content-length");
  headers.set("content-language", lang);
  c.res = new Response(out, { status: c.res.status, headers });
}

/**
 * An alert or summary for the owner, in their language. Messages are written in English as a few sentences
 * ("Simu Desk: NEW BOOKING …. Deposit requested by M-Pesa."); each sentence is looked up on its own, so optional
 * sentences don't need their own translations. A sentence that isn't in the catalogue stays in English.
 */
export function ownerText(lang: Lang, message: string): string {
  if (lang === "en") return message;
  const m = /^(Simu Desk(?: [^:]{0,40})?:\s*)([\s\S]*)$/.exec(message);
  const head = m ? m[1]!.trim().replace(/:$/, "") : "";
  const rest = (m ? m[2]! : message).trim();
  const headT = head ? `${lookup(lang, head) ?? head}: ` : "";
  // The body is looked up whole, then sentence by sentence (lookup does both).
  return headT + (lookup(lang, rest) ?? localizeDates(lang, rest));
}
