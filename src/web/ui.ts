// Simu Desk design system: tokens, icons, components and the app shell for the owner dashboard.
// Server-rendered HTML with a small progressive-enhancement script — no client framework, works on slow phones.
import type { Property } from "../db";
import { properties } from "../repo";
import { config } from "../config";
import { escapeHtml as h, prettyDate } from "../lib/util";
import { LOGO_SVG } from "./brand";
import { sipStatus } from "../voice/sip/ua";

// ── Icons: one consistent 24px stroke set, drawn for Simu Desk ──
const ICONS: Record<string, string> = {
  today: '<path d="M4 10.5 12 4l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z"/>',
  bookings: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  calls: '<path d="M6.6 3.5h2.6l1.4 4.1-2 1.6a12 12 0 0 0 6.2 6.2l1.6-2 4.1 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/>',
  messages: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/>',
  rooms: '<path d="M3 18V8.5M21 18v-5a3 3 0 0 0-3-3h-7v6"/><path d="M3 15h18"/><circle cx="7" cy="11.5" r="1.8"/>',
  receptionist: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="2.5" y="13" width="4" height="6" rx="1.5"/><rect x="17.5" y="13" width="4" height="6" rx="1.5"/><path d="M19.5 19c0 1.5-2 2.5-5.5 2.5"/>',
  knowledge: '<path d="M4 4.5h6a2 2 0 0 1 2 2V20a1.5 1.5 0 0 0-1.5-1.5H4z"/><path d="M20 4.5h-6a2 2 0 0 0-2 2V20a1.5 1.5 0 0 1 1.5-1.5H20z"/>',
  console: '<path d="M5 5h14a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 17h-8l-4.5 3.5V17H5a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 5 5z"/><path d="m9 9.5 2 1.5-2 1.5M13 12.5h2.5"/>',
  integrations: '<path d="M9 7V3.5M15 7V3.5"/><path d="M6.5 7h11v4a5.5 5.5 0 0 1-11 0z"/><path d="M12 16.5v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  setup: '<path d="M4 20 14.5 9.5"/><path d="m13 4 1 2.5L16.5 7.5 14 8.5l-1 2.5-1-2.5-2.5-1L12 6.5zM18.5 12l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>',
  more: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  check: '<path d="m4.5 12.5 5 5 10-11"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  left: '<path d="m14.5 5-7 7 7 7"/>',
  right: '<path d="m9.5 5 7 7-7 7"/>',
  alert: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.8v.3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="1.8"/><path d="M15.5 8.5V5.8A1.8 1.8 0 0 0 13.7 4H5.8A1.8 1.8 0 0 0 4 5.8v7.9a1.8 1.8 0 0 0 1.8 1.8h2.7"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 0 1-13 5.1M4.5 12a7.5 7.5 0 0 1 13-5.1"/><path d="M17.5 3.5v3.4h-3.4M6.5 20.5v-3.4h3.4"/>',
  incoming: '<path d="M6.6 3.5h2.6l1.4 4.1-2 1.6a12 12 0 0 0 6.2 6.2l1.6-2 4.1 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/><path d="M20.5 3.5 15 9M15 5v4h4"/>',
  outgoing: '<path d="M6.6 3.5h2.6l1.4 4.1-2 1.6a12 12 0 0 0 6.2 6.2l1.6-2 4.1 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/><path d="M15 9l5.5-5.5M16.5 3.5h4v4"/>',
  missed: '<path d="M6.6 3.5h2.6l1.4 4.1-2 1.6a12 12 0 0 0 6.2 6.2l1.6-2 4.1 1.4v2.6a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2z"/><path d="m15 3.5 5 5M20 3.5l-5 5"/>',
  wallet: '<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="4" y="8" width="16.5" height="11.5" rx="2"/><path d="M16 13.8h.3"/>',
  user: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/>',
  door: '<path d="M5 20.5h14M7 20.5V4.5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16"/><path d="M14 12.5h.3"/>',
  arrival: '<path d="M10 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4"/><path d="M20 12H10M14 8l-4 4 4 4"/>',
  departure: '<path d="M10 4.5H6a1.5 1.5 0 0 0-1.5 1.5v12A1.5 1.5 0 0 0 6 19.5h4"/><path d="M10 12h10M16 8l4 4-4 4"/>',
  send: '<path d="M4 12 20 4l-5 16-3-6.5z"/><path d="m12 13.5 8-9.5"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  edit: '<path d="M4.5 19.5 5.5 15 15.8 4.7a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L9 18.5z"/><path d="M13.5 7l3.5 3.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1-1"/>',
  sparkle: '<path d="M12 3.5 13.8 9 19.5 10.5 13.8 12 12 17.5 10.2 12 4.5 10.5 10.2 9z"/><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  power: '<path d="M12 3.5v8"/><path d="M7 6.5a7.5 7.5 0 1 0 10 0"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  keypad: '<circle cx="7" cy="6" r="1.2"/><circle cx="12" cy="6" r="1.2"/><circle cx="17" cy="6" r="1.2"/><circle cx="7" cy="11" r="1.2"/><circle cx="12" cy="11" r="1.2"/><circle cx="17" cy="11" r="1.2"/><circle cx="7" cy="16" r="1.2"/><circle cx="12" cy="16" r="1.2"/><circle cx="17" cy="16" r="1.2"/><circle cx="12" cy="21" r="1.2"/>',
  spend: '<circle cx="12" cy="12" r="8.5"/><path d="M14.6 9.2c-.5-.9-1.5-1.4-2.6-1.4-1.5 0-2.6.8-2.6 2s1.1 1.7 2.6 2 2.6.8 2.6 2-1.1 2-2.6 2c-1.2 0-2.2-.6-2.7-1.5M12 6.3v1.5m0 8.4v1.5"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
  up: '<path d="m6 14.5 6-6 6 6"/>',
  down: '<path d="m6 9.5 6 6 6-6"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  external: '<path d="M13.5 4.5h6v6M19.5 4.5 11 13"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  filter: '<path d="M4 5.5h16l-6.2 7.3V19l-3.6 1.5v-7.7z"/>',
};

export function icon(name: string, size = 18, cls = ""): string {
  return `<svg class="i ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ""}</svg>`;
}

// ── Formatting ──
const tz = () => config.timezone;
/** "14:32" today, "Yesterday 09:10", "Mon 24 Nov, 18:02". */
export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return h(iso);
  const day = (x: Date) => x.toLocaleDateString("en-CA", { timeZone: tz() });
  const time = d.toLocaleTimeString("en-GB", { timeZone: tz(), hour: "2-digit", minute: "2-digit" });
  const now = new Date();
  if (day(d) === day(now)) return time;
  if (day(d) === day(new Date(now.getTime() - 86_400_000))) return `Yesterday ${time}`;
  return `${d.toLocaleDateString("en-GB", { timeZone: tz(), weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}
export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return when(iso);
}
export const duration = (s: number | null | undefined) =>
  s == null ? "" : s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
export const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
export const dateLabel = (d: string) => prettyDate(d);
/** Phone numbers grouped for reading: +254 712 345 678. */
export function phone(n: string | null | undefined): string {
  if (!n) return "Unknown number";
  const m = /^\+(254)(\d{3})(\d{3})(\d{3})$/.exec(n);
  return m ? `+${m[1]} ${m[2]} ${m[3]} ${m[4]}` : n;
}
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

// ── Components ──
export type Tone = "ok" | "warn" | "bad" | "info" | "muted" | "brand";
export const badge = (tone: Tone, text: string, ic?: string) =>
  `<span class="badge ${tone}">${ic ? icon(ic, 13) : ""}${h(text)}</span>`;

export const BOOKING_STATUS: Record<string, [Tone, string]> = {
  held: ["warn", "Awaiting confirmation"],
  confirmed: ["ok", "Confirmed"],
  cancelled: ["muted", "Cancelled"],
  expired: ["muted", "Hold lapsed"],
};
export const PAYMENT_STATUS: Record<string, [Tone, string]> = {
  none: ["muted", "No deposit"],
  pending: ["warn", "Deposit requested"],
  paid: ["ok", "Deposit paid"],
  demo_paid: ["info", "Deposit paid (demo)"],
  failed: ["bad", "Deposit failed"],
};
export const bookingBadge = (s: string) => badge(...(BOOKING_STATUS[s] ?? (["muted", s] as [Tone, string])));
export const paymentBadge = (s: string) => badge(...(PAYMENT_STATUS[s] ?? (["muted", s] as [Tone, string])));

export const SOURCE_LABEL: Record<string, string> = {
  phone: "Phone call",
  web: "Test console",
  owner: "Added by you",
  ussd: "USSD",
};
export const sourceLabel = (s: string) => SOURCE_LABEL[s] ?? s.charAt(0).toUpperCase() + s.slice(1);

export function pageHead(title: string, sub = "", actions = ""): string {
  return `<div class="ph"><div><h1>${h(title)}</h1>${sub ? `<p class="ph-sub">${sub}</p>` : ""}</div>${actions ? `<div class="ph-actions">${actions}</div>` : ""}</div>`;
}

export function panel(title: string, body: string, opts: { action?: string; flush?: boolean; id?: string; cls?: string; sub?: string } = {}): string {
  return `<section class="panel ${opts.cls ?? ""}"${opts.id ? ` id="${opts.id}"` : ""}>${
    title ? `<header class="panel-h"><div><h2>${title}</h2>${opts.sub ? `<p class="panel-sub">${opts.sub}</p>` : ""}</div>${opts.action ?? ""}</header>` : ""
  }<div class="${opts.flush ? "panel-flush" : "panel-b"}">${body}</div></section>`;
}

export function empty(ic: string, title: string, text = "", action = ""): string {
  return `<div class="empty">${icon(ic, 28)}<p class="empty-t">${h(title)}</p>${text ? `<p class="empty-d">${text}</p>` : ""}${action}</div>`;
}

export function field(label: string, control: string, hint = "", cls = ""): string {
  return `<label class="field ${cls}"><span class="field-l">${label}</span>${control}${hint ? `<span class="field-h">${hint}</span>` : ""}</label>`;
}
export const input = (name: string, value: unknown = "", attrs = "") =>
  `<input name="${name}" value="${h(value ?? "")}" ${attrs}>`;
export const textarea = (name: string, value: unknown = "", attrs = "") =>
  `<textarea name="${name}" ${attrs}>${h(value ?? "")}</textarea>`;
export function toggle(name: string, on: boolean, label: string, hint = ""): string {
  return `<label class="tgl"><input type="checkbox" name="${name}" value="1" ${on ? "checked" : ""}><span class="tgl-ui" aria-hidden="true"></span><span><span class="tgl-l">${label}</span>${hint ? `<span class="field-h">${hint}</span>` : ""}</span></label>`;
}

/** A POST form that asks before it does something hard to undo. */
export function confirmForm(action: string, button: string, message: string, opts: { cls?: string; title?: string; confirmLabel?: string; extra?: string } = {}): string {
  return `<form method="post" action="${action}" data-confirm="${h(message)}" data-confirm-title="${h(opts.title ?? "Are you sure?")}" data-confirm-label="${h(opts.confirmLabel ?? "Yes, continue")}">${opts.extra ?? ""}<button class="${opts.cls ?? "btn btn-danger btn-sm"}">${button}</button></form>`;
}

/** Side sheet on desktop, bottom sheet on phones. Opened by any element with data-open="<id>". */
export function sheet(id: string, title: string, body: string, opts: { sub?: string; wide?: boolean } = {}): string {
  return `<dialog class="sheet${opts.wide ? " wide" : ""}" id="${id}" aria-labelledby="${id}-t"><div class="sheet-in">
