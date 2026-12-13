// Lodge rules the owner sets: the cancellation policy guests are told, which booking actions the receptionist may
// finish on its own and which wait for the owner's OK, and a map pin sent with directions.
// Everything here is read fresh from the database on each use, so an edit applies to the very next tool call.
import type { Property } from "./db";
import { faqs, properties } from "./repo";

export type Approval = "auto" | "owner";
export type RefundRule = "policy" | "owner";
export interface Approvals {
  /** New bookings: the receptionist confirms them (and asks for the deposit), or reserves the room and waits. */
  book: Approval;
  /** Date, room or guest-count changes to existing bookings. */
  change: Approval;
  /** Cancellations. */
  cancel: Approval;
  /** What guests hear about refunds: what the policy says, or nothing until the owner decides. The owner always sends the money. */
  refund: RefundRule;
}

export const DEFAULT_APPROVALS: Approvals = { book: "auto", change: "auto", cancel: "auto", refund: "owner" };

export const APPROVAL_LABELS: Record<keyof Omit<Approvals, "refund">, { title: string; auto: string; owner: string }> = {
  book: {
    title: "New bookings",
    auto: "Confirms them and asks for the deposit straight away.",
    owner: "Reserves the room, then waits for your OK before confirming or asking for money.",
  },
  change: {
    title: "Changes to dates, rooms or guests",
    auto: "Moves the booking if the new dates are free.",
    owner: "Takes the request and waits for your OK. The new dates aren't held until you approve.",
  },
  cancel: {
    title: "Cancellations",
    auto: "Cancels after reading the policy and getting a clear yes.",
    owner: "Takes the request and waits for your OK. The booking stays until you approve.",
  },
};

export const REFUND_LABELS: Record<RefundRule, string> = {
  policy: "It tells the guest what your policy says they get back. You send the money.",
  owner: "It promises nothing. You decide each refund and send the money.",
};

/** The lodge as it is now in the database (a call's copy can be minutes old). */
export const fresh = (p: Property): Property => properties.byId(p.id) ?? p;

/**
 * The call's copy of the lodge with the owner's rules as they are now. Only the rules are refreshed: some callers
 * pass a modified copy on purpose (trying a language before saving it).
 */
export function withLiveRules(p: Property): Property {
  const now = properties.byId(p.id);
  return now ? { ...p, cancellation_policy: now.cancellation_policy, approvals: now.approvals, map_link: now.map_link } : p;
}

export function approvals(p: Pick<Property, "approvals">): Approvals {
  let raw: Partial<Approvals> = {};
  try {
    raw = p.approvals ? JSON.parse(p.approvals) : {};
  } catch {}
  const pick = <T extends string>(v: unknown, ok: readonly T[], d: T): T => (ok.includes(v as T) ? (v as T) : d);
  return {
    book: pick(raw.book, ["auto", "owner"] as const, DEFAULT_APPROVALS.book),
    change: pick(raw.change, ["auto", "owner"] as const, DEFAULT_APPROVALS.change),
    cancel: pick(raw.cancel, ["auto", "owner"] as const, DEFAULT_APPROVALS.cancel),
    refund: pick(raw.refund, ["policy", "owner"] as const, DEFAULT_APPROVALS.refund),
  };
}

export const needsOwner = (p: Property, action: "book" | "change" | "cancel") => approvals(fresh(p))[action] === "owner";

/** The cancellation policy guests are told: the owner's text, else the cancellation answer under common questions. */
export function cancellationPolicy(p: Property): string {
  const own = (p.cancellation_policy ?? "").trim();
  if (own) return own;
  const faq = faqs.forProperty(p.id).find((f) => /cancel/i.test(f.question));
  return faq?.answer.trim() ?? "";
}

// ── Map pin ──
const MAP_HOSTS = /(^|\.)(google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl|apple\.com|bing\.com|openstreetmap\.org|waze\.com|here\.com|what3words\.com|w3w\.co)$/i;

/**
 * Turns what the owner pasted into a link guests can tap: a map link as is, "lat, lng" coordinates into a Google Maps
 * link. Returns an error for anything else, so a typo isn't texted to every guest.
 */
export function normalizeMapLink(input: string): { link: string } | { error: string } {
  const v = input.trim();
  if (!v) return { link: "" };
  const coords = v.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (coords) {
    const lat = Number(coords[1]);
    const lng = Number(coords[2]);
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return { error: "Those coordinates are off the map. Paste them as latitude, longitude." };
    return { link: `https://maps.google.com/?q=${lat},${lng}` };
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
  } catch {
    return { error: "That isn't a link. Copy the share link from Google Maps, Apple Maps or Bing Maps, or paste coordinates." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { error: "Use a web link (https://…)." };
  if (!MAP_HOSTS.test(url.hostname)) return { error: `${url.hostname} isn't a map site. Use a Google Maps, Apple Maps, Bing Maps, OpenStreetMap or Waze link.` };
  url.protocol = "https:";
  return { link: url.toString() };
}

/** Directions for a text message: the owner's words (shortened) and the map pin. */
export function directionsForText(p: Property, max = 120): string {
  const words = p.directions.trim();
  const short = words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
  const pin = (p.map_link ?? "").trim();
  return [short, pin].filter(Boolean).join(" ");
}

/** The rules as plain lines for the receptionist's briefing. */
export function rulesForPrompt(p: Property): string {
  const a = approvals(p);
  const owner = p.owner_name || "the owner";
  const policy = cancellationPolicy(p);
  const lines = [
    a.book === "owner"
      ? `- New bookings need ${owner}'s OK. When the guest confirms, confirm_booking reserves the room and passes it to ${owner}; tell them ${owner} will confirm by text shortly and that no payment is needed yet.`
      : "- You may confirm new bookings yourself once the guest says yes.",
    a.change === "owner"
      ? `- Changes to existing bookings need ${owner}'s OK: change_booking passes the request on. Tell the guest ${owner} will reply by text; don't say it's done.`
      : "- You may change existing bookings yourself if the new dates are free.",
    a.cancel === "owner"
      ? `- Cancellations need ${owner}'s OK: cancel_booking passes the request on. Tell the guest ${owner} will reply by text; the booking stands until then.`
      : "- You may cancel bookings yourself after the policy and a clear yes.",
    a.refund === "policy"
      ? `- Refunds: tell the guest what the policy says they get back. ${owner} sends any refund; never say it has been sent.`
      : `- Refunds: promise nothing. Say ${owner} decides refunds and will be in touch.`,
  ];
  return `CANCELLATION POLICY: ${policy || `None written down. Don't make one up; say ${owner} will explain.`}\n\nWHAT NEEDS ${owner.toUpperCase()}'S OK:\n${lines.join("\n")}`;
}
