// Simu Desk design system: tokens, icons, components and the app shell for the owner dashboard.
// Server-rendered HTML with a small progressive-enhancement script — no client framework, works on slow phones.
import { db } from "../db";
import { keySwitchDialog } from "./keyswitch";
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
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  edit: '<path d="M4.5 19.5 5.5 15 15.8 4.7a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L9 18.5z"/><path d="M13.5 7l3.5 3.5"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3.1-3.1a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3.1 3.1a4 4 0 0 0 5.7 5.7l1-1"/>',
  sparkle: '<path d="M12 3.5 13.8 9 19.5 10.5 13.8 12 12 17.5 10.2 12 4.5 10.5 10.2 9z"/><path d="M18.5 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  power: '<path d="M12 3.5v8"/><path d="M7 6.5a7.5 7.5 0 1 0 10 0"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5z"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 19 4M16 7l2.5 2.5M14 9l2 2"/>',
  keypad: '<circle cx="7" cy="6" r="1.2"/><circle cx="12" cy="6" r="1.2"/><circle cx="17" cy="6" r="1.2"/><circle cx="7" cy="11" r="1.2"/><circle cx="12" cy="11" r="1.2"/><circle cx="17" cy="11" r="1.2"/><circle cx="7" cy="16" r="1.2"/><circle cx="12" cy="16" r="1.2"/><circle cx="17" cy="16" r="1.2"/><circle cx="12" cy="21" r="1.2"/>',
  outcall: '<path d="M6.6 3.5h2.6l1.4 4-1.9 1.3a12 12 0 0 0 5.5 5.5l1.3-1.9 4 1.4v2.6a2 2 0 0 1-2.2 2A16 16 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2Z"/><path d="M14.5 4h5.5v5.5M20 4l-6 6"/>',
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
      { key: "requests", href: "/dashboard/requests", label: "To do", icon: "check" },
      { key: "bookings", href: "/dashboard/bookings", label: "Bookings", icon: "bookings" },
      { key: "calendar", href: "/dashboard/calendar", label: "Calendar", icon: "calendar" },
      { key: "calls", href: "/dashboard/calls", label: "Calls", icon: "calls" },
      { key: "live", href: "/dashboard/burn", label: "Live call", icon: "calls" },
      { key: "messages", href: "/dashboard/messages", label: "Messages", icon: "messages" },
    ],
  },
  {
    group: "Receptionist",
    items: [
      { key: "receptionist", href: "/dashboard/receptionist", label: "Receptionist", icon: "receptionist" },
      { key: "languages", href: "/dashboard/languages", label: "Languages", icon: "globe" },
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
    ? `<a class="status on" href="${href("/dashboard/receptionist", p)}" title="${voice}" data-tip="Answering calls"><span class="dot"></span><span><b>Answering calls</b><small>${voice}</small></span></a>`
    : `<a class="status off" href="${href("/dashboard/receptionist", p)}" data-tip="Receptionist paused"><span class="dot"></span><span><b>Receptionist paused</b><small>Calls go to ${h(p.owner_name || "you")}</small></span></a>`;
}

// Collapsible sidebar: the saved choice is applied before first paint so the page never flashes the wrong width.
const SIDE_BOOT = `<script>try{if(localStorage.getItem('simu.side')==='min')document.documentElement.classList.add('side-min')}catch(e){}</script>`;
const SIDE_TOGGLE = `<button type="button" class="side-toggle" id="side-toggle" aria-controls="side" aria-expanded="true" aria-label="Collapse sidebar" data-tip="Collapse sidebar" data-tip-key="[" data-tip-always>${icon("left", 15)}</button>`;
const SIDE_FOOT = `<p class="side-foot"><kbd>[</kbd><span>Collapse the menu</span></p>`;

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
  // Open to-dos show as a count on "To do", so a waiting approval is visible from every page.
  const todo = p ? (db.query<{ n: number }, [number]>("SELECT count(*) AS n FROM owner_tasks WHERE property_id = ? AND status = 'open' AND is_test = 0").get(p.id)?.n ?? 0) : 0;
  const navLink = (it: NavItem, cls = "nav-a") =>
    `<a class="${cls}${it.key === o.active ? " on" : ""}" href="${href(it.href, p)}"${it.key === o.active ? ' aria-current="page"' : ""} data-tip="${h(it.label)}">${icon(it.icon, 19)}<span>${it.label}</span>${it.key === "requests" && todo ? `<em class="nav-n">${todo}</em>` : ""}</a>`;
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
    ? `<div class="lodge" data-tip="${h(p.name)}"><span class="lodge-av" aria-hidden="true">${h(initials(p.name))}</span>${
        all.length > 1
          ? `<label class="lodge-switch"><span class="sr">Lodge</span><select onchange="location.href=location.pathname+'?p='+this.value">${all
              .map((x) => `<option value="${h(x.slug)}"${x.id === p.id ? " selected" : ""}>${h(x.name)}</option>`)
              .join("")}</select></label>`
          : `<p class="lodge-name" translate="no">${h(p.name)}</p>`
      }</div>`
    : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0E5A43"><title>${h(o.title)} · Simu Desk</title><link rel="icon" href="/logo.svg">
<link rel="manifest" href="/manifest.webmanifest"><link rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Simu Desk"><meta name="apple-mobile-web-app-status-bar-style" content="default">
<link rel="preload" href="/assets/bricolage.woff2" as="font" type="font/woff2" crossorigin>${SIDE_BOOT}<style>${CSS}</style></head>
<body${o.live ? ` data-live="${h(`/api/state${qs(p)}`)}"` : ""}${p ? ` data-phone="${h(`/dashboard/softphone/token${qs(p)}`)}"` : ""}>
<a class="skip" href="#main">Skip to content</a>
<div class="app">
<aside class="side" id="side" aria-label="Main navigation">
 <div class="side-in">
  <a class="brand" href="${href("/dashboard", p)}" data-tip="Simu Desk">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></a>
  ${lodge}
  ${p ? receptionistChip(p) : ""}
  <nav>${side}</nav>
  ${SIDE_FOOT}
 </div>
 ${SIDE_TOGGLE}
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
<div id="after">${o.after ?? ""}${p ? keySwitchDialog("lodge", p.id, (id, a) => href(`/dashboard/keys/switch/${id}/${a}`, p)) : ""}</div>
<div class="side-tip" id="side-tip" role="presentation"></div>
<script>${SCRIPT}</script>
</body></html>`;
}

// ── Operator admin panel (/admin) ──
const ADMIN_NAV = [
  { key: "overview", href: "/admin", label: "Overview", icon: "today" },
  { key: "usage", href: "/admin/usage", label: "Usage log", icon: "calls" },
  { key: "languages", href: "/admin/languages", label: "Languages", icon: "globe" },
  { key: "keys", href: "/admin/keys", label: "Keys and balances", icon: "key" },
  { key: "settings", href: "/admin/settings", label: "Server settings", icon: "settings" },
];
export function adminLayout(o: { title: string; active: string; body: string }): string {
  const nav = ADMIN_NAV.map(
    (it) => `<a class="nav-a${it.key === o.active ? " on" : ""}" href="${it.href}"${it.key === o.active ? ' aria-current="page"' : ""} data-tip="${h(it.label)}">${icon(it.icon, 19)}<span>${it.label}</span></a>`,
  ).join("");
  const tabs = ADMIN_NAV.map((it) => `<a class="tab${it.key === o.active ? " on" : ""}" href="${it.href}">${icon(it.icon, 19)}<span>${it.label.split(" ")[0]}</span></a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0E5A43"><meta name="robots" content="noindex"><title>${h(o.title)} · Simu Desk admin</title><link rel="icon" href="/logo.svg">
<link rel="preload" href="/assets/bricolage.woff2" as="font" type="font/woff2" crossorigin>${SIDE_BOOT}<style>${CSS}</style></head>
<body><a class="skip" href="#main">Skip to content</a>
<div class="app">
<aside class="side" id="side" aria-label="Admin navigation">
 <div class="side-in">
  <a class="brand" href="/admin" data-tip="Simu Desk">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></a>
  <div class="lodge" data-tip="Operator admin"><span class="lodge-av" aria-hidden="true">${icon("lock", 15)}</span><p class="lodge-name">Operator admin</p></div>
  <nav><div class="nav-g">${nav}</div><div class="nav-g"><p class="nav-gl">Lodges</p><a class="nav-a" href="/dashboard" data-tip="Lodge dashboard">${icon("door", 19)}<span>Lodge dashboard</span></a><form method="post" action="/admin/logout"><button class="nav-a nav-btn" data-tip="Sign out">${icon("lock", 19)}<span>Sign out</span></button></form></div></nav>
  ${SIDE_FOOT}
 </div>
 ${SIDE_TOGGLE}
</aside>
<div class="col">
 <header class="top"><a class="brand" href="/admin">${LOGO_SVG.replace("<svg", '<svg width="28" height="28"')}<span>Admin</span></a></header>
 <main id="main" tabindex="-1">${o.body}</main>
</div></div>
<nav class="tabs admin-tabs" aria-label="Admin">${tabs}</nav>
<div class="side-tip" id="side-tip" role="presentation"></div>
<dialog class="confirm" id="confirm-dlg" aria-labelledby="confirm-t"><form method="dialog"><h2 id="confirm-t"></h2><p id="confirm-m"></p>
<div class="confirm-a"><button class="btn btn-quiet" value="no">Keep it</button><button class="btn btn-danger-solid" value="yes" id="confirm-yes">Yes</button></div></form></dialog>
<div class="toasts" id="toasts" role="status" aria-live="polite"></div>
${keySwitchDialog("server", null, (id, a) => `/admin/keys/switch/${id}/${a}`)}
<script>${SCRIPT}</script>
</body></html>`;
}

// ── Dashboard phone (Africa's Talking browser client), drawn as a handset ──
// Co-Pilot: while staff talk, the browser taps their microphone and the guest's audio and streams both to
// /copilot (src/burn/copilot.ts); the AI listens, drives the live desk and does what staff tap there.
function PHONE_UI(p: Property): string {
  const keys: [string, string][] = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", "+"], ["#", ""]];
  const initials = p.name.split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  return `<button class="fab" type="button" data-open="phone" aria-label="Open the phone" id="sp-fab">${icon("calls", 18)}<span>Phone</span></button>
${sheet(
  "phone",
  "Phone",
  `<div class="sp">
<div class="sp-device" id="sp-device" data-state="idle">
 <div class="sp-notch"></div>
 <div class="sp-screen">
  <div class="sp-bar"><span id="sp-clock"></span><span class="sp-bar-r"><i class="sp-sig"></i><i class="sp-bat"></i></span></div>
  <label class="sp-co" title="Co-Pilot: you talk, the AI listens, drives the live desk and does what you tap there">
   <input type="checkbox" id="sp-copilot"><span class="sp-co-knob"></span>
   <span class="sp-co-t"><b>Co-Pilot</b><small id="sp-co-sub">AI listens to your calls and drives the desk</small></span>
  </label>
  <div class="sp-who">
   <div class="sp-avatar" id="sp-avatar">${h(initials)}</div>
   <p class="sp-status" id="sp-status" role="status">Calls go out from ${h(p.at_number || "your lodge number")}.</p>
   <label class="sr" for="sp-num">Number to call</label>
   <input id="sp-num" class="sp-num" type="tel" inputmode="tel" autocomplete="off" placeholder="0712 345 678" value="">
   <p class="sp-timer" id="sp-timer" aria-live="off"></p>
  </div>
  <div class="sp-ai" id="sp-ai" hidden>
   <div class="sp-ai-h"><i></i><b>Co-pilot listening</b><a id="sp-desk" href="#" target="_blank" rel="noopener">Open live desk ↗</a></div>
   <div class="sp-ai-lines"><span class="sp-ai-meter"><i id="sp-lvl-staff"></i></span><small>You</small><span class="sp-ai-meter"><i id="sp-lvl-guest"></i></span><small>Guest</small></div>
   <p class="sp-ai-said" id="sp-ai-said">Talk as usual. Suggestions and the desk screen follow the conversation.</p>
  </div>
  <div class="sp-keys">${keys.map(([k, sub]) => `<button type="button" class="sp-key" data-key="${k}"><span>${k}</span><small data-l="${sub}"></small></button>`).join("")}</div>
  <div class="sp-actions">
   <button type="button" class="sp-round sp-mute" id="sp-mute" hidden aria-label="Mute">${icon("x", 16)}<small>Mute</small></button>
   <button type="button" class="sp-round sp-call" id="sp-call" aria-label="Call">${icon("calls", 26)}</button>
   <button type="button" class="sp-round sp-answer" id="sp-answer" hidden aria-label="Answer">${icon("incoming", 26)}</button>
   <button type="button" class="sp-round sp-hangup" id="sp-hangup" hidden aria-label="Hang up">${icon("calls", 26)}</button>
  </div>
  <div class="sp-home"></div>
 </div>
</div>
<p class="field-h" style="text-align:center;margin-top:14px">Uses your microphone and Africa's Talking's browser calling. Guests see ${h(p.at_number || "the lodge number")}. You can close this panel during a call.</p>
</div>`,
  { sub: "Call guests from the lodge number" },
)}
<script>${PHONE_SCRIPT}</script>`;
}

const PHONE_SCRIPT = `
const T=s=>window.SD_TR?window.SD_TR(s):s;
(()=>{
const tokenUrl=document.body.dataset.phone;if(!tokenUrl)return;
const $=id=>document.getElementById(id);
const P={client:null,init:null,ready:false,pending:null,timer:null,t0:0,muted:false,state:'idle',co:null};
// Co-Pilot taps the call's audio: keep the remote streams the phone library's peer connection receives
const RTC=window.RTCPeerConnection;if(RTC&&!RTC.__sdTap){const W=function(...a){const pc=new RTC(...a);pc.addEventListener('track',e=>{const st=(e.streams&&e.streams[0])||new MediaStream([e.track]);P.remote=st;if(P.co&&!P.co.guestTap)coTap('guest',st)});return pc};W.prototype=RTC.prototype;Object.setPrototypeOf(W,RTC);W.__sdTap=true;window.RTCPeerConnection=W}
const coOn=()=>{try{return localStorage.getItem('sd.copilot')==='on'}catch(e){return false}};
$('sp-copilot').checked=coOn();
$('sp-copilot').addEventListener('change',e=>{try{localStorage.setItem('sd.copilot',e.target.checked?'on':'off')}catch(x){}$('sp-co-sub').textContent=e.target.checked?T('On: the AI listens to your next call'):T('AI listens to your calls and drives the desk');if(P.state==='incall'&&e.target.checked&&!P.co)coStart()});
$('sp-co-sub').textContent=coOn()?T('On: the AI listens to your next call'):T('AI listens to your calls and drives the desk');
setInterval(()=>{$('sp-clock').textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})},1000);$('sp-clock').textContent=new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
async function coStart(){if(P.co)return;P.co={ws:{},ctx:null,nodes:[],es:null};
 try{const r=await fetch('/dashboard/burn/copilot',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({guest:P.number||$('sp-num').value,relayed:false})});const j=await r.json();if(!r.ok)throw new Error(j.error||'HTTP '+r.status);
  if(!P.co)return;P.co.callId=j.callId;$('sp-ai').hidden=false;$('sp-desk').href='/dashboard/burn?call='+encodeURIComponent(j.callId);
  const url=t=>(location.protocol==='https:'?'wss://':'ws://')+location.host+'/copilot?token='+t;
  for(const [side,t] of [['staff',j.staffToken],['guest',j.guestToken]]){const w=new WebSocket(url(t));w.binaryType='arraybuffer';P.co.ws[side]=w}
  P.co.ctx=new AudioContext({sampleRate:16000});
  const mic=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true}});P.co.mic=mic;coTap('staff',mic);
  if(P.remote)coTap('guest',P.remote);
  const es=new EventSource('/dashboard/burn/events/'+encodeURIComponent(j.callId));P.co.es=es;
  es.onmessage=e=>{try{const m=JSON.parse(e.data);if(m.type==='copilot'&&m.text)$('sp-ai-said').textContent=m.text;if(m.type==='transcript'&&m.role==='guest'&&m.text&&!P.co.saidOnce)$('sp-ai-said').textContent=T('Guest')+': '+m.text}catch(x){}};
 }catch(e){status(T('Co-Pilot could not start')+': '+e.message,'bad');coStop()}}