<header class="sheet-h"><div><h2 id="${id}-t">${title}</h2>${opts.sub ? `<p class="panel-sub">${opts.sub}</p>` : ""}</div><button class="btn-icon" data-close aria-label="Close">${icon("x", 20)}</button></header>
<div class="sheet-b">${body}</div></div></dialog>`;
}

/** A call button: uses the dashboard phone when it's available, the device's dialler otherwise. */
export const dialLink = (number: string, label: string, cls = "btn btn-sm", size = 15) =>
  `<a class="${cls}" href="tel:${h(number)}" data-dial="${h(number)}">${icon("calls", size)}${label}</a>`;

export const copyField = (value: string, label = "Copy") =>
  `<div class="copy"><input readonly value="${h(value)}" aria-label="${h(label)}"><button type="button" class="btn btn-quiet btn-sm" data-copy="${h(value)}">${icon("copy", 15)}<span>${h(label)}</span></button></div>`;

/** Search box + status chips that filter a server-rendered list in place. */
export function filterBar(listId: string, placeholder: string, chips: [string, string, number?][] = [], current = ""): string {
  return `<div class="fbar"><label class="search">${icon("search", 16)}<input type="search" placeholder="${h(placeholder)}" data-filter="${listId}" aria-label="${h(placeholder)}"><kbd>/</kbd></label>${
    chips.length
      ? `<div class="chips" role="group" aria-label="Filter">${chips
          .map(
            ([v, label, n]) =>
              `<button type="button" class="chip${v === current ? " on" : ""}" data-chip="${listId}" data-value="${h(v)}" aria-pressed="${v === current}">${h(label)}${n != null ? `<span>${n}</span>` : ""}</button>`,
          )
          .join("")}</div>`
      : ""
  }</div>`;
}

// ── App shell ──
export interface NavItem {
  key: string;
  href: string;
  label: string;
  icon: string;
}
export const NAV: { group: string; items: NavItem[] }[] = [
  {
    group: "Front desk",
    items: [
      { key: "today", href: "/dashboard", label: "Today", icon: "today" },
      { key: "bookings", href: "/dashboard/bookings", label: "Bookings", icon: "bookings" },
      { key: "calendar", href: "/dashboard/calendar", label: "Calendar", icon: "calendar" },
      { key: "calls", href: "/dashboard/calls", label: "Calls", icon: "calls" },
      { key: "messages", href: "/dashboard/messages", label: "Messages", icon: "messages" },
    ],
  },
  {
    group: "Receptionist",
    items: [
      { key: "receptionist", href: "/dashboard/receptionist", label: "Receptionist", icon: "receptionist" },
      { key: "knowledge", href: "/dashboard/knowledge", label: "What it knows", icon: "knowledge" },
      { key: "console", href: "/dashboard/console", label: "Try it out", icon: "console" },
      { key: "spend", href: "/dashboard/spend", label: "Usage", icon: "spend" },
    ],
  },
  {
    group: "Lodge",
    items: [
      { key: "rooms", href: "/dashboard/rooms", label: "Rooms & rates", icon: "rooms" },
      { key: "integrations", href: "/dashboard/integrations", label: "Connections", icon: "integrations" },
      { key: "settings", href: "/dashboard/settings", label: "Settings", icon: "settings" },
      { key: "setup", href: "/dashboard/setup", label: "Go-live checklist", icon: "setup" },
    ],
  },
];
const MOBILE_TABS = ["today", "bookings", "calendar", "calls"];

export const qs = (p: Property | null, extra: Record<string, string | number | undefined> = {}) => {
  const params = new URLSearchParams();
  if (p) params.set("p", p.slug);
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== "") params.set(k, String(v));
  const s = params.toString();
  return s ? `?${s}` : "";
};
export const href = (path: string, p: Property | null, extra: Record<string, string | number | undefined> = {}) => `${path}${qs(p, extra)}`;

function receptionistChip(p: Property): string {
  const sip = sipStatus();
  const voice = sip?.registered ? "Realtime voice" : "Step-by-step voice";
  return p.ai_enabled
    ? `<a class="status on" href="${href("/dashboard/receptionist", p)}" title="${voice}"><span class="dot"></span><span><b>Answering calls</b><small>${voice}</small></span></a>`
    : `<a class="status off" href="${href("/dashboard/receptionist", p)}"><span class="dot"></span><span><b>Receptionist paused</b><small>Calls go to ${h(p.owner_name || "you")}</small></span></a>`;
}

export interface LayoutOpts {
  title: string;
  p: Property | null;
  active: string;
  body: string;
  live?: boolean;
  /** Extra markup after <main> (sheets/dialogs). */
  after?: string;
}

export function layout(o: LayoutOpts): string {
  const { p } = o;
  const all = properties.all();
  const navLink = (it: NavItem, cls = "nav-a") =>
    `<a class="${cls}${it.key === o.active ? " on" : ""}" href="${href(it.href, p)}"${it.key === o.active ? ' aria-current="page"' : ""}>${icon(it.icon, 19)}<span>${it.label}</span></a>`;
  const side = NAV.map((g) => `<div class="nav-g"><p class="nav-gl">${g.group}</p>${g.items.map((it) => navLink(it)).join("")}</div>`).join("");
  const flat = NAV.flatMap((g) => g.items);
  const tabs = MOBILE_TABS.map((k) => navLink(flat.find((x) => x.key === k)!, "tab")).join("");
  const moreActive = !MOBILE_TABS.includes(o.active);
  const moreSheet = sheet(
    "more",
    "Menu",
    `<nav class="more-nav">${NAV.map((g) => `<p class="nav-gl">${g.group}</p>${g.items.filter((it) => !MOBILE_TABS.includes(it.key)).map((it) => navLink(it)).join("")}`).join("")}</nav>`,
  );
  const lodge = p
    ? all.length > 1
      ? `<label class="lodge-switch"><span class="sr">Lodge</span><select onchange="location.href=location.pathname+'?p='+this.value">${all
          .map((x) => `<option value="${h(x.slug)}"${x.id === p.id ? " selected" : ""}>${h(x.name)}</option>`)
          .join("")}</select></label>`
      : `<p class="lodge-name">${h(p.name)}</p>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0E5A43"><title>${h(o.title)} · Simu Desk</title><link rel="icon" href="/logo.svg">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Simu Desk"><meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="preload" href="/assets/bricolage.woff2" as="font" type="font/woff2" crossorigin><style>${CSS}</style></head>
<body${o.live ? ` data-live="${h(`/api/state${qs(p)}`)}"` : ""}${p ? ` data-phone="${h(`/dashboard/softphone/token${qs(p)}`)}"` : ""}>
<a class="skip" href="#main">Skip to content</a>
<div class="app">
<aside class="side" aria-label="Main navigation">
 <a class="brand" href="${href("/dashboard", p)}">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></a>
 ${lodge}
 ${p ? receptionistChip(p) : ""}
 <nav>${side}</nav>
</aside>
<div class="col">
 <header class="top">
  <a class="brand" href="${href("/dashboard", p)}">${LOGO_SVG.replace("<svg", '<svg width="28" height="28"')}<span>${p ? h(p.name) : "Simu Desk"}</span></a>
  ${p ? receptionistChip(p) : ""}
 </header>
 <main id="main" tabindex="-1">${o.body}</main>
