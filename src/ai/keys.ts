// AI keys and account balances: which are working, running low, used up or refused, and which key calls should
// use when one runs out.
//
//  • Every key has a reference ("ref"): a lodge's voice brain is "conn:<id>", an env brain "env:<kind>", a server
//    Gemini key "env:gemini:<fingerprint>" (GEMINI_API_KEY, GEMINI_API_KEYS) or "srv:<id>" (added in the admin panel).
//  • Failures are classified from the provider's own answer: used up for the day (quota/credits), busy for a
//    minute (rate limit), or refused (wrong key). A used-up key is skipped until its quota resets.
//  • Switching: keys belong to a lodge (its own brains) or to the server (the operator's keys). When the first key
//    of a list is used up, calls move to the nearest working key (same provider first). With automatic switching
//    on (the default), that happens straight away and the owner (lodge keys) or operator (server keys) sees a
//    notice with a Cancel button. With it off, the notice asks first and nothing switches until approved.
import { config } from "../config";
import { db, nowIso } from "../db";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import { log } from "../lib/util";

export type KeyProvider = "gemini" | "openai" | "elevenlabs" | "local" | "vapi" | "africastalking";
export type KeyState = "ok" | "low" | "busy" | "exhausted" | "invalid";
export type Scope = "lodge" | "server";

export const PROVIDER_NAME: Record<KeyProvider, string> = {
  gemini: "Google Gemini",
  openai: "OpenAI",
  elevenlabs: "ElevenLabs",
  local: "Self-hosted voice",
  vapi: "Vapi",
  africastalking: "Africa's Talking",
};

export interface KeyRef {
  ref: string;
  provider: KeyProvider;
  label: string;
  propertyId?: number | null;
}

export interface KeyHealth {
  ref: string;
  provider: KeyProvider;
  label: string;
  property_id: number | null;
  state: KeyState;
  detail: string;
  until: string | null;
  used_day: string;
  used_today: number;
  balance: number | null;
  balance_limit: number | null;
  balance_unit: string;
  last_ok_at: string | null;
  last_error_at: string | null;
  notified_at: string | null;
  updated_at: string;
}

// ── Classifying failures ────────────────────────────────────────────────────────────────────────────────────

export type FailureKind = "exhausted" | "busy" | "invalid" | "other";

/** Next midnight in California, when Gemini's daily quotas reset. */
export function nextGeminiReset(now = new Date()): Date {
  const pt = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const offset = now.getTime() - pt.getTime();
  const next = new Date(pt);
  next.setHours(24, 0, 0, 0);
  return new Date(next.getTime() + offset + 60_000);
}

/** What a provider's error means for the key. Works on HTTP answers and on realtime close reasons. */
export function classifyFailure(provider: KeyProvider, message: string, status = 0): { kind: FailureKind; until: Date | null; detail: string } {
  const m = message.toLowerCase();
  const now = Date.now();
  if (
    status === 401 ||
    status === 403 ||
    /api key not valid|invalid api key|invalid_api_key|incorrect api key|api_key_invalid|unauthori[sz]ed|permission[_ ]denied|invalid authentication|invalid x-api-key|api key expired|key (was )?revoked/.test(m)
  )
    return { kind: "invalid", until: new Date(now + 60 * 60_000), detail: "The provider refused this key" };
  const daily = /per ?day|perday|daily|insufficient_quota|insufficient quota|billing|credit|balance|quota_exceeded|exceeded your current quota|payment required|out of (credits|characters)|character limit|limit reached|plan limit/.test(m);
  const quota = status === 429 || status === 402 || /quota|resource[_ ]exhausted|rate[_ ]limit|too many requests|1011.*exceed/.test(m) || daily;
  if (!quota) return { kind: "other", until: null, detail: message.slice(0, 200) };
  // Google words every 429 as "exceeded your current quota … billing details"; a per-minute limit says so and
  // gives a retry delay. That is a short wait on one model, not a key used up for the day.
  const retryIn = m.match(/retry in ([\d.]+)\s*s/);
  const perMinute = /per ?minute|perminute|per_minute/.test(m) || (retryIn && Number(retryIn[1]) < 600 && !/per ?day|perday/.test(m));
  if (perMinute && status !== 402)
    return { kind: "busy", until: new Date(now + Math.max(5, Math.min(120, Number(retryIn?.[1] ?? 20))) * 1000), detail: "Too many requests for now (rate limit)" };
  if (daily || status === 402) {
    const until = provider === "gemini" ? nextGeminiReset() : new Date(now + 6 * 3600_000);
    return { kind: "exhausted", until, detail: provider === "gemini" ? "Daily quota used up" : "Credits or quota used up" };
  }
  return { kind: "busy", until: new Date(now + 20_000), detail: "Too many requests for now (rate limit)" };
}

