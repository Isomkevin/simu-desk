// The pop-up shown when calls had to move off a used-up AI key: on the owner's dashboard for the lodge's own keys,
// in the admin panel for the server's keys. Automatic switches come with Cancel; with automatic switching off the
// pop-up asks first.
import type { Hono } from "hono";
import { keySwitches, type KeySwitch, type Scope } from "../ai/keys";
import { escapeHtml as h } from "../lib/util";

const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

function body(s: KeySwitch, who: "owner" | "operator"): { title: string; text: string; yes: string; no: string } {
  const fallback = who === "owner" ? "calls go to you or become messages" : "calls on every lodge go to the owners or become messages";
  if (s.state === "pending")
    return {
      title: `Switch to ${s.to_label}?`,
      text: `${s.from_label} has run out (${lower(s.reason)}). Automatic switching is off, so ${fallback} until you decide. Switch calls to ${s.to_label}?`,
      yes: "Switch",
      no: "Not now",
    };
  return {
    title: `Switched to ${s.to_label}`,
    text: `${s.from_label} has run out (${lower(s.reason)}), so calls are now answered with ${s.to_label}. Cancel if you'd rather not use it: ${fallback} until ${s.from_label} is back.`,
    yes: "OK",
    no: "Cancel switch",
  };
}

/** The pop-up for the newest notice (opens by itself), or "". `base` is where the buttons post, with its query. */
export function keySwitchDialog(scope: Scope, propertyId: number | null, base: (id: number, action: string) => string): string {
  const notices = keySwitches.notices(scope, propertyId);
  const s = notices[0];
  if (!s) return "";
  const t = body(s, scope === "lodge" ? "owner" : "operator");
  const more = notices.length > 1 ? `<p class="muted small">${notices.length - 1} more after this one.</p>` : "";
  const yesAction = s.state === "pending" ? "approve" : "ok";
  return `<dialog class="confirm keyswitch" id="keyswitch-dlg" data-autoshow aria-labelledby="keyswitch-t"><div class="ks-box">
<p class="ks-kicker">${s.state === "pending" ? "An AI key has run out" : "AI key switched"}</p>
<h2 id="keyswitch-t">${h(t.title)}</h2><p>${h(t.text)}</p>${more}
<div class="confirm-a"><form method="post" action="${base(s.id, "cancel")}"><button class="btn btn-quiet">${t.no}</button></form>
<form method="post" action="${base(s.id, yesAction)}"><button class="btn">${t.yes}</button></form></div></div></dialog>`;
}

/** POST <prefix>/:id/(ok|approve|cancel). `allowed` checks the notice belongs to whoever is signed in. */
export function registerKeySwitchRoutes(r: Hono, prefix: string, allowed: (c: any, s: KeySwitch) => boolean, back: (c: any, msg: string) => Response | Promise<Response>) {
  r.post(`${prefix}/:id/:action`, (c) => {
    const s = keySwitches.byId(Number(c.req.param("id")));
    const action = c.req.param("action");
    if (!s || !allowed(c, s)) return back(c, "");
    if (action === "ok") keySwitches.acknowledge(s.id);
    else if (action === "approve") keySwitches.approve(s.id);
    else if (action === "cancel") keySwitches.cancel(s.id);
    else return back(c, "");
    const msg =
      action === "approve"
        ? `Calls now use ${s.to_label}.`
        : action === "cancel"
          ? `${s.to_label} won't be used while ${s.from_label} is out.`
          : "";
    return back(c, msg);
  });
}
