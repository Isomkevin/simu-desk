// Write actions for the lodge, rooms, FAQs and missed-call settings. Paths and field names are unchanged from
// earlier versions; pages pass `_to` to say where to come back to, and only the fields a form sends are saved.
import type { Hono } from "hono";
import type { Property } from "../../db";
import { faqs, properties, roomTypes } from "../../repo";
import { db } from "../../db";
import { normalizePhone, slugify } from "../../lib/util";
import { sendSms } from "../../channels/sms";
import { forwardingSms } from "../../callbacks";
import { bookingsCount } from "../data";
import { current, go, safeTo } from "../ctx";
import { approvals, normalizeMapLink, type Approvals } from "../../rules";

type Body = Record<string, unknown>;
const TEXT_FIELDS = ["name", "location", "owner_name", "checkin_time", "checkout_time", "description", "directions"] as const;

/** Builds a property patch from only the fields present in the form. Checkboxes named in `_bools` are 0 when unticked. */
export function propertyPatch(f: Body): Partial<Property> {
  const patch: Record<string, string | number> = {};
  for (const k of TEXT_FIELDS) if (k in f) patch[k] = String(f[k] ?? "").trim();
  if ("name" in patch && !patch.name) delete patch.name;
  if ("at_number" in f) patch.at_number = normalizePhone(String(f.at_number ?? ""));
  if ("owner_phone" in f) patch.owner_phone = normalizePhone(String(f.owner_phone ?? ""));
  if ("deposit_percent" in f) patch.deposit_percent = Math.max(0, Math.min(100, Math.round(Number(f.deposit_percent) || 0)));
  if ("ring_seconds" in f) patch.ring_seconds = Math.max(5, Math.min(30, Number(f.ring_seconds || 20)));
  const bools = "_bools" in f ? String(f._bools).split(",") : [];
  // Legacy full lodge form (no _bools) always carried the AI checkbox.
  if (!("_bools" in f) && "description" in f && "directions" in f && "name" in f) bools.push("ai_enabled");
  for (const k of ["ai_enabled", "forwarding_enabled", "auto_callback"]) if (bools.includes(k) || k in f) patch[k] = f[k] ? 1 : 0;
  return patch as Partial<Property>;
}