// ── Health records ──────────────────────────────────────────────────────────────────────────────────────────

const today = () => new Date().toISOString().slice(0, 10);

// Older builds took Google's per-minute 429 for a day's quota and parked the key until the reset: undo that
// (once, on first use: the table may not exist yet when this module loads).
let healed = false;
function healParkedKeys() {
  if (healed) return;
  healed = true;
  try {
    db.query(
    "UPDATE key_health SET state = 'ok', until = NULL, detail = '' WHERE state = 'exhausted' AND provider = 'gemini' AND (lower(detail) LIKE '%per minute%' OR lower(detail) LIKE '%retry in%' OR lower(detail) LIKE '%free_tier_requests%' OR (lower(detail) LIKE '%quota exceeded for metric%' AND lower(detail) NOT LIKE '%per_day%' AND lower(detail) NOT LIKE '%perday%'))",
  ).run();
  } catch {}
}

export const keyHealth = {
  get: (ref: string) => db.query<KeyHealth, [string]>("SELECT * FROM key_health WHERE ref = ?").get(ref) ?? null,
  all: () => db.query<KeyHealth, []>("SELECT * FROM key_health ORDER BY property_id IS NOT NULL, property_id, ref").all(),
  forProperty: (propertyId: number) => db.query<KeyHealth, [number]>("SELECT * FROM key_health WHERE property_id = ? ORDER BY ref").all(propertyId),
  ensure(k: KeyRef): KeyHealth {
    db.query(
      `INSERT INTO key_health (ref, provider, label, property_id, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(ref) DO UPDATE SET label = excluded.label, provider = excluded.provider, property_id = excluded.property_id`,
    ).run(k.ref, k.provider, k.label, k.propertyId ?? null, nowIso());
    return keyHealth.get(k.ref)!;
  },
  reset(ref: string) {
    db.query("UPDATE key_health SET state = 'ok', detail = '', until = NULL, updated_at = ? WHERE ref = ?").run(nowIso(), ref);
  },
  remove(ref: string) {
    db.query("DELETE FROM key_health WHERE ref = ?").run(ref);
  },
};

/** Can calls use this key right now? Unknown keys can. */
export function keyUsable(ref: string): boolean {
  const h = keyHealth.get(ref);
  if (!h || h.state === "ok" || h.state === "low") return true;
  return !!h.until && Date.parse(h.until) <= Date.now();
}

/** Plain words for the state, e.g. "Used up until 10:01". */
export function describeState(h: Pick<KeyHealth, "state" | "until" | "detail">): string {
  const when = h.until ? new Date(h.until) : null;
  const at = when ? when.toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Nairobi" }) : "";
  switch (h.state) {
    case "exhausted":
      return `Used up${at ? `, back ${at} EAT` : ""}`;
    case "busy":
      return "Busy for a minute (rate limit)";
    case "invalid":
      return "Refused: check the key";
    case "low":
      return h.detail || "Running low";
    default:
      return "Working";
  }
}

export type Notifier = (event: { key: KeyRef; state: KeyState; detail: string; until: Date | null }) => void;
const notifiers: Notifier[] = [];
/** Called when a key becomes used up, refused or low (SMS to the owner, etc.). */
export const onKeyProblem = (fn: Notifier) => notifiers.push(fn);

/** Record a failure. Returns what kind it was ("other" leaves the key alone). */
export function reportKeyFailure(k: KeyRef, message: string, status = 0): FailureKind {
  const c = classifyFailure(k.provider, message, status);
  if (c.kind === "other") return c.kind;
  const before = keyHealth.ensure(k);
  const state: KeyState = c.kind === "busy" ? "busy" : c.kind;
  db.query("UPDATE key_health SET state = ?, detail = ?, until = ?, last_error_at = ?, updated_at = ? WHERE ref = ?").run(
    state,
    `${c.detail}: ${message}`.slice(0, 300),
    c.until?.toISOString() ?? null,
    nowIso(),
    nowIso(),
    k.ref,
  );
  if (before.state !== state || !keyUsable(k.ref)) {
    if (before.state !== state) log.warn(`keys: ${k.label} (${PROVIDER_NAME[k.provider]}) is now ${state}: ${message.slice(0, 160)}`);
    if (state !== "busy" && before.state !== state) for (const n of notifiers) try { n({ key: k, state, detail: c.detail, until: c.until }); } catch (e) { log.error("key notifier", e); }
  }
  return c.kind;
}

