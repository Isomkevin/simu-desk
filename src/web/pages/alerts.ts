// Settings → Phone alerts: owner alerts by SMS (default), or as free notifications on the installed dashboard app
// with SMS as the safety net (src/notify/owner.ts). The page script (SCRIPT in ui.ts) turns this device on or off.
import type { Hono } from "hono";
import type { Property } from "../../db";
import { properties } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import { current, go, hidden } from "../ctx";
import { field, href, icon } from "../ui";
import { ownerAlertMode, pushSubscriptions, pushToOwner } from "../../notify/owner";
import { allowedEndpoint, vapidKeys } from "../../notify/webpush";

export async function alertsPanelBody(p: Property): Promise<string> {
  const mode = ownerAlertMode(p);
  const devices = pushSubscriptions.count(p.id);
  const opt = (v: string, label: string) => `<option value="${v}"${v === mode ? " selected" : ""}>${label}</option>`;
  let key = "";
  try {
    key = (await vapidKeys()).publicKey;
  } catch {
    // No key, no notifications: the SMS choice still works.
  }
  return `<form method="post" action="${href("/dashboard/settings/alerts", p)}" class="form">${hidden("_to", "/dashboard/settings#alerts")}
${field(
  "Send my alerts",
  `<select name="owner_alerts">${opt("sms", "By SMS (works on any phone)")}${opt("app", "As phone notifications, SMS if they can't reach me")}${opt("both", "Both")}</select>`,
  "New bookings, deposits paid, guests to call back and call summaries. Notifications are free; SMS costs a few shillings each. Notifications need data: if your phone is often offline, keep SMS or choose Both.",
)}<button class="btn btn-quiet btn-sm">Save</button></form>
<div class="push-dev" data-push data-push-key="${h(key)}" data-push-sub="${h(href("/dashboard/push/subscribe", p))}" data-push-unsub="${h(href("/dashboard/push/unsubscribe", p))}">
<p class="field-l" style="margin-top:16px">This device</p>
<p class="field-h" data-push-state>${devices ? `${devices} device${devices === 1 ? "" : "s"} get notifications.` : "No device gets notifications yet."}</p>
<div class="install-a">
<button type="button" class="btn btn-sm" data-push-on hidden${key ? "" : " disabled"}>${icon("bell", 15)}Turn on notifications here</button>
<button type="button" class="btn btn-quiet btn-sm" data-push-off hidden>Turn off here</button>
</div>
<p class="field-h" data-push-unsupported hidden>This browser can't show notifications. On iPhone, add Simu Desk to the home screen first, then open it from there.</p>
<p class="field-h" data-push-blocked hidden>Notifications are blocked for this site. Allow them in the browser's site settings.</p>
</div>
${devices ? `<form method="post" action="${href("/dashboard/push/test", p)}" style="margin-top:10px"><button class="btn btn-quiet btn-sm">${icon("send", 14)}Send a test notification</button></form>` : ""}`;
}

export function registerAlerts(r: Hono) {
  r.post("/dashboard/settings/alerts", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const owner_alerts = f.owner_alerts === "app" || f.owner_alerts === "both" ? f.owner_alerts : "sms";
    properties.update(p.id, { owner_alerts });
    const devices = pushSubscriptions.count(p.id);
    const msg =
      owner_alerts === "sms"
        ? "Alerts go by SMS."
        : devices
          ? owner_alerts === "app"
            ? "Alerts go as phone notifications, with SMS when no device takes them."
            : "Alerts go as phone notifications and SMS."
          : "Saved. Turn on notifications on your phone below; until then alerts still go by SMS.";
    return go(c, p, "/dashboard/settings#alerts", { msg });
  });

  r.post("/dashboard/push/subscribe", async (c) => {
    const p = current(c);
    if (!p) return c.json({ ok: false }, 404);
    const b: any = await c.req.json().catch(() => null);
    const endpoint = String(b?.endpoint ?? "");
    const p256dh = String(b?.keys?.p256dh ?? "");
    const auth = String(b?.keys?.auth ?? "");
    if (!allowedEndpoint(endpoint) || endpoint.length > 1000 || !/^[\w-]{80,100}$/.test(p256dh) || !/^[\w-]{16,32}$/.test(auth))
      return c.json({ ok: false, error: "That doesn't look like a browser notification subscription." }, 400);
    pushSubscriptions.save(p.id, { endpoint, p256dh, auth }, String(b?.device ?? "").replace(/[^\w .,()/-]/g, ""));
    return c.json({ ok: true, devices: pushSubscriptions.count(p.id) });
  });

  r.post("/dashboard/push/unsubscribe", async (c) => {
    const p = current(c);
    if (!p) return c.json({ ok: false }, 404);
    const b: any = await c.req.json().catch(() => null);
    pushSubscriptions.remove(p.id, String(b?.endpoint ?? ""));
    return c.json({ ok: true, devices: pushSubscriptions.count(p.id) });
  });

  r.post("/dashboard/push/test", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const sent = await pushToOwner(p, { title: "Simu Desk", body: "Test: notifications work on this device. New bookings and call-backs will show up like this." });
    return go(c, p, "/dashboard/settings#alerts", sent ? { msg: `Test sent to ${sent} device${sent === 1 ? "" : "s"}.` } : { err: "No device took the test. Turn notifications on again on your phone." });
  });
}
