// Owner dashboard: routes for every page. Pages live in ./pages, the design system in ./ui.ts.
import { registerKeySwitchRoutes } from "./keyswitch";
import { Hono } from "hono";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { db } from "../db";
import { LOGO_SVG } from "./brand";
import { current, go } from "./ctx";
import { requestSoftphoneToken } from "../voice/softphone";
import { registerToday } from "./pages/today";
import { registerBookings } from "./pages/bookings";
import { registerCalendar } from "./pages/calendar";
import { registerCalls } from "./pages/calls";
import { registerMessages } from "./pages/messages";
import { registerRooms } from "./pages/rooms";
import { registerKnowledge } from "./pages/knowledge";
import { registerReceptionist } from "./pages/receptionist";
import { registerConsole } from "./pages/console";
import { registerIntegrations } from "./pages/integrations";
import { registerVoice } from "./pages/voice";
import { registerSpend } from "./pages/spend";
import { registerAgentCall } from "./pages/agentcall";
import { registerLanguages } from "./pages/languages";
import { registerSettings } from "./pages/settings";
import { registerAlerts } from "./pages/alerts";
import { registerForms } from "./pages/forms";
import { registerRequests } from "./pages/requests";
import { registerSimulator } from "./pages/simulator";

export const dashboardRoutes = new Hono();

dashboardRoutes.get("/", (c) => c.redirect("/dashboard"));
dashboardRoutes.get("/logo.svg", (c) => c.body(LOGO_SVG, 200, { "Content-Type": "image/svg+xml" }));

const FONT = readFileSync(join(import.meta.dir, "assets", "bricolage.woff2"));
dashboardRoutes.get("/assets/bricolage.woff2", () =>
  new Response(FONT, { headers: { "Content-Type": "font/woff2", "Cache-Control": "public, max-age=31536000, immutable" } }),
);

/** A cheap fingerprint of everything the dashboard shows; pages poll it and refresh in place when it changes. */
dashboardRoutes.get("/api/state", (c) => {
  const p = current(c);
  if (!p) return c.json({});
  const sig = db
    .query<Record<string, string | number>, any>(
      `SELECT (SELECT group_concat(id||status||payment_status||updated_at) FROM bookings WHERE property_id = $p) AS b,
              (SELECT group_concat(id||length(transcript)||status||length(summary)) FROM calls WHERE property_id = $p) AS c,
              (SELECT count(*)||max(id) FROM messages WHERE property_id = $p) AS m,
              (SELECT group_concat(id||status) FROM callbacks WHERE property_id = $p) AS r,
              (SELECT group_concat(id||status) FROM owner_tasks WHERE property_id = $p) AS t,
              (SELECT count(*)||max(id) FROM calls WHERE property_id = $p AND is_test = 1) AS s,
              (SELECT group_concat(room_type_id||date||units_closed) FROM inventory_blocks WHERE room_type_id IN (SELECT id FROM room_types WHERE property_id = $p)) AS x,
              (SELECT ai_enabled FROM properties WHERE id = $p) AS a,
              (SELECT group_concat(id||state||seen) FROM key_switches WHERE scope = 'lodge' AND property_id = $p) AS k`,
    )
    .get({ p: p.id });
  return c.json(sig);
});

// Dashboard phone: a short-lived Africa's Talking browser-calling token (the API key stays on the server).
dashboardRoutes.get("/dashboard/softphone/token", async (c) => {
  const p = current(c);
  if (!p) return c.json({ error: "No lodge yet." }, 400);
  try {
    return c.json(await requestSoftphoneToken(p));
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : String(e) }, 502);
  }
});

registerForms(dashboardRoutes);
// Key-switch pop-up buttons (the lodge's own keys only).
registerKeySwitchRoutes(
  dashboardRoutes,
  "/dashboard/keys/switch",
  (c, s) => s.scope === "lodge" && s.property_id === current(c)?.id,
  (c, msg) => {
    const p = current(c);
    let back = "/dashboard";
    try {
      const ref = new URL(c.req.header("referer") ?? "");
      if (ref.pathname.startsWith("/dashboard")) back = ref.pathname;
    } catch {}
    return go(c, p, back, msg ? { msg } : {});
  },
);
registerToday(dashboardRoutes);
registerRequests(dashboardRoutes);
registerSimulator(dashboardRoutes);
registerBookings(dashboardRoutes);
registerCalendar(dashboardRoutes);
registerCalls(dashboardRoutes);
registerMessages(dashboardRoutes);
registerRooms(dashboardRoutes);
registerKnowledge(dashboardRoutes);
registerReceptionist(dashboardRoutes);
registerConsole(dashboardRoutes);
registerIntegrations(dashboardRoutes);
registerVoice(dashboardRoutes);
registerSpend(dashboardRoutes);
registerAgentCall(dashboardRoutes);
registerLanguages(dashboardRoutes);
registerSettings(dashboardRoutes);
registerAlerts(dashboardRoutes);