function coTap(side,stream){const c=P.co;if(!c||!c.ctx||(side==='guest'&&c.guestTap))return;if(side==='guest'){c.guestTap=true;const a=new Audio();a.muted=true;a.srcObject=stream;a.play().catch(()=>{})}
 const src=c.ctx.createMediaStreamSource(stream);const proc=c.ctx.createScriptProcessor(2048,1,1);const lvl=$('sp-lvl-'+side);
 proc.onaudioprocess=e=>{const f=e.inputBuffer.getChannelData(0);const o=new Int16Array(f.length);let pk=0;for(let i=0;i<f.length;i++){const v=Math.max(-1,Math.min(1,f[i]));o[i]=v*32767;const a=Math.abs(v);if(a>pk)pk=a}
  if(lvl)lvl.style.width=Math.min(100,Math.round(pk*260))+'%';const w=c.ws[side];if(w&&w.readyState===1&&!(side==='staff'&&P.muted))w.send(o.buffer)};
 const sink=c.ctx.createGain();sink.gain.value=0;src.connect(proc);proc.connect(sink);sink.connect(c.ctx.destination);c.nodes.push(src,proc,sink)}
function coStop(){const c=P.co;P.co=null;$('sp-ai').hidden=true;if(!c)return;for(const w of Object.values(c.ws)){try{w.send(JSON.stringify({type:'hangup'}));w.close()}catch(e){}}
 try{c.es&&c.es.close()}catch(e){}try{c.mic&&c.mic.getTracks().forEach(t=>t.stop())}catch(e){}try{c.ctx&&c.ctx.close()}catch(e){}}