</div>
</div>
<nav class="tabs" aria-label="Main">${tabs}<button class="tab${moreActive ? " on" : ""}" data-open="more" aria-label="More pages">${icon("more", 19)}<span>More</span></button></nav>
${moreSheet}
<dialog class="confirm" id="confirm-dlg" aria-labelledby="confirm-t"><form method="dialog"><h2 id="confirm-t"></h2><p id="confirm-m"></p>
<div class="confirm-a"><button class="btn btn-quiet" value="no">Keep it</button><button class="btn btn-danger-solid" value="yes" id="confirm-yes">Yes</button></div></form></dialog>
<div class="toasts" id="toasts" role="status" aria-live="polite"></div>
${p ? PHONE_UI(p) : ""}
<div id="after">${o.after ?? ""}</div>
<script>${SCRIPT}</script>
</body></html>`;
}

// ── Operator admin panel (/admin) ──
const ADMIN_NAV = [
  { key: "overview", href: "/admin", label: "Overview", icon: "today" },
  { key: "usage", href: "/admin/usage", label: "Usage log", icon: "calls" },
  { key: "settings", href: "/admin/settings", label: "Server settings", icon: "settings" },
];
export function adminLayout(o: { title: string; active: string; body: string }): string {
  const nav = ADMIN_NAV.map(
    (it) => `<a class="nav-a${it.key === o.active ? " on" : ""}" href="${it.href}"${it.key === o.active ? ' aria-current="page"' : ""}>${icon(it.icon, 19)}<span>${it.label}</span></a>`,
  ).join("");
  const tabs = ADMIN_NAV.map((it) => `<a class="tab${it.key === o.active ? " on" : ""}" href="${it.href}">${icon(it.icon, 19)}<span>${it.label.split(" ")[0]}</span></a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0E5A43"><meta name="robots" content="noindex"><title>${h(o.title)} · Simu Desk admin</title><link rel="icon" href="/logo.svg">
<link rel="preload" href="/assets/bricolage.woff2" as="font" type="font/woff2" crossorigin><style>${CSS}</style></head>
<body><a class="skip" href="#main">Skip to content</a>
<div class="app">
<aside class="side" aria-label="Admin navigation">
 <a class="brand" href="/admin">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></a>
 <p class="lodge-name">Operator admin</p>
 <nav><div class="nav-g">${nav}</div><div class="nav-g"><p class="nav-gl">Lodges</p><a class="nav-a" href="/dashboard">${icon("door", 19)}<span>Lodge dashboard</span></a></div></nav>
</aside>
<div class="col">
 <header class="top"><a class="brand" href="/admin">${LOGO_SVG.replace("<svg", '<svg width="28" height="28"')}<span>Admin</span></a></header>
 <main id="main" tabindex="-1">${o.body}</main>
</div></div>
<nav class="tabs admin-tabs" aria-label="Admin">${tabs}</nav>
<dialog class="confirm" id="confirm-dlg" aria-labelledby="confirm-t"><form method="dialog"><h2 id="confirm-t"></h2><p id="confirm-m"></p>
<div class="confirm-a"><button class="btn btn-quiet" value="no">Keep it</button><button class="btn btn-danger-solid" value="yes" id="confirm-yes">Yes</button></div></form></dialog>
<div class="toasts" id="toasts" role="status" aria-live="polite"></div>
<script>${SCRIPT}</script>
</body></html>`;
}

// ── Dashboard phone (Africa's Talking browser client) ──
function PHONE_UI(p: Property): string {
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"];
  return `<button class="fab" type="button" data-open="phone" aria-label="Open the phone" id="sp-fab">${icon("calls", 18)}<span>Phone</span></button>