export function registerForms(r: Hono) {
  r.post("/dashboard/settings/property", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const patch = propertyPatch(f);
    let err = "";
    if ("map_link" in f) {
      const m = normalizeMapLink(String(f.map_link ?? ""));
      if ("link" in m) patch.map_link = m.link;
      else err = `Saved, except the map pin: ${m.error}`;
    }
    properties.update(p.id, patch);
    return go(c, properties.byId(p.id), safeTo(f._to, "/dashboard/settings"), err ? { err } : { msg: String(f._msg ?? "Saved.") });
  });

  // Lodge rules: the cancellation policy and what needs the owner's OK (src/rules.ts).
  r.post("/dashboard/settings/rules", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const one = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(String(v) as T) ? (String(v) as T) : d);
    const now = approvals(p);
    const next: Approvals = {
      book: one(f.book, ["auto", "owner"] as const, now.book),
      change: one(f.change, ["auto", "owner"] as const, now.change),
      cancel: one(f.cancel, ["auto", "owner"] as const, now.cancel),
      refund: one(f.refund, ["policy", "owner"] as const, now.refund),
    };
    properties.update(p.id, { approvals: JSON.stringify(next), ...("cancellation_policy" in f ? { cancellation_policy: String(f.cancellation_policy ?? "").trim().slice(0, 1200) } : {}) });
    return go(c, p, safeTo(f._to, "/dashboard/receptionist#rules"), { msg: "Rules saved. The receptionist follows them from now on." });
  });

  r.post("/dashboard/settings/missed", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    properties.update(p.id, {
      forwarding_enabled: f.forwarding_enabled ? 1 : 0,
      auto_callback: f.auto_callback ? 1 : 0,
      ring_seconds: Math.max(5, Math.min(30, Number(f.ring_seconds || 20))),
    });
    return go(c, p, safeTo(f._to, "/dashboard/receptionist#missed"), { msg: "Missed-call settings saved." });
  });

  r.post("/dashboard/settings/missed/sms", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody().catch(() => ({}) as Body);
    const to = safeTo(f._to, "/dashboard/receptionist#missed");
    if (!p.owner_phone || !p.at_number) return go(c, p, to, { err: "Add your phone number and the Simu Desk number first." });
    await sendSms(p.owner_phone, forwardingSms(p), p.id, "setup");
    return go(c, p, to, { msg: `Codes texted to ${p.owner_phone}.` });
  });

  r.post("/dashboard/settings/new", async (c) => {
    const f = await c.req.parseBody();
    const name = String(f.name ?? "").trim() || "New Lodge";
    let slug = slugify(name);
    while (properties.bySlug(slug)) slug += "-2";
    properties.create({
      name,
      slug,
      at_number: normalizePhone(String(f.at_number ?? "")),
      owner_name: String(f.owner_name ?? ""),
      owner_phone: normalizePhone(String(f.owner_phone ?? "")),
      location: String(f.location ?? ""),
      description: "",
      directions: "",
      checkin_time: "14:00",
      checkout_time: "10:00",
      deposit_percent: 30,
      currency: "KES",
      ai_enabled: 1,
    });
    return go(c, properties.bySlug(slug), "/dashboard/setup", { msg: `${name} created. Work through the checklist to go live.` });
  });

  const roomFields = (f: Body) => ({
    name: String(f.name ?? "Room").trim() || "Room",
    description: String(f.description ?? "").trim(),
    capacity: Math.max(1, Math.round(Number(f.capacity ?? 2)) || 1),
    price_per_night: Math.max(0, Math.round(Number(f.price_per_night ?? 0)) || 0),
    total_units: Math.max(1, Math.round(Number(f.total_units ?? 1)) || 1),
  });

  r.post("/dashboard/settings/room", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const fields = roomFields(f);
    roomTypes.create({ property_id: p.id, ...fields });
    return go(c, p, safeTo(f._to, "/dashboard/rooms"), { msg: `${fields.name} added. The receptionist can offer it now.` });
  });
  r.post("/dashboard/settings/room/:id", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const room = roomTypes.byId(Number(c.req.param("id")));
    if (!room || room.property_id !== p.id) return go(c, p, "/dashboard/rooms", { err: "Room type not found." });
    roomTypes.update(room.id, roomFields(f));
    return go(c, p, safeTo(f._to, "/dashboard/rooms"), { msg: `${String(f.name ?? room.name)} saved.` });
  });
  r.post("/dashboard/settings/room/:id/delete", (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const room = roomTypes.byId(Number(c.req.param("id")));
    if (!room || room.property_id !== p.id) return go(c, p, "/dashboard/rooms", { err: "Room type not found." });
    if (bookingsCount(room.id) > 0) return go(c, p, "/dashboard/rooms", { err: `${room.name} has bookings, so it can't be removed. Set its rooms to closed instead.` });
    db.query("DELETE FROM inventory_blocks WHERE room_type_id = ?").run(room.id);
    roomTypes.remove(room.id);
    return go(c, p, "/dashboard/rooms", { msg: `${room.name} removed.` });
  });

  r.post("/dashboard/settings/faq", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const q = String(f.question ?? "").trim();
    const a = String(f.answer ?? "").trim();
    if (!q || !a) return go(c, p, safeTo(f._to, "/dashboard/knowledge"), { err: "Add both the question and the answer." });
    faqs.create(p.id, q, a);
    return go(c, p, safeTo(f._to, "/dashboard/knowledge"), { msg: "Answer added. The receptionist uses it from the next call." });
  });
  r.post("/dashboard/settings/faq/:id", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    const f = await c.req.parseBody();
    const q = String(f.question ?? "").trim();
    const a = String(f.answer ?? "").trim();
    if (!q || !a) return go(c, p, "/dashboard/knowledge", { err: "Add both the question and the answer." });
    db.query("UPDATE faqs SET question = ?, answer = ? WHERE id = ? AND property_id = ?").run(q, a, Number(c.req.param("id")), p.id);
    return go(c, p, "/dashboard/knowledge#faqs", { msg: "Answer saved." });
  });
  r.post("/dashboard/settings/faq/:id/delete", async (c) => {
    const p = current(c);
    if (!p) return c.redirect("/dashboard");
    db.query("DELETE FROM faqs WHERE id = ? AND property_id = ?").run(Number(c.req.param("id")), p.id);
    return go(c, p, "/dashboard/knowledge#faqs", { msg: "Answer removed." });
  });
}