/** A request with this key worked: clear an old problem, count the use. */
export function reportKeyOk(k: KeyRef, uses = 1, dailyLimit = 0) {
  const h = keyHealth.ensure(k);
  const day = today();
  const used = (h.used_day === day ? h.used_today : 0) + uses;
  let state: KeyState = h.state === "low" || h.state === "ok" ? "ok" : "ok";
  let detail = "";
  let until: string | null = null;
  if (dailyLimit > 0 && used >= dailyLimit) {
    state = "exhausted";
    detail = `Used ${used} of ${dailyLimit} requests today`;
    until = (k.provider === "gemini" ? nextGeminiReset() : new Date(Date.now() + 6 * 3600_000)).toISOString();
  } else if (dailyLimit > 0 && used >= dailyLimit * 0.8) {
    state = "low";
    detail = `Used ${used} of ${dailyLimit} requests today`;
  }
  if (h.state !== state && (h.state === "exhausted" || h.state === "invalid" || h.state === "busy")) log.info(`keys: ${k.label} is working again`);
  db.query("UPDATE key_health SET state = ?, detail = ?, until = ?, used_day = ?, used_today = ?, last_ok_at = ?, updated_at = ? WHERE ref = ?").run(
    state,
    detail,
    until,
    day,
    used,
    nowIso(),
    nowIso(),
    k.ref,
  );
  if (state !== h.state && (state === "low" || state === "exhausted")) for (const n of notifiers) try { n({ key: k, state, detail, until: until ? new Date(until) : null }); } catch {}
}

/** Account balances we can read (Africa's Talking credit, ElevenLabs characters). `lowAt`: fraction or amount. */
export function reportBalance(k: KeyRef, o: { balance: number; limit?: number | null; unit: string; low: boolean; empty: boolean; until?: Date | null; detail: string }) {
  const h = keyHealth.ensure(k);
  const state: KeyState = o.empty ? "exhausted" : o.low ? "low" : "ok";
  db.query(
    "UPDATE key_health SET state = ?, detail = ?, until = ?, balance = ?, balance_limit = ?, balance_unit = ?, last_ok_at = ?, updated_at = ? WHERE ref = ?",
  ).run(state, o.detail, o.empty ? (o.until ?? new Date(Date.now() + 30 * 60_000)).toISOString() : null, o.balance, o.limit ?? null, o.unit, nowIso(), nowIso(), k.ref);
  if (state !== h.state && state !== "ok") for (const n of notifiers) try { n({ key: k, state, detail: o.detail, until: o.until ?? null }); } catch {}
}

// ── The server's Gemini keys (GEMINI_API_KEY, GEMINI_API_KEYS, and ones added in the admin panel) ──────────────

export interface ServerKey extends KeyRef {
  key: string;
  dailyLimit: number;
  source: "env" | "admin";
  id?: number;
}

interface AiKeyRow {
  id: number;
  provider: string;
  label: string;
  secret: string;
  priority: number;
  enabled: number;
  daily_limit: number;
  created_at: string;
}

let adminKeys: ServerKey[] = [];

/** Load the admin-added keys into memory (decrypting them). Call at boot and after changes. */
export async function loadServerKeys(): Promise<void> {
  const rows = db.query<AiKeyRow, []>("SELECT * FROM ai_keys WHERE enabled = 1 ORDER BY priority, id").all();
  const out: ServerKey[] = [];
  for (const r of rows) {
    try {
      out.push({ ref: `srv:${r.id}`, id: r.id, provider: r.provider as KeyProvider, label: r.label || `Gemini key #${r.id}`, key: await decryptSecret(r.secret), dailyLimit: r.daily_limit, source: "admin" });
    } catch (e) {
      log.error(`keys: cannot decrypt admin key ${r.id}`, e);
    }
  }
  adminKeys = out;
}

const fingerprint = (key: string) => new Bun.CryptoHasher("sha256").update(key).digest("hex").slice(0, 10);

