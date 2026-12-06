// Connections: the services Simu Desk runs on, and calendar sync with Booking.com, Airbnb and others.
import { hasGeminiKey } from "../../ai/keys";
import type { Hono } from "hono";
import { config } from "../../config";
import { roomTypes } from "../../repo";
import { escapeHtml as h } from "../../lib/util";
import { sipStatus } from "../../voice/sip/ua";
import { calendarFeeds, conflicts, exportUrl, importedNights, rotateCalendarToken, syncAllFeeds, syncFeed } from "../../integrations/calendar";
import { current, go, hidden } from "../ctx";
import { toolApiPanel, voiceBrainPanel, voiceBrainSheets } from "./voice";
import { lodgeConnectionsPanel, lodgeConnectionsSheets, registerLodgeConnections } from "./connections";
import { shownUrl } from "../../lib/origin";
import { ago, badge, confirmForm, copyField, dateLabel, empty, field, href, icon, input, layout, pageHead, panel, plural, sheet } from "../ui";
import { serverMpesaLodgeId, serverMpesaNote } from "../../payments/payee";

export function registerIntegrations(r: Hono) {
  registerLodgeConnections(r);
  r.get("/dashboard/integrations", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const rooms = roomTypes.forProperty(p.id);
    const feeds = calendarFeeds.forProperty(p.id);
    const clash = conflicts(p.id);
    const sip = sipStatus();
    const mpesaLive = config.mpesa.mode === "daraja" && !!config.mpesa.consumerKey;

    const svc = (logo: string, name: string, what: string, state: string, how: string) =>
      `<div class="int"><span class="int-logo">${logo}</span><div><div class="row-t">${name} ${state}</div><p class="muted small">${what}</p></div>${
        how ? `<details class="more"><summary>${icon("info", 15)}${/Connected|Live|On</.test(state) ? "Details" : "How to connect"}</summary><div class="prose small how">${how}</div></details>` : "<span></span>"
      }</div>`;
    const env = (...names: string[]) => names.map((n) => `<code>${n}</code>`).join(", ");
    const services = [
      svc(
        "AT",
        "Africa's Talking",
        "Phone calls, text messages and your USSD menu.",
        config.at.apiKey ? badge("ok", "Connected") : badge("warn", "Not connected"),
        config.at.apiKey
          ? `<p>Signed in as <b>${h(config.at.username)}</b>${config.at.sandbox ? " (sandbox)" : ""}. The links to paste into Africa's Talking are under <a href="${href("/dashboard/settings", p)}#links">Settings</a>.</p>`
          : `<p>Add ${env("AT_USERNAME", "AT_API_KEY")} to the server settings and restart. Until then, texts are logged under Messages but not sent.</p>`,
      ),
      svc(
        "G",
        "Google Gemini",
        "Turn-by-turn calls, call summaries, and the default voice brain.",
        hasGeminiKey() ? badge("ok", "Connected") : badge("bad", "Missing key"),
        hasGeminiKey() ? "" : `<p>Create a key at Google AI Studio and add it as ${env("GEMINI_API_KEY")}.</p>`,
      ),
      svc(
        "M",
        "M-Pesa (Daraja)",
        "Deposit prompts sent to the guest's phone during the call.",
        mpesaLive ? badge(serverMpesaLodgeId() ? "ok" : "muted", serverMpesaLodgeId() ? `Live, ${h(config.mpesa.environment)}` : "Not used") : badge("info", "Demo mode"),
        `<p>${h(serverMpesaNote())}</p>${
          mpesaLive
            ? ""
            : `<p>Each lodge can connect its own till or paybill under WhatsApp and payments above. For a server that belongs to one lodge, you can instead add ${env("MPESA_MODE=daraja", "MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY")} from that lodge's Safaricom Daraja app.</p>`
        }`,
      ),
      svc(
        icon("volume", 18),
        "Realtime voice",
        "Natural conversation over a SIP line instead of turn by turn.",
        sip?.registered ? badge("ok", "Connected") : sip ? badge("warn", "Not connected") : badge("muted", "Optional"),
        sip?.registered ? `<p>Registered as <b>${h(sip.address)}</b>.</p>` : `<p>Ask Africa's Talking for a SIP login on your number and add ${env("SIP_USERNAME", "SIP_PASSWORD")}. ${sip?.lastError ? `Last error: ${h(sip.lastError)}.` : ""}</p>`,
      ),
      svc(
        "SK",
        "SautiKit",
        "Optional second phone provider, same receptionist.",
        config.sautikit.enabled ? badge("ok", "On") : badge("muted", "Off"),
        config.sautikit.enabled ? "" : `<p>Set ${env("SAUTIKIT_ENABLED=true")} and point your SautiKit number at the voice link in Settings.</p>`,
      ),
    ].join("");

    const roomBlocks = rooms
      .map((rt) => {
        const mine = feeds.filter((f) => f.room_type_id === rt.id);
        const nights = importedNights(rt.id);
        const feedRows = mine
          .map(
            (f) => `<div class="feed"><div><div class="row-t">${h(f.name)} ${f.last_status === "ok" ? badge("ok", "Synced") : f.last_status === "error" ? badge("bad", "Not syncing") : badge("warn", "Waiting")}</div>
<p class="muted small">${f.last_status === "ok" ? `${ago(f.last_synced_at)}, ${plural(f.events, "booking")} covering ${plural(f.nights_blocked, "night")}` : `Last tried ${ago(f.last_synced_at)}`}</p>${f.last_error ? `<p class="small" style="color:var(--clay)">${h(f.last_error)}</p>` : ""}</div>
<div class="feed-a"><form method="post" action="${href(`/dashboard/integrations/feed/${f.id}/sync`, p)}"><button class="btn btn-quiet btn-sm">${icon("refresh", 14)}Sync</button></form>${confirmForm(href(`/dashboard/integrations/feed/${f.id}/delete`, p), "Remove", `Simu Desk will stop following ${f.name}. Nights booked there will open up for phone callers.`, { title: `Stop following ${f.name}?`, confirmLabel: "Stop following" })}</div></div>`,
          )
          .join("");
        return `<div class="cal-room"><div class="cal-room-h"><h3>${h(rt.name)}</h3><span class="muted small">${plural(rt.total_units, "room")}</span></div>
<div class="grid g-2" style="gap:24px">
<div><p class="field-l">${icon("departure", 15, "inl")}Send to Booking.com and Airbnb</p><p class="field-h" style="margin:2px 0 8px">Paste this link into their calendar sync so phone bookings close those nights there.</p>${copyField(shownUrl(exportUrl(p.id, rt.id), c), "Copy link")}</div>
<div><p class="field-l">${icon("arrival", 15, "inl")}Follow their calendars</p><p class="field-h" style="margin:2px 0 8px">Nights booked there are taken off sale for callers.</p>
${feedRows || `<p class="muted small">Not following any calendar yet.</p>`}
<button class="btn btn-quiet btn-sm" style="margin-top:8px" data-open="add-feed-${rt.id}">${icon("plus", 14)}Add a calendar</button></div></div>
${nights.length ? `<p class="muted small" style="margin-top:12px">Taken elsewhere: ${nights.slice(0, 6).map((n) => `${dateLabel(n.date)} (${h(n.sources)})`).join(", ")}${nights.length > 6 ? ` and ${nights.length - 6} more nights` : ""}.</p>` : ""}</div>`;
      })
      .join("");

    const clashPanel = clash.length
      ? panel(
          `${icon("alert", 18)}Double bookings to sort out`,
          `<p class="prose small" style="padding:0 20px 8px">These nights have more guests than rooms, usually because someone booked online and by phone before the calendars synced. Call one of the guests to move them.</p><div class="list">${clash
            .map((x) => `<a class="row g-row" href="${href("/dashboard/calendar", p, { from: x.date, day: x.date })}"><span class="avatar missed">${icon("alert", 16)}</span><span class="row-main"><span class="row-t">${h(x.room.name)}, ${dateLabel(x.date)}</span><span class="row-s">${x.taken} taken for ${plural(x.units, "room")}, including ${h(x.sources)}</span></span></a>`)
            .join("")}</div>`,
          { flush: true, cls: "danger" },
        )
      : "";
    const auto = config.calendar.syncMinutes > 0 ? `Calendars are checked every ${config.calendar.syncMinutes} minutes.` : "Automatic checking is off. Press Sync to update.";

    const body = `${pageHead("Connections", "The services Simu Desk runs on, and the other places you sell rooms.")}
<div class="stack">
${clashPanel}
${await voiceBrainPanel(p)}
${await lodgeConnectionsPanel(p, c)}
${panel(
  "Booking.com, Airbnb and other channels",
  rooms.length
    ? `<div class="cal-intro"><p class="prose small">Works with Booking.com, Airbnb, Expedia/Vrbo, Google Calendar and most booking tools. ${auto} Find their links under <i>Rates &amp; availability → Sync calendars</i> on Booking.com, or <i>Calendar → Availability → Connect to another website</i> on Airbnb.</p>
<div class="cal-acts"><form method="post" action="${href("/dashboard/integrations/sync", p)}"><button class="btn btn-sm"${feeds.length ? "" : " disabled"}>${icon("refresh", 15)}Sync all now</button></form>${confirmForm(href("/dashboard/integrations/rotate", p), "New links", "The old links stop working. You'll need to paste the new ones into Booking.com and Airbnb.", { cls: "btn btn-quiet btn-sm", title: "Make new calendar links?", confirmLabel: "Make new links" })}</div></div>${roomBlocks}`
    : empty("rooms", "Add rooms first", "Each room type gets its own calendar link.", `<a class="btn" href="${href("/dashboard/rooms", p)}">Add rooms</a>`),
  { flush: true, sub: "Keep every channel in step so no night is sold twice." },
)}
${panel("Services", `<div>${services}</div>`, { flush: true, sub: "Changed in the server settings by whoever installed Simu Desk." })}
${toolApiPanel(p, shownUrl(config.publicBaseUrl, c))}
</div>`;
    const after = rooms
      .map((rt) =>
        sheet(
          `add-feed-${rt.id}`,
          `Follow a calendar for ${h(rt.name)}`,
          `<form method="post" action="${href("/dashboard/integrations/feed", p)}" class="form">${hidden("room", rt.id)}
${field("Calendar link", input("url", "", 'required type="url" inputmode="url" placeholder="https://admin.booking.com/hotel/hoteladmin/ical.html?t=…"'), "The export or iCal link from Booking.com, Airbnb or your booking tool. It usually ends in .ics.")}
${field("Name", input("name", "", 'placeholder="Booking.com"'), "Optional. Shown on the calendar so you know where a booking came from.")}
<div class="form-foot"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn">Connect and sync</button></div></form>`,
        ),
      )
      .join("") + voiceBrainSheets(p) + (await lodgeConnectionsSheets(p));
    return c.html(layout({ title: "Connections", p, active: "integrations", body, after }));
  });

  const back = (c: any, p: any, flash: { msg?: string; err?: string } = {}) => go(c, p, "/dashboard/integrations", flash);

  r.post("/dashboard/integrations/feed", async (c) => {
    const p = current(c);
    const f = await c.req.parseBody();
    const room = roomTypes.byId(Number(f.room));
    if (!p || !room || room.property_id !== p.id) return back(c, p, { err: "Room type not found." });
    try {
      const feed = calendarFeeds.add(room.id, String(f.name ?? ""), String(f.url ?? ""));
      const res = await syncFeed(feed.id);
      return back(
        c,
        p,
        res.ok
          ? { msg: `${feed.name} connected to ${room.name}: ${plural(res.events, "booking")}, ${plural(res.nights, "night")} taken off sale.` }
          : { err: `${feed.name} added, but the first sync failed: ${res.error}` },
      );
    } catch (e) {
      return back(c, p, { err: e instanceof Error ? e.message : String(e) });
    }
  });

  r.post("/dashboard/integrations/feed/:id/sync", async (c) => {
    const p = current(c);
    const feed = calendarFeeds.byId(Number(c.req.param("id")));
    if (!p || !feed || feed.property_id !== p.id) return back(c, p);
    const res = await syncFeed(feed.id);
    return back(c, p, res.ok ? { msg: `${feed.name} synced: ${plural(res.events, "booking")}, ${plural(res.nights, "night")}.` } : { err: `${feed.name}: ${res.error}` });
  });

  r.post("/dashboard/integrations/feed/:id/delete", (c) => {
    const p = current(c);
    const feed = calendarFeeds.byId(Number(c.req.param("id")));
    if (p && feed && feed.property_id === p.id) calendarFeeds.remove(feed.id);
    return back(c, p, feed ? { msg: `Stopped following ${feed.name}.` } : {});
  });

  r.post("/dashboard/integrations/sync", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const rs = await syncAllFeeds(p.id);
    const bad = rs.filter((x) => !x.ok).length;
    return back(c, p, bad ? { err: `${rs.length - bad} of ${rs.length} calendars synced. ${bad} failed, see below.` } : { msg: `All ${plural(rs.length, "calendar")} synced.` });
  });

  r.post("/dashboard/integrations/rotate", (c) => {
    const p = current(c);
    if (p) rotateCalendarToken(p.id);
    return back(c, p, { msg: "New links made. Replace the old ones on Booking.com and Airbnb." });
  });
}