function status(t,tone){const s=$('sp-status');s.textContent=t;s.dataset.tone=tone||''}
function setState(st){P.state=st;$('sp-device').dataset.state=st;if(st==='idle')coStop();$('sp-call').hidden=st!=='idle';$('sp-answer').hidden=st!=='incoming';$('sp-hangup').hidden=st==='idle';$('sp-mute').hidden=st!=='incall';
 const f=$('sp-fab');f.classList.toggle('live',st!=='idle');f.querySelector('span').textContent=st==='idle'?'Phone':st==='incoming'?T('Incoming…'):T('On a call');if(st==='idle'){$('sp-timer').textContent='';P.muted=false;$('sp-mute').classList.remove('on');$('sp-mute').querySelector('small').textContent=T('Mute')}}
function tick(){clearInterval(P.timer);P.timer=setInterval(()=>{const s=Math.round((Date.now()-P.t0)/1000);$('sp-timer').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0')},1000)}
function load(src){return new Promise((res,rej)=>{const s=document.createElement('script');s.src=src;s.onload=res;s.onerror=rej;document.head.appendChild(s)})}
async function sdk(){if(window.Africastalking)return;try{await load('https://unpkg.com/africastalking-client@1.0.7/build/africastalking.js')}catch(e){try{await load('https://cdn.jsdelivr.net/npm/africastalking-client@1.0.7/build/africastalking.js')}catch(e2){}}if(!window.Africastalking)throw new Error("The Africa's Talking phone library didn't load. Check your internet connection.")}
function init(){if(P.init)return P.init;P.init=(async()=>{status("Connecting to Africa's Talking…");await sdk();
 const r=await fetch(tokenUrl,{cache:'no-store'});const j=await r.json().catch(()=>({}));if(!r.ok||!j.token)throw new Error(j.error||T('Could not get a phone session.'));
 const c=new window.Africastalking.Client(j.token);P.client=c;
 c.on('ready',()=>{P.ready=true;status('Ready. Calls go out from your lodge number.','ok');if(P.pending){const n=P.pending;P.pending=null;dial(n)}},false);
 c.on('notready',()=>{P.ready=false;status('The phone is not ready. Check your internet connection.','bad')},false);
 c.on('calling',()=>{setState('calling');status('Calling '+(P.number||'')+'…')},false);
 c.on('incomingcall',(x)=>{P.number=(x&&x.from)||'';setState('incoming');status('Incoming call from '+((x&&x.from)||'unknown number'));open()},false);
 c.on('callaccepted',()=>{setState('incall');status('Connected'+(P.number?' to '+P.number:'')+'.','ok');P.t0=Date.now();tick();if($('sp-copilot').checked)coStart()},false);
 c.on('hangup',(h)=>{clearInterval(P.timer);setState('idle');status('Call ended'+(h&&h.reason?': '+h.reason:'')+'.')},false);
 c.on('offline',()=>{P.client=null;P.init=null;P.ready=false;setState('idle');status('The phone session expired. Press Call to reconnect.','bad')},false);
 c.on('closed',()=>{P.ready=false;status("Disconnected from Africa's Talking.","bad")},false);
})().catch(e=>{P.init=null;status((e&&e.message)||T('Could not start the phone.'),'bad');throw e});return P.init}
function norm(n){n=String(n||'').replace(/[^0-9+]/g,'');if(/^0\\d{9}$/.test(n))n='+254'+n.slice(1);else if(/^254\\d{9}$/.test(n))n='+'+n;return n}
function dial(n){n=norm(n);if(!/^\\+\\d{9,15}$/.test(n)){status('Enter a full phone number, e.g. 0712 345 678.','bad');return}P.number=n;$('sp-num').value=n;
 if(!P.ready){P.pending=n;init().catch(()=>{});return}try{P.client.call(n)}catch(e){status('Could not start the call: '+e.message,'bad')}}
function open(){if(window.simuOpen)window.simuOpen('phone')}
$('sp-fab').addEventListener('click',()=>{if(!P.init)init().catch(()=>{})});
$('sp-call').addEventListener('click',()=>dial($('sp-num').value));
$('sp-num').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();dial($('sp-num').value)}});
$('sp-hangup').addEventListener('click',()=>{try{P.client&&P.client.hangup()}catch(e){}setState('idle');status('Call ended.')});
$('sp-answer').addEventListener('click',()=>{try{P.client.answer()}catch(e){status('Could not answer: '+e.message,'bad')}});
$('sp-mute').addEventListener('click',()=>{try{if(P.muted){P.client.unmuteAudio()}else{P.client.muteAudio()}P.muted=!P.muted;$('sp-mute').classList.toggle('on',P.muted);$('sp-mute').querySelector('small').textContent=P.muted?T('Unmute'):T('Mute')}catch(e){}});
document.querySelectorAll('.sp-key').forEach(b=>b.addEventListener('click',()=>{const k=b.dataset.key;if(P.state==='calling'||P.state==='incoming')return;if(P.state==='incall'){try{P.client.dtmf(k)}catch(e){}}else{$('sp-num').value+=k}}));
document.addEventListener('click',e=>{const a=e.target.closest('[data-dial]');if(!a)return;e.preventDefault();open();dial(a.dataset.dial)});
})();
`;

// ── Tokens and styles ──
export { CSS } from "./styles";
import { CSS } from "./styles";

// ── Progressive enhancement: dialogs, confirmations, toasts, filters, copy, live updates ──
const SCRIPT = `
(()=>{
const T=s=>window.SD_TR?window.SD_TR(s):s;
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const ICON_OK='<svg class="i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m4.5 12.5 5 5 10-11"/></svg>';
const ICON_ERR='<svg class="i" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.3"/></svg>';
function toast(text,err){const t=document.createElement('div');t.className='toast'+(err?' err':'');t.innerHTML=(err?ICON_ERR:ICON_OK)+'<span></span>';t.lastChild.textContent=T(text);$('#toasts').appendChild(t);setTimeout(()=>{t.style.opacity='0';t.style.transition='opacity .3s';setTimeout(()=>t.remove(),300)},err?7000:4200)}
window.simuToast=toast;
(()=>{
 const root=document.documentElement,tg=$('#side-toggle'),tip=$('#side-tip'),side=$('#side');if(!tg||!side)return;
 const isMin=()=>root.classList.contains('side-min');
 function hideTip(){if(tip)tip.classList.remove('show')}
 function showTip(el){if(!tip||!matchMedia('(min-width:901px)').matches)return;if(!isMin()&&el.dataset.tipAlways===undefined)return;
  tip.textContent=el.dataset.tip||'';if(el.dataset.tipKey){const k=document.createElement('kbd');k.textContent=el.dataset.tipKey;tip.appendChild(k)}
  const r=el.getBoundingClientRect();tip.style.left=(r.right+12)+'px';tip.style.top=Math.round(r.top+r.height/2-tip.offsetHeight/2)+'px';tip.classList.add('show')}
 function sync(){const min=isMin();tg.setAttribute('aria-expanded',String(!min));const t=min?T('Expand sidebar'):T('Collapse sidebar');tg.setAttribute('aria-label',t);tg.dataset.tip=t}
 function set(min){root.classList.toggle('side-min',min);try{localStorage.setItem('simu.side',min?'min':'open')}catch(e){}sync();hideTip()}
 sync();
 tg.addEventListener('click',()=>{set(!isMin())});
 side.addEventListener('mouseover',e=>{const el=e.target.closest('[data-tip]');if(el)showTip(el)});
 side.addEventListener('mouseout',e=>{if(e.target.closest('[data-tip]'))hideTip()});
 side.addEventListener('focusin',e=>{const el=e.target.closest('[data-tip]');if(el&&el.matches(':focus-visible'))showTip(el)});
 side.addEventListener('focusout',hideTip);
 side.addEventListener('scroll',hideTip,true);
 document.addEventListener('keydown',e=>{if(e.key==='['&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)&&matchMedia('(min-width:901px)').matches){e.preventDefault();set(!isMin())}});
})();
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
const pushOk=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window&&isSecureContext;
function b64k(s){s=s.replace(/-/g,'+').replace(/_/g,'/');const r=atob(s+'='.repeat((4-s.length%4)%4));return Uint8Array.from(r,c=>c.charCodeAt(0))}
async function syncPush(root){
 for(const box of $$('[data-push]',root)){
  const q=s=>box.querySelector(s),on=q('[data-push-on]'),off=q('[data-push-off]');
  if(!pushOk()){q('[data-push-unsupported]').hidden=false;on.hidden=off.hidden=true;continue}
  if(Notification.permission==='denied'){q('[data-push-blocked]').hidden=false;on.hidden=off.hidden=true;continue}
  let sub=null;try{const reg=await navigator.serviceWorker.getRegistration('/');if(reg)sub=await reg.pushManager.getSubscription()}catch(e){}
  on.hidden=!!sub;off.hidden=!sub;
 }
}
document.addEventListener('click',async e=>{
 const on=e.target.closest&&e.target.closest('[data-push-on]'),off=e.target.closest&&e.target.closest('[data-push-off]');
 if(!on&&!off)return;const box=(on||off).closest('[data-push]');const btn=on||off;btn.classList.add('busy');
 try{
  if(on){
   if(await Notification.requestPermission()!=='granted'){toast('Notifications were not allowed.',true);return}
   await navigator.serviceWorker.register('/sw.js',{scope:'/'});const reg=await navigator.serviceWorker.ready;
   const old=await reg.pushManager.getSubscription();if(old)await old.unsubscribe();
   const sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64k(box.dataset.pushKey)});
   const ua=(navigator.userAgentData&&navigator.userAgentData.platform)||navigator.platform||'';
   const r=await fetch(box.dataset.pushSub,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign(sub.toJSON(),{device:ua}))});
   const j=await r.json().catch(()=>({}));if(!j.ok){await sub.unsubscribe();throw new Error(j.error||'the server did not accept it')}
   box.querySelector('[data-push-state]').textContent=j.devices+(j.devices===1?' device gets':' devices get')+' notifications.';
   toast('Notifications are on for this device.');
  }else{
   const reg=await navigator.serviceWorker.getRegistration('/');const sub=reg&&await reg.pushManager.getSubscription();
   if(sub){const r=await fetch(box.dataset.pushUnsub,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint:sub.endpoint})});const j=await r.json().catch(()=>({}));await sub.unsubscribe();if(typeof j.devices==='number')box.querySelector('[data-push-state]').textContent=j.devices?j.devices+(j.devices===1?' device gets':' devices get')+' notifications.':T('No device gets notifications yet.')}
   toast('Notifications are off for this device.');
  }
 }catch(x){toast('Could not change notifications: '+((x&&x.message)||x),true)}
 finally{btn.classList.remove('busy');syncPush(document)}
});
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
 $$('dialog[data-autoshow]',root).forEach(d=>{if(!d.open)try{d.showModal()}catch(e){}});
 syncInstall(root);
 syncPush(root);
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

/** The operator admin sign-in page (a real form, so it works in every browser, app pane and tunnel). */
export function adminLoginPage(o: { next: string; error?: string; off?: boolean }): string {
  const body = o.off
    ? `<h1>Admin panel is off</h1><p class="muted">Set <code>ADMIN_PASSWORD</code> in the server's <code>.env</code> file (different from the dashboard password), then restart Simu Desk.</p>`
    : `<h1>Operator admin</h1><p class="muted">Sign in with the admin password (<code>ADMIN_PASSWORD</code> in the server's <code>.env</code>).</p>
<form method="post" action="/admin/login" class="form" style="margin-top:18px">
<input type="hidden" name="next" value="${h(o.next)}">
${o.error ? `<p class="small" role="alert" style="color:var(--clay)">${h(o.error)}</p>` : ""}
<label class="field"><span class="field-l">Password</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
<div class="form-foot"><button class="btn">Sign in</button></div></form>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Sign in · Simu Desk admin</title><link rel="icon" href="/logo.svg"><style>${CSS}</style></head>
<body><main id="main" class="login-wrap"><div class="panel login-card"><div class="panel-b">
<p class="brand" style="margin-bottom:16px">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></p>${body}</div></div></main></body></html>`;
}