/** The server's Gemini keys in the order they are used. */
export function serverGeminiKeys(): ServerKey[] {
  const env = [config.ai.geminiApiKey, ...config.ai.geminiApiKeys].filter(Boolean);
  const seen = new Set<string>();
  const list: ServerKey[] = [];
  env.forEach((key, i) => {
    if (seen.has(key)) return;
    seen.add(key);
    list.push({
      // By a fingerprint of the key, not its position, so a key keeps its history when the list changes.
      ref: `env:gemini:${fingerprint(key)}`,
      provider: "gemini",
      label: i === 0 && key === config.ai.geminiApiKey ? "Gemini key 1 (GEMINI_API_KEY)" : `Gemini key ${list.length + 1} (GEMINI_API_KEYS)`,
      key,
      dailyLimit: config.ai.geminiDailyLimit,
      source: "env",
    });
  });
  for (const k of adminKeys) if (k.provider === "gemini" && !seen.has(k.key)) (seen.add(k.key), list.push(k));
  return list;
}

/** Is any Gemini key configured on this server (working or not)? */
export const hasGeminiKey = () => serverGeminiKeys().length > 0;

export const adminKeyStore = {
  list: () => db.query<AiKeyRow, []>("SELECT * FROM ai_keys ORDER BY priority, id").all(),
  async add(provider: KeyProvider, label: string, key: string, dailyLimit = 0) {
    const next = (db.query<{ p: number | null }, []>("SELECT MAX(priority) AS p FROM ai_keys").get()?.p ?? -1) + 1;
    db.query("INSERT INTO ai_keys (provider, label, secret, priority, daily_limit, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(
      provider,
      label,
      await encryptSecret(key),
      next,
      dailyLimit,
      nowIso(),
    );
    await loadServerKeys();
  },
  async setEnabled(id: number, on: boolean) {
    db.query("UPDATE ai_keys SET enabled = ? WHERE id = ?").run(on ? 1 : 0, id);
    await loadServerKeys();
  },
  async setLimit(id: number, dailyLimit: number) {
    db.query("UPDATE ai_keys SET daily_limit = ? WHERE id = ?").run(Math.max(0, dailyLimit), id);
    await loadServerKeys();
  },
  async remove(id: number) {
    db.query("DELETE FROM ai_keys WHERE id = ?").run(id);
    keyHealth.remove(`srv:${id}`);
    await loadServerKeys();
  },
  async move(id: number, dir: -1 | 1) {
    const list = adminKeyStore.list();
    const i = list.findIndex((r) => r.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    list.forEach((r, k) => db.query("UPDATE ai_keys SET priority = ? WHERE id = ?").run(k, r.id));
    await loadServerKeys();
  },
};

// ── Switching ───────────────────────────────────────────────────────────────────────────────────────────────

export interface KeySwitch {
  id: number;
  scope: Scope;
  property_id: number | null;
  from_ref: string;
  from_label: string;
  to_ref: string;
  to_label: string;
  reason: string;
  state: "auto" | "pending" | "approved" | "cancelled" | "ended";
  seen: number;
  created_at: string;
  decided_at: string | null;
}

const settingValue = (key: string): string | null => {
  try {
    return db.query<{ value: string }, [string]>("SELECT value FROM server_settings WHERE key = ?").get(key)?.value ?? null;
  } catch {
    return null;
  }
};

/** Switch automatically (true) or ask first (false). Lodges follow the server unless the operator set them. */
export function autoSwitch(scope: Scope, propertyId?: number | null): boolean {
  if (scope === "lodge" && propertyId) {
    const own = settingValue(`auto_switch_keys:${propertyId}`);
    if (own === "1" || own === "0") return own === "1";
  }
  return settingValue("auto_switch_keys") !== "0";
}

export function lodgeSwitchSetting(propertyId: number): "follow" | "auto" | "ask" {
  const v = settingValue(`auto_switch_keys:${propertyId}`);
  return v === "1" ? "auto" : v === "0" ? "ask" : "follow";
}

const openStates = "('auto', 'pending', 'approved', 'cancelled')";
/** WHERE clause for one lodge's (or the server's) switches; property_id -1 stands for the server. */
const scopeId = (scope: Scope, pid: number | null) => (scope === "lodge" ? (pid ?? 0) : -1);
const SCOPE_WHERE = "COALESCE(property_id, -1) = ? AND scope = ?";

function openSwitches(scope: Scope, pid: number | null): KeySwitch[] {
  return db
    .query<KeySwitch, [number, string]>(`SELECT * FROM key_switches WHERE ${SCOPE_WHERE} AND state IN ${openStates} ORDER BY id`)
    .all(scopeId(scope, pid), scope);
}

export const keySwitches = {
  byId: (id: number) => db.query<KeySwitch, [number]>("SELECT * FROM key_switches WHERE id = ?").get(id) ?? null,
  /** Unread notices: done automatically (with a Cancel button) or waiting for approval. Newest first. */
  notices(scope: Scope, pid: number | null): KeySwitch[] {
    return openSwitches(scope, pid)
      .filter((s) => (s.state === "auto" && !s.seen) || s.state === "pending")
      .reverse();
  },
  recent(limit = 30): (KeySwitch & { lodge: string | null })[] {
    return db
      .query<KeySwitch & { lodge: string | null }, [number]>(
        "SELECT s.*, p.name AS lodge FROM key_switches s LEFT JOIN properties p ON p.id = s.property_id ORDER BY s.id DESC LIMIT ?",
      )
      .all(limit);
  },
  acknowledge: (id: number) => db.query("UPDATE key_switches SET seen = 1 WHERE id = ?").run(id),
  approve: (id: number) => db.query("UPDATE key_switches SET state = 'approved', seen = 1, decided_at = ? WHERE id = ? AND state IN ('pending', 'auto')").run(nowIso(), id),
  /** Don't use that key while the first one is used up. The next nearest key, if any, is offered instead. */
  cancel: (id: number) => db.query("UPDATE key_switches SET state = 'cancelled', seen = 1, decided_at = ? WHERE id = ? AND state IN ('pending', 'auto', 'approved')").run(nowIso(), id),
};

/**
 * Which of these keys calls may use now, best first. `ordered` is the owner's (or operator's) order; the first
 * one is the main key. Records a switch notice when calls have to move off the main key.
 */
/**
 * Keys parked only for a per-minute limit. Google counts those per model, so a call to another model may still
 * go through on them: used after the healthy keys, never before.
 */
export function rateLimitedKeys<T extends KeyRef>(ordered: T[]): T[] {
  return ordered.filter((k) => keyHealth.get(k.ref)?.state === "busy");
}

export function pickKeys<T extends KeyRef>(scope: Scope, propertyId: number | null, ordered: T[], opts: { record?: boolean } = {}): T[] {
  healParkedKeys();
  const pid = scope === "lodge" ? (propertyId ?? null) : null;
  const main = ordered[0];
  if (!main) return [];
  const open = openSwitches(scope, pid);
  const cancelled = new Set(open.filter((s) => s.state === "cancelled").map((s) => s.to_ref));
  const approved = new Set(open.filter((s) => s.state === "approved" || s.state === "auto").map((s) => s.to_ref));
  const auto = autoSwitch(scope, pid);
  const healthy = ordered.filter((k) => keyUsable(k.ref) && !cancelled.has(k.ref));
  const allowed = (k: T) => k === main || auto || approved.has(k.ref);

  if (keyUsable(main.ref)) {
    // The main key works again: close any switch notices, so the next run-out asks afresh.
    if (open.length && opts.record !== false)
      db.query(`UPDATE key_switches SET state = 'ended', decided_at = ? WHERE ${SCOPE_WHERE} AND state IN ${openStates}`).run(nowIso(), scopeId(scope, pid), scope);
    return healthy.filter((k) => k === main || auto || approved.has(k.ref));
  }

  // The main key is used up: nearest first = same provider as the main key, then the rest in order.
  const rest = healthy.filter((k) => k !== main);
  const nearest = [...rest.filter((k) => k.provider === main.provider), ...rest.filter((k) => k.provider !== main.provider)];
  const usable = nearest.filter(allowed);
  const target = nearest[0];
  if (target && opts.record !== false) {
    const already = open.some((s) => s.to_ref === target.ref && s.state !== "cancelled");
    if (!already && (auto || !usable.length)) {
      const h = keyHealth.get(main.ref);
      db.query(
        "INSERT INTO key_switches (scope, property_id, from_ref, from_label, to_ref, to_label, reason, state, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(scope, pid, main.ref, main.label, target.ref, target.label, h ? describeState(h) : "Used up", auto ? "auto" : "pending", nowIso());
      log.warn(`keys: ${main.label} is used up; ${auto ? "switched" : "asking to switch"} to ${target.label}${pid ? ` for lodge ${pid}` : ""}`);
    }
  }
  return usable;
}

/** Plain-language status line for a key in a list, with its health. */
export function healthOf(ref: string): KeyHealth | null {
  return keyHealth.get(ref);
}
