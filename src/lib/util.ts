import { config } from "../config";

/** Normalises Kenyan numbers to +2547XXXXXXXX / +2541XXXXXXXX. Leaves other international numbers as +<digits>. */
/** E.164 form. Local numbers ("0788 123 456") take the lodge's country code, Kenya's (254) by default. */
export function normalizePhone(raw: string | undefined | null, dial = "254"): string {
  if (!raw) return "";
  let d = String(raw).replace(/[^\d+]/g, "");
  if (d.startsWith("+")) return "+" + d.slice(1).replace(/\D/g, "");
  d = d.replace(/\D/g, "");
  if (d.startsWith("00")) return "+" + d.slice(2);
  if (d.startsWith(dial) && d.length > 9) return "+" + d;
  if (d.startsWith("254") && d.length === 12) return "+" + d;
  if (d.startsWith("0") && d.length === 10) return "+" + dial + d.slice(1);
  if ((d.startsWith("7") || d.startsWith("1")) && d.length === 9) return "+" + dial + d;
  return d ? "+" + d : "";
}

/** M-Pesa wants 2547XXXXXXXX with no plus sign. */
export const mpesaPhone = (phone: string) => normalizePhone(phone).replace(/^\+/, "");

/** Today's date (YYYY-MM-DD) in the property's timezone. */
export function today(tz = config.timezone, base = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(base);
}

export function addDays(date: string, days: number): string {
  const d = new Date(date + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function nightsBetween(checkIn: string, checkOut: string): number {
  const a = Date.parse(checkIn + "T00:00:00Z");
  const b = Date.parse(checkOut + "T00:00:00Z");
  return Math.round((b - a) / 86_400_000);
}

export function eachNight(checkIn: string, checkOut: string): string[] {
  const out: string[] = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}

export const isIsoDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

/** "Fri 28 Nov" style label for SMS and speech. */
export function prettyDate(date: string): string {
  const d = new Date(date + "T12:00:00Z");
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export const money = (amount: number, currency = "KES") => `${currency} ${Math.round(amount).toLocaleString("en-KE")}`;

/** Short human-friendly booking reference, e.g. SD-7K3Q. No 0/O/1/I to keep it readable over the phone. */
export function bookingRef(): string {
  const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return "SD-" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export function slugify(s: string): string {
  return s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_-]+/g, "-").slice(0, 60);
}

export const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export const escapeHtml = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const log = {
  info: (msg: string, extra?: unknown) => console.log(`[${new Date().toISOString()}] ${msg}`, extra ?? ""),
  warn: (msg: string, extra?: unknown) => console.warn(`[${new Date().toISOString()}] WARN ${msg}`, extra ?? ""),
  error: (msg: string, extra?: unknown) => console.error(`[${new Date().toISOString()}] ERROR ${msg}`, extra ?? ""),
};
