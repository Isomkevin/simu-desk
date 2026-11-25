// Request helpers shared by the dashboard pages.
import type { Property } from "../db";
import { properties, roomTypes } from "../repo";
import { escapeHtml as h, money } from "../lib/util";

/** The lodge being viewed (?p=slug), defaulting to the first one. */
export function current(c: any): Property | null {
  const slug = c.req.query("p");
  return (slug && properties.bySlug(slug)) || properties.all()[0] || null;
}

/** Only follow redirect targets inside the dashboard. */
export function safeTo(raw: unknown, fallback: string): string {
  const s = String(raw ?? "");
  return /^\/dashboard(\/[\w\-/]*)?(\?[\w=&%.\-]*)?(#[\w-]+)?$/.test(s) ? s : fallback;
}

/** Redirect to a dashboard page (keeping the lodge) with an optional toast message. */
export function go(c: any, p: Property | null, path: string, flash: { msg?: string; err?: string } = {}) {
  const u = new URL(path, "http://local");
  if (p) u.searchParams.set("p", p.slug);
  if (flash.msg) u.searchParams.set("msg", flash.msg);
  if (flash.err) u.searchParams.set("err", flash.err);
  return c.redirect(u.pathname + u.search + u.hash);
}

export const roomName = (id: number) => roomTypes.byId(id)?.name ?? "Room";
export const kes = (p: Property, n: number) => money(n, p.currency);
export const hidden = (name: string, value: unknown) => `<input type="hidden" name="${name}" value="${h(value)}">`;