${sheet(
  "phone",
  "Phone",
  `<div class="sp">
<p class="sp-status" id="sp-status" role="status">Calls go out from ${h(p.at_number || "your lodge number")}.</p>
<label class="sr" for="sp-num">Number to call</label>
<input id="sp-num" class="sp-num" type="tel" inputmode="tel" autocomplete="off" placeholder="0712 345 678" value="">
<p class="sp-timer" id="sp-timer" aria-live="off"></p>
<div class="sp-keys">${keys.map((k) => `<button type="button" class="sp-key" data-key="${k}">${k}</button>`).join("")}</div>
<div class="sp-actions">
 <button type="button" class="btn sp-call" id="sp-call">${icon("calls", 18)}Call</button>
 <button type="button" class="btn sp-answer" id="sp-answer" hidden>${icon("incoming", 18)}Answer</button>
 <button type="button" class="btn btn-quiet" id="sp-mute" hidden>Mute</button>
 <button type="button" class="btn btn-danger-solid" id="sp-hangup" hidden>${icon("x", 18)}Hang up</button>
</div>
<p class="field-h" style="text-align:center;margin-top:14px">Uses your microphone and Africa's Talking's browser calling. Guests see ${h(p.at_number || "the lodge number")}. You can close this panel during a call.</p>
</div>`,
  { sub: "Call guests back from the lodge number" },
)}
<script>${PHONE_SCRIPT}</script>`;
}

const PHONE_SCRIPT = `
(()=>{
const tokenUrl=document.body.dataset.phone;if(!tokenUrl)return;
const $=id=>document.getElementById(id);
const P={client:null,init:null,ready:false,pending:null,timer:null,t0:0,muted:false,state:'idle'};
function status(t,tone){const s=$('sp-status');s.textContent=t;s.dataset.tone=tone||''}
function setState(st){P.state=st;$('sp-call').hidden=st!=='idle';$('sp-answer').hidden=st!=='incoming';$('sp-hangup').hidden=st==='idle';$('sp-mute').hidden=st!=='incall';
 const f=$('sp-fab');f.classList.toggle('live',st!=='idle');f.querySelector('span').textContent=st==='idle'?'Phone':st==='incoming'?'Incoming…':'On a call';if(st==='idle'){$('sp-timer').textContent='';P.muted=false;$('sp-mute').textContent='Mute'}}
function tick(){clearInterval(P.timer);P.timer=setInterval(()=>{const s=Math.round((Date.now()-P.t0)/1000);$('sp-timer').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0')},1000)}
function load(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s)})}
async function sdk(){if(window.Africastalking)return;try{await load('https://unpkg.com/africastalking-client@1.0.7/build/africastalking.js')}catch(e){try{await load('https://cdn.jsdelivr.net/npm/africastalking-client@1.0.7/build/africastalking.js')}catch(e2){}}if(!window.Africastalking)throw new Error("The Africa's Talking phone library didn't load. Check your internet connection.")}
function init(){if(P.init)return P.init;P.init=(async()=>{status("Connecting to Africa's Talking…");await sdk();
 const r=await fetch(tokenUrl,{cache:'no-store'});const j=await r.json().catch(()=>({}));if(!r.ok||!j.token)throw new Error(j.error||'Could not get a phone session.');
 const c=new window.Africastalking.Client(j.token);P.client=c;
 c.on('ready',()=>{P.ready=true;status('Ready. Calls go out from your lodge number.','ok');if(P.pending){const n=P.pending;P.pending=null;dial(n)}},false);
 c.on('notready',()=>{P.ready=false;status('The phone is not ready. Check your internet connection.','bad')},false);
 c.on('calling',()=>{setState('calling');status('Calling '+(P.number||'')+'…')},false);
 c.on('incomingcall',(x)=>{setState('incoming');status('Incoming call from '+((x&&x.from)||'unknown number'));open()},false);
 c.on('callaccepted',()=>{setState('incall');status('Connected'+(P.number?' to '+P.number:'')+'.','ok');P.t0=Date.now();tick()},false);
 c.on('hangup',(h)=>{clearInterval(P.timer);setState('idle');status('Call ended'+(h&&h.reason?': '+h.reason:'')+'.')},false);
 c.on('offline',()=>{P.client=null;P.init=null;P.ready=false;setState('idle');status('The phone session expired. Press Call to reconnect.','bad')},false);
 c.on('closed',()=>{P.ready=false;status("Disconnected from Africa's Talking.","bad")},false);
})().catch(e=>{P.init=null;status((e&&e.message)||'Could not start the phone.','bad');throw e});return P.init}
function norm(n){n=String(n||'').replace(/[^0-9+]/g,'');if(/^0\\d{9}$/.test(n))n='+254'+n.slice(1);else if(/^254\\d{9}$/.test(n))n='+'+n;return n}
function dial(n){n=norm(n);if(!/^\\+\\d{9,15}$/.test(n)){status('Enter a full phone number, e.g. 0712 345 678.','bad');return}P.number=n;$('sp-num').value=n;
 if(!P.ready){P.pending=n;init().catch(()=>{});return}try{P.client.call(n)}catch(e){status('Could not start the call: '+e.message,'bad')}}
function open(){if(window.simuOpen)window.simuOpen('phone')}
$('sp-fab').addEventListener('click',()=>{if(!P.init)init().catch(()=>{})});
$('sp-call').addEventListener('click',()=>dial($('sp-num').value));
$('sp-num').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();dial($('sp-num').value)}});
$('sp-hangup').addEventListener('click',()=>{try{P.client&&P.client.hangup()}catch(e){}setState('idle');status('Call ended.')});
$('sp-answer').addEventListener('click',()=>{try{P.client.answer()}catch(e){status('Could not answer: '+e.message,'bad')}});
$('sp-mute').addEventListener('click',()=>{try{if(P.muted){P.client.unmuteAudio()}else{P.client.muteAudio()}P.muted=!P.muted;$('sp-mute').textContent=P.muted?'Unmute':'Mute'}catch(e){}});
document.querySelectorAll('.sp-key').forEach(b=>b.addEventListener('click',()=>{const k=b.dataset.key;if(P.state==='incall'){try{P.client.dtmf(k)}catch(e){}}else{$('sp-num').value+=k}}));
document.addEventListener('click',e=>{const a=e.target.closest('[data-dial]');if(!a)return;e.preventDefault();open();dial(a.dataset.dial)});
})();
`;

// ── Tokens and styles ──
export const CSS = `
@font-face{font-family:"Bricolage";src:url(/assets/bricolage.woff2) format("woff2");font-weight:200 800;font-display:swap}
:root{
 --paper:#F2F5F2;--surface:#FFFFFF;--sunk:#E9EEEA;--ink:#14211C;--ink2:#4C5B54;--ink3:#7A8780;--line:#DCE3DE;--line2:#C9D3CC;
 --forest:#0E5A43;--forest-2:#0A4634;--forest-ink:#E6F2EC;--forest-tint:#E3EFE8;
 --acacia:#E0A23A;--acacia-tint:#FBEFD9;--acacia-ink:#7A4E05;
 --lake:#2F6690;--lake-tint:#E2ECF4;--clay:#B4412E;--clay-tint:#F8E4E0;
 --display:"Bricolage",ui-sans-serif,system-ui,sans-serif;
 --body:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
 --r-s:6px;--r-m:10px;--r-l:16px;--shadow:0 1px 2px rgba(20,33,28,.06),0 8px 24px -12px rgba(20,33,28,.18);
 --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;
 --side:252px;--ease:cubic-bezier(.2,.7,.2,1)
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 var(--body);font-feature-settings:"tnum" 1,"cv11" 1;-webkit-font-smoothing:antialiased}
a{color:var(--forest);text-underline-offset:3px}
h1,h2,h3{font-family:var(--display);font-weight:620;letter-spacing:-.012em;margin:0;color:var(--ink)}
h1{font-size:28px;line-height:1.15}h2{font-size:17px;line-height:1.3}h3{font-size:15px}
p{margin:0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
.skip{position:absolute;left:-999px;top:8px;background:var(--ink);color:#fff;padding:8px 12px;border-radius:var(--r-s);z-index:99}.skip:focus{left:8px}
:focus-visible{outline:2px solid var(--forest);outline-offset:2px;border-radius:4px}
.i{flex:none;display:block}
.muted{color:var(--ink3)}.small{font-size:13px}.num{font-variant-numeric:tabular-nums}.nowrap{white-space:nowrap}
.app{display:grid;grid-template-columns:var(--side) 1fr;min-height:100vh}
.col{min-width:0}
main{padding:var(--s6) clamp(16px,4vw,48px) 96px;max-width:1320px;outline:none}

/* Sidebar */
.side{position:sticky;top:0;height:100vh;overflow:auto;padding:20px 14px;display:flex;flex-direction:column;gap:14px;border-right:1px solid var(--line);background:var(--paper)}
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink);font-family:var(--display);font-weight:680;font-size:18px;letter-spacing:-.01em;padding:0 6px}
.brand svg{border-radius:8px;flex:none}
.lodge-name{font-size:13px;color:var(--ink2);padding:0 6px;margin-top:-6px}
.lodge-switch select{width:100%;font-size:13px}
.side nav{display:flex;flex-direction:column;gap:14px}
.nav-g{display:flex;flex-direction:column;gap:2px}
.nav-gl{font-size:12px;color:var(--ink3);padding:0 10px 4px;font-weight:550}
.nav-a{display:flex;align-items:center;gap:11px;padding:8px 10px;border-radius:var(--r-s);color:var(--ink2);text-decoration:none;font-weight:520;transition:background .15s,color .15s}
.nav-a:hover{background:var(--sunk);color:var(--ink)}
.nav-a.on{background:var(--surface);color:var(--forest);box-shadow:inset 0 0 0 1px var(--line);font-weight:620}
.status{display:flex;gap:10px;align-items:center;padding:10px 12px;border-radius:var(--r-m);text-decoration:none;color:var(--ink);border:1px solid var(--line);background:var(--surface)}
.status span:last-child{display:flex;flex-direction:column;line-height:1.25}.status b{font-weight:620;font-size:14px}.status small{font-size:12px;color:var(--ink3)}
.status .dot{width:9px;height:9px;border-radius:50%;flex:none}
.status.on .dot{background:#2BAE73;box-shadow:0 0 0 4px rgba(43,174,115,.18);animation:pulse 2.4s var(--ease) infinite}
.status.off{border-color:#EBC98E;background:var(--acacia-tint)}.status.off .dot{background:var(--acacia)}
@keyframes pulse{50%{box-shadow:0 0 0 7px rgba(43,174,115,0)}}

.top{display:none}
.tabs{display:none}

/* Page header */
.ph{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:var(--s5)}
.ph-sub{color:var(--ink2);margin-top:6px;max-width:68ch}
.ph-actions{display:flex;gap:8px;flex-wrap:wrap}
.back{display:inline-flex;align-items:center;gap:4px;font-size:14px;text-decoration:none;color:var(--ink2);margin-bottom:10px}.back:hover{color:var(--forest)}

/* Panels */
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);min-width:0}
.panel-h{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:16px 20px 0}
.panel-h h2{display:flex;align-items:center;gap:8px}
.panel-sub{color:var(--ink3);font-size:13px;margin-top:2px}
.panel-b{padding:16px 20px 20px}
.panel-flush{padding:8px 0 4px}
.panel.alert{border-color:#EBC98E;background:linear-gradient(var(--acacia-tint),var(--acacia-tint)) top/100% 4px no-repeat,var(--surface)}
.panel.danger{border-color:#E3B3AA;background:linear-gradient(var(--clay),var(--clay)) left/3px 100% no-repeat,var(--surface)}
.stack{display:flex;flex-direction:column;gap:var(--s4)}
.grid{display:grid;gap:var(--s4)}
.g-main{grid-template-columns:minmax(0,1.6fr) minmax(0,1fr)}
.g-2{grid-template-columns:repeat(2,minmax(0,1fr))}
.g-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.link-more{font-size:14px;font-weight:550;text-decoration:none;display:inline-flex;align-items:center;gap:2px;white-space:nowrap}
.link-more:hover{text-decoration:underline}

/* Buttons */
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:38px;padding:0 15px;border-radius:var(--r-s);border:1px solid var(--forest);background:var(--forest);color:#fff;font:600 14px/1 var(--body);text-decoration:none;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s,transform .08s}
.btn:hover{background:var(--forest-2);border-color:var(--forest-2)}
.btn:active{transform:translateY(1px)}
.btn[disabled],.btn.busy{opacity:.55;pointer-events:none}
.btn-quiet{background:var(--surface);color:var(--ink);border-color:var(--line2)}
.btn-quiet:hover{background:var(--sunk);border-color:var(--line2)}
.btn-danger{background:var(--surface);color:var(--clay);border-color:#E3B3AA}.btn-danger:hover{background:var(--clay-tint);border-color:var(--clay)}
.btn-danger-solid{background:var(--clay);border-color:var(--clay);color:#fff}.btn-danger-solid:hover{background:#963423;border-color:#963423}
.btn-sm{min-height:32px;padding:0 11px;font-size:13px}
.btn-block{width:100%}
.btn-icon{display:inline-grid;place-items:center;width:38px;height:38px;border-radius:var(--r-s);border:0;background:transparent;color:var(--ink2);cursor:pointer}
.btn-icon:hover{background:var(--sunk);color:var(--ink)}
form{margin:0}
.inline{display:inline}

/* Badges */
.badge{display:inline-flex;align-items:center;gap:5px;padding:2px 9px;border-radius:999px;font-size:12.5px;font-weight:600;line-height:1.6;white-space:nowrap;background:var(--sunk);color:var(--ink2)}
.badge.ok{background:var(--forest-tint);color:var(--forest)}
.badge.warn{background:var(--acacia-tint);color:var(--acacia-ink)}
.badge.bad{background:var(--clay-tint);color:var(--clay)}
.badge.info{background:var(--lake-tint);color:var(--lake)}
.badge.brand{background:var(--forest);color:#fff}
.badges{display:flex;gap:6px;flex-wrap:wrap}

/* Forms */
.field{display:flex;flex-direction:column;gap:6px;min-width:0}
.field-l{font-size:13.5px;font-weight:600;color:var(--ink)}
.field-h{font-size:12.5px;color:var(--ink3);line-height:1.45}
input,select,textarea{font:inherit;font-size:15px;color:var(--ink);padding:9px 12px;border:1px solid var(--line2);border-radius:var(--r-s);width:100%;background:var(--surface);min-height:40px;transition:border-color .15s,box-shadow .15s}
textarea{resize:vertical;min-height:84px;line-height:1.5}
input:focus,select:focus,textarea:focus{outline:none;border-color:var(--forest);box-shadow:0 0 0 3px rgba(14,90,67,.15)}
input:user-invalid,textarea:user-invalid{border-color:var(--clay)}
input[readonly]{background:var(--sunk);color:var(--ink2)}
.form{display:flex;flex-direction:column;gap:var(--s4)}
.form-row{display:grid;gap:var(--s4);grid-template-columns:repeat(auto-fit,minmax(180px,1fr))}
.form-foot{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;padding-top:4px}
.prefix{display:flex;align-items:stretch}.prefix span{display:grid;place-items:center;padding:0 10px;border:1px solid var(--line2);border-right:0;border-radius:var(--r-s) 0 0 var(--r-s);background:var(--sunk);color:var(--ink2);font-size:14px}.prefix input{border-radius:0 var(--r-s) var(--r-s) 0}
.tgl{display:flex;gap:12px;align-items:flex-start;cursor:pointer}
.tgl input{position:absolute;opacity:0;width:1px;height:1px}
.tgl-ui{flex:none;width:40px;height:24px;border-radius:999px;background:var(--line2);position:relative;transition:background .2s;margin-top:1px}
.tgl-ui:after{content:"";position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.2);transition:transform .2s var(--ease)}
.tgl input:checked+.tgl-ui{background:var(--forest)}.tgl input:checked+.tgl-ui:after{transform:translateX(16px)}
.tgl input:focus-visible+.tgl-ui{outline:2px solid var(--forest);outline-offset:2px}
.tgl-l{display:block;font-weight:600}
.copy{display:flex;gap:8px}.copy input{font-size:13px}

/* Filter bar */
.fbar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:var(--s4)}
.search{position:relative;flex:1 1 260px;max-width:420px;display:flex;align-items:center}
.search .i{position:absolute;left:12px;color:var(--ink3)}
.search input{padding-left:36px;padding-right:36px}
.search kbd{position:absolute;right:10px;font:12px var(--body);color:var(--ink3);border:1px solid var(--line2);border-radius:4px;padding:0 5px}
.chips{display:flex;gap:6px;flex-wrap:wrap}
.chip{display:inline-flex;gap:6px;align-items:center;min-height:34px;padding:0 12px;border-radius:999px;border:1px solid var(--line2);background:var(--surface);color:var(--ink2);font:550 13.5px var(--body);cursor:pointer}
.chip span{font-size:12px;color:var(--ink3)}
.chip:hover{border-color:var(--ink3)}
.chip.on{background:var(--ink);border-color:var(--ink);color:#fff}.chip.on span{color:#C8D2CC}

/* Lists (rows that become cards on phones) */
.list{display:flex;flex-direction:column}
.row{display:grid;align-items:center;gap:12px 20px;padding:14px 20px;border-top:1px solid var(--line);text-decoration:none;color:inherit;position:relative}
.list>.row:first-child{border-top:0}
a.row:hover,.row.click:hover{background:#F8FAF8}
.row-main{min-width:0}
.row-t{font-weight:600;display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.row-s{color:var(--ink3);font-size:13.5px;margin-top:1px}
.row-r{text-align:right}
.row .clip{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.avatar{width:38px;height:38px;border-radius:50%;display:grid;place-items:center;font:650 13px var(--display);background:var(--forest-tint);color:var(--forest);flex:none}
.avatar.call{background:var(--sunk);color:var(--ink2)}
.avatar.missed{background:var(--clay-tint);color:var(--clay)}
.avatar.booked{background:var(--forest-tint);color:var(--forest)}
.avatar.back{background:var(--lake-tint);color:var(--lake)}
.hidden-by-filter{display:none!important}
.list-foot{padding:12px 20px;border-top:1px solid var(--line);font-size:14px}
.no-results{display:none;padding:28px 20px;text-align:center;color:var(--ink3)}
.no-results.show{display:block}

/* Empty states */
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:6px;padding:32px 20px;color:var(--ink3)}
.empty .i{color:var(--line2);margin-bottom:4px}
.empty-t{color:var(--ink);font-weight:620}
.empty-d{max-width:46ch;font-size:14px}
.empty .btn{margin-top:10px}

/* Today */
.hello{display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;margin-bottom:var(--s5)}
.hello h1{font-size:32px}
.hello p{color:var(--ink2);margin-top:6px}
.facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid var(--line);border-radius:var(--r-l);background:var(--surface);margin-bottom:var(--s4)}
.fact{padding:16px 20px;border-left:1px solid var(--line);text-decoration:none;color:inherit}
.fact:first-child{border-left:0}
a.fact:hover{background:#F8FAF8}
.fact-n{font:640 26px/1.1 var(--display);letter-spacing:-.02em}
.fact-n small{font-size:15px;color:var(--ink3);font-weight:500}
.fact-l{font-size:13.5px;color:var(--ink2);margin-top:4px}
.attn{display:flex;flex-direction:column}
.attn-i{display:flex;gap:14px;align-items:flex-start;padding:14px 20px;border-top:1px solid var(--line)}
.attn-i:first-child{border-top:0}
.attn-ic{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;flex:none;background:var(--acacia-tint);color:var(--acacia-ink)}
.attn-ic.bad{background:var(--clay-tint);color:var(--clay)}
.attn-ic.info{background:var(--lake-tint);color:var(--lake)}
.attn-b{flex:1;min-width:0}
.attn-b p{color:var(--ink2);font-size:14px}
.attn-a{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.calm{display:flex;gap:12px;align-items:center;padding:18px 20px;color:var(--ink2)}
.calm .i{color:var(--forest)}

/* The key board: every physical room is a key */
.keys{display:flex;flex-direction:column}
.key-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px 16px;align-items:center;padding:14px 20px;border-top:1px solid var(--line)}
.key-row:first-child{border-top:0}
.key-name{font-weight:620}
.key-meta{font-size:13px;color:var(--ink3)}
.key-set{display:flex;gap:5px;flex-wrap:wrap;justify-content:flex-end}
.key{width:22px;height:30px;border-radius:5px 5px 9px 9px;border:1.5px solid var(--line2);background:var(--surface);position:relative}
.key:before{content:"";position:absolute;left:50%;top:6px;width:6px;height:6px;margin-left:-3px;border-radius:50%;border:1.5px solid currentColor;opacity:.5}
.key.free{color:#AEBBB3;border-color:#B9C5BD}
.key.booked{background:var(--forest);border-color:var(--forest);color:#fff}
.key.held{background:var(--acacia-tint);border-color:var(--acacia);color:var(--acacia-ink)}
.key.closed{background:repeating-linear-gradient(135deg,var(--sunk) 0 4px,#DCE3DE 4px 6px);border-color:var(--line2);color:var(--ink3)}
.key.other{background:var(--lake);border-color:var(--lake);color:#fff}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px;color:var(--ink2);padding:12px 20px;border-top:1px solid var(--line)}
.legend span{display:inline-flex;gap:6px;align-items:center}
.legend i{width:11px;height:14px;border-radius:3px 3px 5px 5px;border:1.5px solid var(--line2);display:block}
.legend i.booked{background:var(--forest);border-color:var(--forest)}.legend i.other{background:var(--lake);border-color:var(--lake)}
.legend i.closed{background:repeating-linear-gradient(135deg,var(--sunk) 0 3px,#DCE3DE 3px 5px)}.legend i.held{background:var(--acacia-tint);border-color:var(--acacia)}

/* Calendar grid */
.cal-nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.cal-range{font:620 16px var(--display);min-width:170px;text-align:center}
.cal-wrap{overflow-x:auto;-webkit-overflow-scrolling:touch;border-radius:0 0 var(--r-l) var(--r-l)}
.cal{border-collapse:separate;border-spacing:0;width:100%;min-width:760px}
.cal th,.cal td{border-top:1px solid var(--line);border-left:1px solid var(--line);padding:0;text-align:center}
.cal thead th{border-top:0;padding:10px 4px;font-weight:550;font-size:12.5px;color:var(--ink2);background:var(--surface)}
.cal thead th b{display:block;font:640 17px var(--display);color:var(--ink)}
.cal thead th.today b{color:#fff;background:var(--forest);border-radius:999px;width:30px;height:30px;line-height:30px;margin:2px auto 0}
.cal thead th.wkend{background:#F8FAF8}
.cal .rt{position:sticky;left:0;z-index:2;background:var(--surface);text-align:left;padding:10px 14px;border-left:0;min-width:150px;max-width:190px}
.cal .rt b{display:block;font-weight:620;font-size:14px}.cal .rt small{color:var(--ink3);font-size:12px}
.cell{text-decoration:none;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:100%;min-height:64px;border:0;background:transparent;font:inherit;cursor:pointer;color:var(--ink);padding:6px 2px}
.cell:hover{background:#F3F7F4}
.cell .fr{font:640 15px var(--display)}
.cell .of{font-size:11px;color:var(--ink3)}
.cell .pips{display:flex;gap:2px;justify-content:center;flex-wrap:wrap;max-width:60px}
.cell .pips i{width:7px;height:9px;border-radius:2px 2px 3px 3px;border:1px solid var(--line2);display:block}
.cell .pips i.booked{background:var(--forest);border-color:var(--forest)}.cell .pips i.other{background:var(--lake);border-color:var(--lake)}.cell .pips i.closed{background:var(--line2)}.cell .pips i.held{background:var(--acacia)}
.cell.full{background:var(--sunk)}.cell.full .fr{color:var(--ink3)}
.cell.over{background:var(--clay-tint)}.cell.over .fr{color:var(--clay)}
.cell.sel{box-shadow:inset 0 0 0 2px var(--forest)}
.cal td.wkend .cell:not(.full):not(.over){background:#FAFBFA}
.day-h{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}

/* Transcript */
.convo{display:flex;flex-direction:column;gap:14px;padding:20px}
.msg{display:flex;gap:10px;max-width:78%}
.msg .who{font-size:12px;color:var(--ink3);margin-bottom:3px;display:flex;gap:6px}
.msg .bubble{padding:10px 14px;border-radius:14px;white-space:pre-wrap;line-height:1.5}
.msg.guest .bubble{background:var(--sunk);border-top-left-radius:4px}
.msg.agent{margin-left:auto;flex-direction:row-reverse;text-align:left}
.msg.agent .bubble{background:var(--forest);color:#F2FAF6;border-top-right-radius:4px}
.msg.agent .who{justify-content:flex-end}
.msg .avatar{width:30px;height:30px;font-size:11px;margin-top:18px}
.msg.agent .avatar{background:var(--forest-tint)}
.sys summary{cursor:pointer;list-style:none}.sys summary::-webkit-details-marker{display:none}.sys[open]{border-radius:var(--r-m);text-align:left}.sys code{display:block;margin-top:6px;background:transparent;white-space:pre-wrap;font-size:11.5px}
.sys{overflow-wrap:anywhere;align-self:center;font-size:12.5px;color:var(--ink3);background:var(--paper);border:1px dashed var(--line2);border-radius:999px;padding:3px 12px;max-width:90%;text-align:center}
mark{background:#FCE7A9;color:inherit;border-radius:2px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:10px 16px;font-size:14px}
.kv dt{color:var(--ink3)}.kv dd{margin:0;font-weight:550;min-width:0;overflow-wrap:anywhere}

/* Console */
.chatbox{display:flex;flex-direction:column;height:min(620px,calc(100vh - 260px));min-height:420px}
.chatlog{flex:1;overflow:auto;display:flex;flex-direction:column;gap:12px;padding:20px;background:#FAFBFA;border-bottom:1px solid var(--line)}
.composer{display:flex;gap:8px;padding:12px}
.typing{display:inline-flex;gap:4px;padding:12px 14px}.typing i{width:6px;height:6px;border-radius:50%;background:var(--ink3);animation:blink 1.2s infinite}.typing i:nth-child(2){animation-delay:.2s}.typing i:nth-child(3){animation-delay:.4s}
@keyframes blink{50%{opacity:.25}}
.scen{display:flex;flex-direction:column;gap:6px}
.scen button{text-align:left;border:1px solid var(--line);background:var(--surface);border-radius:var(--r-m);padding:10px 12px;font:inherit;font-size:14px;cursor:pointer;color:var(--ink)}
.scen button:hover{border-color:var(--forest);background:#F8FBF9}
.scen button small{display:block;color:var(--ink3);font-size:12px}

/* Checklist / readiness */
.meter{height:8px;border-radius:999px;background:var(--sunk);overflow:hidden}.meter i{display:block;height:100%;background:var(--forest);border-radius:999px;transition:width .6s var(--ease)}
.steps{display:flex;flex-direction:column}
.step{display:flex;gap:14px;padding:16px 20px;border-top:1px solid var(--line);align-items:flex-start}
.step:first-child{border-top:0}
.step-ic{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;flex:none;border:1.5px solid var(--line2);color:var(--ink3);font:640 13px var(--display)}
.step.done .step-ic{background:var(--forest);border-color:var(--forest);color:#fff}
.step.warn .step-ic{background:var(--acacia-tint);border-color:var(--acacia);color:var(--acacia-ink)}
.step-b{flex:1;min-width:0}.step-b p{color:var(--ink2);font-size:14px;margin-top:2px}
.step-b .btn{margin-top:10px}
.codes{display:grid;gap:8px}
.code-r{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r-m)}
.code-r b{font-weight:600;font-size:14px}.code-r code{font:600 15px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.02em;color:var(--forest)}
code{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--sunk);padding:1px 6px;border-radius:4px;overflow-wrap:anywhere}
.note{display:flex;gap:10px;padding:12px 14px;border-radius:var(--r-m);background:var(--lake-tint);color:#1F4A6B;font-size:14px}
.note.warn{background:var(--acacia-tint);color:var(--acacia-ink)}
.note .i{margin-top:2px}
.prose{color:var(--ink2);font-size:14.5px;max-width:70ch}
.prose p+p{margin-top:8px}
.tabsbar{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:var(--s5);overflow-x:auto}
.tabsbar a{padding:10px 14px;text-decoration:none;color:var(--ink2);font-weight:550;border-bottom:2px solid transparent;white-space:nowrap}
.tabsbar a.on{color:var(--forest);border-color:var(--forest)}
.room-card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:16px;padding:18px 20px;border-top:1px solid var(--line)}
.room-card:first-child{border-top:0}
.price{font:640 22px var(--display);letter-spacing:-.01em}.price small{font:500 13px var(--body);color:var(--ink3)}
.facts-inline{display:flex;gap:16px;flex-wrap:wrap;font-size:13.5px;color:var(--ink2);margin-top:6px}
.facts-inline span{display:inline-flex;gap:6px;align-items:center}
.faq{padding:14px 20px;border-top:1px solid var(--line);display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px}
.faq:first-child{border-top:0}
.faq b{display:block}
.faq p{color:var(--ink2);font-size:14px;margin-top:2px}
.preview{font:13px/1.6 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;background:var(--sunk);padding:16px;border-radius:var(--r-m);max-height:420px;overflow:auto;color:var(--ink2)}
details.more>summary{cursor:pointer;font-weight:600;color:var(--forest);list-style:none;display:inline-flex;gap:6px;align-items:center}
details.more>summary::-webkit-details-marker{display:none}
details.more[open]>summary{margin-bottom:12px}
.int{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center;padding:16px 20px;border-top:1px solid var(--line)}
.int:first-child{border-top:0}
.brain-a{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end;align-items:center}
.brain-a form{display:contents}
.brain-note{padding:10px 20px;border-top:1px solid var(--line)}
.brain-add{padding:16px 20px;border-top:1px solid var(--line)}
.kind-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px;margin-top:8px}
.kind-card{display:grid;gap:4px;align-content:start;text-align:left;padding:12px 14px;border:1px solid var(--line2);border-radius:var(--r-m);background:var(--surface);font:inherit;color:var(--ink);cursor:pointer}
.kind-card:hover,.kind-card:focus-visible{border-color:var(--ink2)}
.banner{padding:12px 16px;border-radius:var(--r-m);margin-bottom:var(--s4);font-size:14px;border:1px solid var(--line)}
.banner.bad{background:#FBEAE6;border-color:#EBB8AC;color:#7A2414}
.usage-big{font-size:28px;font-weight:650;margin:0 0 10px;letter-spacing:-.01em}.usage-big .muted{font-size:16px;font-weight:450}
.facts-3{grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:0}
.usage-list{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.usage-list li{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;font-size:14px}
.usage-list li i{grid-column:1/-1;height:6px;border-radius:999px;background:var(--forest);opacity:.75}
.usage-list.plain li form{display:contents}
.choice{border:0;margin:0;padding:0;display:grid;gap:8px}
.choice-c{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line2);border-radius:var(--r-m);cursor:pointer;background:var(--surface)}
.choice-c:has(input:checked){border-color:var(--forest);box-shadow:0 0 0 1px var(--forest)}
.choice-c input{width:auto;flex:none;margin:3px 0 0;accent-color:var(--forest);min-height:0}
.choice-c>span{display:grid;gap:2px;text-align:left}
.tabs.admin-tabs{grid-template-columns:repeat(3,1fr)}
@media (max-width:720px){.facts-3{grid-template-columns:1fr}}
.spend-meter{display:grid;gap:6px;margin-bottom:14px}
.spend-meter .row-t{display:flex;justify-content:space-between;gap:12px}
.meter.warn i{background:var(--acacia)}.meter.bad i{background:#C2452D}
.spark{display:flex;align-items:flex-end;gap:2px;height:72px;margin:8px 0 4px}
.spark i{flex:1;min-width:3px;background:var(--forest);opacity:.8;border-radius:2px 2px 0 0}
.tbl td.num,.tbl th.num{text-align:right;white-space:nowrap}
.spend-limits .g-3{grid-template-columns:repeat(3,minmax(0,1fr))}
@media (max-width:720px){.spend-limits .g-3,.spend-limits .g-2{grid-template-columns:1fr}}
.tbl-wrap{overflow-x:auto;margin-top:10px}
.tbl{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.tbl th{text-align:left;font-weight:550;color:var(--ink2);padding:6px 10px 6px 0;border-bottom:1px solid var(--line)}
.tbl td{padding:7px 10px 7px 0;border-bottom:1px solid var(--line)}
.talk-log{max-height:46vh;overflow:auto;display:grid;gap:6px;margin:12px 0;font-size:14px}
.talk-l{margin:0;padding:8px 10px;border-radius:var(--r-s);background:var(--sunk)}
.talk-l.guest{justify-self:end;max-width:85%}
.talk-l.agent{max-width:85%}
.talk-l.tool{font-size:12px;color:var(--ink2);background:none;padding:2px 10px}
@media (max-width:720px){.brain-row{grid-template-columns:auto minmax(0,1fr)}.brain-row .brain-a{grid-column:1/-1;justify-content:flex-start}}
.int-logo{width:40px;height:40px;border-radius:var(--r-m);display:grid;place-items:center;background:var(--sunk);color:var(--ink2);font:700 13px var(--display)}
.feed{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px 16px;padding:12px 0;border-top:1px solid var(--line)}
.feed:first-child{border-top:0}

/* Sheets and dialogs */
dialog{border:0;padding:0;color:var(--ink);background:transparent;max-width:none;max-height:none}
dialog::backdrop{background:rgba(20,33,28,.38)}
.sheet{position:fixed;inset:0 0 0 auto;margin:0;height:100%;width:min(480px,100%)}
.sheet.wide{width:min(640px,100%)}
.sheet-in{height:100%;background:var(--surface);display:flex;flex-direction:column;box-shadow:-12px 0 40px -12px rgba(20,33,28,.3)}
.sheet[open] .sheet-in{animation:slideIn .28s var(--ease)}
.sheet[open]::backdrop{animation:fade .2s}
.sheet-h{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;padding:18px 20px;border-bottom:1px solid var(--line)}
.sheet-b{padding:20px;overflow:auto;flex:1}
@keyframes slideIn{from{transform:translateX(24px);opacity:.4}}
@keyframes slideUp{from{transform:translateY(32px);opacity:.4}}
@keyframes fade{from{opacity:0}}
.confirm{margin:auto;width:min(420px,calc(100% - 32px))}
.confirm form{background:var(--surface);border-radius:var(--r-l);padding:22px;box-shadow:var(--shadow)}
.confirm p{color:var(--ink2);margin-top:8px}
.confirm-a{display:flex;gap:8px;justify-content:flex-end;margin-top:20px}
.confirm[open] form{animation:pop .18s var(--ease)}
@keyframes pop{from{transform:scale(.97);opacity:0}}
.toasts{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);display:flex;flex-direction:column;gap:8px;z-index:60;width:min(460px,calc(100% - 32px))}
.toast{display:flex;gap:10px;align-items:flex-start;background:var(--ink);color:#fff;padding:12px 14px;border-radius:var(--r-m);box-shadow:var(--shadow);font-size:14px;animation:slideUp .25s var(--ease)}
.toast.err{background:var(--clay)}
.toast .i{margin-top:1px;flex:none}
.flash-sync{animation:flash 1.2s var(--ease)}
@keyframes flash{from{background:var(--acacia-tint)}}

/* Rows per list type */
.b-row{grid-template-columns:38px minmax(150px,1.3fr) minmax(170px,1.5fr) minmax(110px,.8fr) minmax(150px,1fr) 100px}
.b-head{padding-top:10px;padding-bottom:10px;font-size:13px;color:var(--ink3);font-weight:550;background:#FAFBFA;border-radius:var(--r-l) var(--r-l) 0 0}
.b-row-c,.g-row{grid-template-columns:38px minmax(0,1fr) auto}
.c-row{grid-template-columns:38px minmax(150px,.8fr) minmax(0,2.2fr) 130px}
.c-out,.g-row .row-r,.b-row-c .row-r{justify-self:end}
.c-row .row-t,.g-row .row-t{white-space:nowrap}
.m-row{grid-template-columns:38px minmax(0,1fr) auto;align-items:start}
.m-row-c{grid-template-columns:minmax(0,1fr) auto;align-items:start}
.m-body{display:block;font-size:14px;color:var(--ink2);margin:3px 0 2px;overflow-wrap:anywhere}
.b-amt{text-align:right}
.b-src{text-align:right}
.ref{font:600 12px var(--body);color:var(--ink3);background:var(--sunk);padding:1px 7px;border-radius:999px;letter-spacing:.02em}
.c-sum{min-width:0;font-size:14px}
.clip2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--ink)}
.bad-t{color:var(--clay)}
.key-side{display:flex;gap:12px;align-items:center;justify-content:flex-end;flex-wrap:wrap}
.quote{min-height:22px;font-size:14px;color:var(--ink2)}.quote b{color:var(--ink);font-family:var(--display);font-size:16px}
.sub-h{display:flex;align-items:center;gap:7px;font-size:13.5px;font-weight:620;color:var(--ink2);padding:14px 20px 4px}
.sub-h span{color:var(--ink3);font-weight:500}
.pad{padding:4px 20px 12px}
.day-lists{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:1px solid var(--line)}
.day-lists>div{border-left:1px solid var(--line);min-width:0}.day-lists>div:first-child{border-left:0}
.day-lists .row{padding:10px 16px}
.stay{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px;padding:14px;background:var(--paper);border-radius:var(--r-m)}
.stay-d{display:flex;flex-direction:column;gap:1px}.stay-d:last-child{text-align:right}
.stay-d b{font:640 18px var(--display)}
.stay-n{display:flex;gap:6px;align-items:center;color:var(--ink2);font-size:13.5px;font-weight:550;padding:4px 10px;border:1px dashed var(--line2);border-radius:999px;background:var(--surface)}
.avatar.lg{width:52px;height:52px;font-size:18px}
.b-head-id{display:flex;gap:14px;align-items:center}
.b-head-id .ph-sub{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.rx{display:flex;justify-content:space-between;align-items:center;gap:20px;flex-wrap:wrap;padding:22px 24px;border-radius:var(--r-l);border:1px solid var(--line);background:var(--surface)}
.rx.on{background:linear-gradient(90deg,var(--forest-tint),var(--surface) 70%);border-color:#BFD8CB}
.rx.off{background:var(--acacia-tint);border-color:#EBC98E}
.rx-l{display:flex;gap:16px;align-items:flex-start;max-width:70ch}
.rx-l h2{font-size:21px}.rx-l p{color:var(--ink2);margin-top:4px}
.rx-dot{width:14px;height:14px;border-radius:50%;margin-top:8px;flex:none;background:var(--acacia)}
.rx.on .rx-dot{background:#2BAE73;box-shadow:0 0 0 5px rgba(43,174,115,.18);animation:pulse 2.4s var(--ease) infinite}
.greet{padding:12px 14px;border-left:3px solid var(--forest);background:var(--paper);border-radius:0 var(--r-m) var(--r-m) 0;margin-bottom:10px}
.greet-h{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:4px}
.greet p{font-style:italic;color:var(--ink2)}
.rules{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:12px;font-size:14px;color:var(--ink2)}
.rules li{display:flex;gap:10px}.rules .i{color:var(--forest);margin-top:2px}
.ready-h{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:10px}
.ready-h b{font:640 18px var(--display)}
.checks{list-style:none;margin:16px 0 0;padding:0;display:flex;flex-direction:column;gap:10px;font-size:14px}
.checks li{display:flex;gap:10px}.checks .i{margin-top:3px;color:var(--acacia-ink)}.checks li.done .i{color:var(--forest)}
.checks li.done b{color:var(--ink2);font-weight:550}
.suggest{padding:14px 20px 18px;border-top:1px solid var(--line)}
.suggest .chips{margin-top:8px}
.suggest .chip{font-weight:500}
.faq-a{display:flex;gap:4px;align-items:flex-start}
.room-side{text-align:right;display:flex;flex-direction:column;align-items:flex-end;gap:2px}
.room-acts{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap;justify-content:flex-end}
.cal-intro{padding:4px 20px 16px;display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap}
.cal-intro .prose{flex:1 1 420px}
.cal-acts{display:flex;gap:8px}
.cal-room{padding:18px 20px;border-top:1px solid var(--line)}
.cal-room-h{display:flex;gap:10px;align-items:baseline;margin-bottom:14px}
.cal-room-h h3{font-size:16px}
.feed-a{display:flex;gap:6px;align-items:flex-start}
.links{display:flex;flex-direction:column;gap:16px}
.linkrow{display:flex;flex-direction:column;gap:6px}
.how{margin-top:8px}
.int details{grid-column:2/-1}
.i.inl{display:inline-block;vertical-align:-2px;margin-right:4px}
.chat-who{display:flex;gap:12px;align-items:center}
.chatpanel{overflow:hidden;align-self:start}
.step.next{background:#F8FBF9}
.step.next .step-ic{border-color:var(--forest);color:var(--forest)}
@media (min-width:901px){.int{grid-template-columns:auto minmax(0,1fr) minmax(0,1.1fr)}.int details{grid-column:auto}}
@media (max-width:1180px){.b-row{grid-template-columns:38px minmax(0,1.2fr) minmax(0,1.4fr) auto}.b-src,.b-amt{display:none}.b-head span:nth-child(4),.b-head span:nth-child(6){display:none}}
@media (max-width:900px){
 .b-head{display:none}
 .b-row,.c-row{grid-template-columns:38px minmax(0,1fr) auto;align-items:start}
 .b-row .b-stay,.c-row .c-sum{grid-column:2/-1;grid-row:2}
 .b-row .b-status{grid-column:3;grid-row:1;justify-content:flex-end}
 .b-row .b-status .badge+.badge{display:none}
 .c-row .c-out{grid-column:3;grid-row:1}
 .day-lists{grid-template-columns:1fr}.day-lists>div{border-left:0;border-top:1px solid var(--line)}.day-lists>div:first-child{border-top:0}
 .rx{padding:18px}.rx form,.rx .btn{width:100%}
 .hide-s{display:none}
 .cal-room{padding:16px}
 .stay-d b{font-size:16px}
 .cal-range{min-width:0;font-size:15px}
 .chat-who h2{font-size:15px}
}

/* Dashboard phone */
.fab{position:fixed;right:24px;bottom:24px;z-index:40;display:inline-flex;align-items:center;gap:8px;min-height:46px;padding:0 18px;border-radius:999px;border:0;background:var(--ink);color:#fff;font:600 14px var(--body);cursor:pointer;box-shadow:var(--shadow)}
.fab:hover{background:#24352E}
.fab.live{background:#2BAE73;animation:pulse 2.4s var(--ease) infinite}
.sp{display:flex;flex-direction:column;align-items:stretch;gap:10px;max-width:340px;margin:0 auto}
.sp-status{text-align:center;color:var(--ink2);font-size:14px;min-height:21px}
.sp-status[data-tone=ok]{color:var(--forest)}.sp-status[data-tone=bad]{color:var(--clay)}
.sp-num{font:600 24px var(--display);text-align:center;letter-spacing:.02em;min-height:52px}
.sp-timer{text-align:center;font:600 15px var(--display);color:var(--forest);min-height:20px}
.sp-keys{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.sp-key{min-height:52px;border-radius:var(--r-m);border:1px solid var(--line);background:var(--surface);font:600 20px var(--display);cursor:pointer;color:var(--ink)}
.sp-key:hover{background:var(--sunk)}
.sp-actions{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:6px}
.sp-actions .btn{min-height:48px;flex:1 1 120px}
.install-a{margin:10px 0 6px}
.install p+p{margin-top:8px}
.sp-call,.sp-answer{background:#1F9D63;border-color:#1F9D63}.sp-call:hover,.sp-answer:hover{background:#178352;border-color:#178352}

/* Responsive */
@media (max-width:1180px){.g-main{grid-template-columns:1fr}.g-3{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:900px){
 .app{grid-template-columns:1fr}
 .side{display:none}
 .top{display:flex;align-items:center;justify-content:space-between;gap:10px;position:sticky;top:0;z-index:20;padding:10px 16px;padding-top:max(10px,env(safe-area-inset-top));background:rgba(242,245,242,.92);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
 .top .brand{font-size:16px;padding:0;min-width:0}.top .brand span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .top .status{padding:6px 10px;gap:8px;flex:none}.top .status small{display:none}.top .status b{font-size:13px}
 .tabs{display:grid;grid-template-columns:repeat(5,1fr);position:fixed;left:0;right:0;bottom:0;z-index:30;background:rgba(255,255,255,.96);backdrop-filter:blur(10px);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom)}
 .tab{display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 2px 7px;font:550 11.5px var(--body);color:var(--ink3);text-decoration:none;border:0;background:none;cursor:pointer;min-height:56px;justify-content:center}
 .tab.on{color:var(--forest)}
 .tab.on .i{stroke-width:2.2}
 main{padding:20px 16px 110px}
 h1{font-size:24px}.hello h1{font-size:26px}
 .ph{margin-bottom:var(--s4)}
 .ph-actions{width:100%}.ph-actions .btn{flex:1}
 .g-2,.g-3{grid-template-columns:1fr}
 .facts{grid-template-columns:repeat(2,minmax(0,1fr))}
 .fact:nth-child(3){border-left:0}.fact:nth-child(n+3){border-top:1px solid var(--line)}
 .sheet{inset:auto 0 0 0;width:100%;height:auto;max-height:92vh}
 .sheet.wide{width:100%}
 .sheet-in{border-radius:var(--r-l) var(--r-l) 0 0;box-shadow:0 -12px 40px -12px rgba(20,33,28,.3);max-height:92vh}
 .sheet[open] .sheet-in{animation:slideUp .28s var(--ease)}
 .sheet-b{padding-bottom:max(20px,env(safe-area-inset-bottom))}
 .toasts{bottom:84px}
 .fab{right:14px;bottom:calc(72px + env(safe-area-inset-bottom));min-height:44px;padding:0 15px}
 .msg{max-width:92%}
 .panel-h{padding:14px 16px 0}.panel-b{padding:14px 16px 16px}
 .row,.attn-i,.key-row,.room-card,.faq,.int,.step{padding-left:16px;padding-right:16px}
 .search{max-width:none}
 .search kbd{display:none}
 .chips{overflow-x:auto;flex-wrap:nowrap;width:100%;padding-bottom:2px}
 .chip{flex:none}
 .btn{min-height:44px}.btn-sm{min-height:38px}
 .chatbox{height:calc(100vh - 250px)}
 .int{grid-template-columns:auto minmax(0,1fr)}.int>:last-child{grid-column:1/-1}
}
@media (max-width:520px){.key-row{grid-template-columns:1fr}.key-set{justify-content:flex-start}.room-card{grid-template-columns:1fr}}
@media (prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
`;

// ── Progressive enhancement: dialogs, confirmations, toasts, filters, copy, live updates ──
const SCRIPT = `
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const ICON_OK='<svg class="i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';
const ICON_ERR='<svg class="i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/></svg>';
function toast(text,err){const t=document.createElement('div');t.className='toast'+(err?' err':'');t.innerHTML=(err?ICON_ERR:ICON_OK)+'<span></span>';t.lastChild.textContent=text;$('#toasts').appendChild(t);setTimeout(()=>{t.style.opacity='0';t.style.transition='opacity .3s';setTimeout(()=>t.remove(),300)},err?7000:4200)}
window.simuToast=toast;
let deferredInstall=null;
const isStandalone=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
function syncInstall(root){
 $$('[data-install]',root).forEach(box=>{
  const q=s=>box.querySelector(s);
  const ios=/iphone|ipad|ipod/i.test(navigator.userAgent)&&!isStandalone();
  if(q('[data-install-btn]'))q('[data-install-btn]').hidden=!deferredInstall||isStandalone();
  if(q('[data-install-done]'))q('[data-install-done]').hidden=!isStandalone();
  if(q('[data-install-ios]'))q('[data-install-ios]').hidden=!ios;
  if(q('[data-install-other]'))q('[data-install-other]').hidden=!!deferredInstall||isStandalone()||ios;
 });
}
addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;syncInstall(document)});
addEventListener('appinstalled',()=>{deferredInstall=null;syncInstall(document)});
document.addEventListener('click',async e=>{const b=e.target.closest&&e.target.closest('[data-install-btn]');if(!b||!deferredInstall)return;const p=deferredInstall;deferredInstall=null;p.prompt();try{await p.userChoice}catch(x){}syncInstall(document)});
if('serviceWorker' in navigator&&(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1')){addEventListener('load',()=>{navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{})})}
const u=new URL(location.href);let dirty=false;
for(const k of ['msg','err']){const v=u.searchParams.get(k);if(v){toast(v,k==='err');u.searchParams.delete(k);dirty=true}}
if(dirty)history.replaceState(null,'',u.pathname+(u.search||'')+u.hash);
window.simuOpen=id=>openDlg(id);
function openDlg(id){const d=document.getElementById(id);if(d&&!d.open){d.showModal();const f=d.querySelector('[autofocus],input:not([type=hidden]):not([readonly]),select,textarea');if(f&&matchMedia('(min-width:901px)').matches)f.focus()}}
function init(root){
 $$('[data-open]',root).forEach(b=>b.addEventListener('click',e=>{e.preventDefault();openDlg(b.dataset.open)}));
 $$('[data-copy]',root).forEach(b=>b.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(b.dataset.copy)}catch(e){const i=b.parentElement.querySelector('input');if(i){i.select();document.execCommand('copy')}}toast('Copied')}));
 $$('form[data-confirm]',root).forEach(f=>f.addEventListener('submit',e=>{if(f.dataset.ok)return;e.preventDefault();const d=$('#confirm-dlg');$('#confirm-t').textContent=f.dataset.confirmTitle;$('#confirm-m').textContent=f.dataset.confirm;$('#confirm-yes').textContent=f.dataset.confirmLabel;d.returnValue='';d.showModal();d.addEventListener('close',()=>{if(d.returnValue==='yes'){f.dataset.ok='1';f.requestSubmit?f.requestSubmit():f.submit()}},{once:true})}));
 $$('form',root).forEach(f=>f.addEventListener('submit',()=>{if(f.dataset.confirm&&!f.dataset.ok)return;if(f.method.toLowerCase()!=='post')return;const b=f.querySelector('button:not([type=button])');if(b)setTimeout(()=>b.classList.add('busy'),0)}));
 $$('input[data-filter]',root).forEach(i=>i.addEventListener('input',()=>applyFilter(i.dataset.filter)));
 $$('[data-chip]',root).forEach(c=>c.addEventListener('click',()=>{$$('[data-chip="'+c.dataset.chip+'"]').forEach(x=>{x.classList.toggle('on',x===c);x.setAttribute('aria-pressed',x===c)});applyFilter(c.dataset.chip)}));
 $$('[data-goto]',root).forEach(r=>r.addEventListener('click',e=>{if(e.target.closest('a,button,form,input,select'))return;location.href=r.dataset.goto}));
 $$('[data-fill]',root).forEach(b=>b.addEventListener('click',()=>{const t=document.getElementById(b.dataset.target);if(!t)return;for(const [k,v] of Object.entries(JSON.parse(b.dataset.fill))){const el=t.querySelector('[name="'+k+'"]');if(el){if(el.type==='checkbox')el.checked=!!v;else el.value=v}}if(b.dataset.action)t.action=b.dataset.action;const h=t.closest('dialog');if(h)openDlg(h.id)}));
 $$('[data-autoscroll]',root).forEach(el=>el.scrollTop=el.scrollHeight);
 syncInstall(root);
}
function applyFilter(id){const list=document.getElementById(id);if(!list)return;const q=(($('input[data-filter="'+id+'"]')||{}).value||'').trim().toLowerCase();const chip=$('[data-chip="'+id+'"].on');const want=chip?chip.dataset.value:'';let shown=0;
 $$('[data-search]',list).forEach(r=>{const ok=(!q||r.dataset.search.toLowerCase().includes(q))&&(!want||(' '+(r.dataset.tags||'')+' ').includes(' '+want+' '));r.classList.toggle('hidden-by-filter',!ok);if(ok)shown++});
 const n=list.querySelector('.no-results');if(n)n.classList.toggle('show',shown===0)}
init(document);
const q0=new URL(location.href).searchParams.get('q');const s0=$('input[data-filter]');if(q0&&s0){s0.value=q0}
$$('input[data-filter]').forEach(i=>{if(i.value)applyFilter(i.dataset.filter)});
$$('[data-chip].on').forEach(c=>{if(c.dataset.value)applyFilter(c.dataset.chip)});
document.addEventListener('click',e=>{const c=e.target.closest('[data-close]');if(c){c.closest('dialog').close()}});
document.addEventListener('click',e=>{if(e.target.tagName==='DIALOG'&&e.target.classList.contains('sheet'))e.target.close()});
document.addEventListener('keydown',e=>{if(e.key==='/'&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)){const s=$('input[data-filter]');if(s){e.preventDefault();s.focus()}}});
const open=new URL(location.href).hash.match(/^#open-(.+)$/);if(open)openDlg(open[1]);
const live=document.body.dataset.live;
if(live){let last=null;setInterval(async()=>{if(document.hidden)return;try{const t=await (await fetch(live,{cache:'no-store'})).text();if(last!==null&&t!==last){const busy=$$('dialog').some(d=>d.open)||/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);if(!busy){const html=await (await fetch(location.href,{cache:'no-store'})).text();const doc=new DOMParser().parseFromString(html,'text/html');const m=doc.getElementById('main'),a=doc.getElementById('after');if(m){$('#main').innerHTML=m.innerHTML;if(a)$('#after').innerHTML=a.innerHTML;init($('#main'));init($('#after'));$('#main').classList.remove('flash-sync');void $('#main').offsetWidth;$('#main').classList.add('flash-sync')}}else return}last=t}catch(e){}},4000)}
})();
`;
