// Cost governance: what each call costs, who may use the AI, and when to stop.
//
//   meter()        every AI minute, AI request, voice clip, SMS and phone charge → usage_events (KES)
//   admitCall()    at the start of each call: blocklist, calls per caller per day, simultaneous calls,
//                  lodge and server budgets, kill switch → full AI, basic AI, take a message, forward, reject
//   CallGuard      inside a call: length cap with a polite wrap-up, silent-line timeout, booking-step cap
//   checkAlerts()  SMS the owner at 50 / 80 / 100 % of the monthly budget and 100 % of the daily one
//
// AI providers bill in USD and their real rates change, so the AI prices here are estimates the operator
// sets with COST_PRICES. Africa's Talking reports the real cost of each call, which we use when present.
import { AsyncLocalStorage } from "node:async_hooks";
import { db, nowIso, type Property } from "./db";
import { config } from "./config";
import { log } from "./lib/util";

/** Is any AI key usable for this lodge? Set by voice/brains.ts (kept as a hook to avoid an import cycle). */
let aiKeysAvailable: (propertyId: number) => boolean = () => true;
export const setAiKeysCheck = (fn: (propertyId: number) => boolean) => {
  aiKeysAvailable = fn;
};

// ── Prices ─────────────────────────────────────────────────────────────────────────
export interface PriceBook {
  usdToKes: number;
  /** Realtime voice brains, USD per connected minute (audio in + out, blended). */
  voiceUsdPerMin: Record<string, number>;
  /** Text model (turn-by-turn calls, summaries), USD per million tokens. */
  textUsdPerMTokIn: number;
  textUsdPerMTokOut: number;
  /** Text-to-speech, USD per 1,000 characters. */
  ttsUsdPer1kChars: number;
  /** One SMS segment (160 characters), KES. */
  smsKes: number;
  /** Phone minutes when Africa's Talking didn't report a cost, KES per minute. */
  telcoKesPerMin: number;
  /** Dedicated speech-to-text, USD per audio minute, by provider (languages routed away from Gemini). */
  sttUsdPerMin?: Record<string, number>;
  /** Cloud Translation (languages that reason in English), USD per million characters. */
  translateUsdPerMChars?: number;
}

export const DEFAULT_PRICES: PriceBook = {
  usdToKes: 129,
  voiceUsdPerMin: { gemini: 0.03, openai: 0.18, elevenlabs: 0.1, vapi: 0.12, local: 0.01 },
  textUsdPerMTokIn: 0.3,
  textUsdPerMTokOut: 2.5,
  ttsUsdPer1kChars: 0.02,
  smsKes: 0.8,
  telcoKesPerMin: 1.5,
  // Scribe ≈ $0.40/h; Gemini 3.5 Transcribe estimated like Gemini audio input; own GPU server ≈ amortised cost.
  sttUsdPerMin: { elevenlabs: 0.0067, "gemini-transcribe": 0.006, "openai-compatible": 0.002 },
  translateUsdPerMChars: 20,
};

// ── Server settings: changed in the admin panel (stored), else environment, else defaults ──
const settingCache = new Map<string, string | null>();
export function getSetting(key: string): string | null {
  if (settingCache.has(key)) return settingCache.get(key)!;
  let v: string | null = null;
  try {
    v = db.query<{ value: string }, [string]>("SELECT value FROM server_settings WHERE key = ?").get(key)?.value ?? null;
  } catch {}
  settingCache.set(key, v);
  return v;
}
export function setSetting(key: string, value: string | null) {
  if (value === null || value === "") db.query("DELETE FROM server_settings WHERE key = ?").run(key);
  else db.query("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, value, nowIso());
  settingCache.delete(key);
  if (key === "prices" || key === "console_prices") cachedPrices = null;
}

const parsePrices = (raw: string | null | undefined, where: string): Partial<PriceBook> => {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    log.warn(`${where} is not valid JSON; ignoring it`);
    return {};
  }
};

let cachedPrices: PriceBook | null = null;
/** Defaults ← COST_PRICES (environment) ← rates saved in the admin panel. */
export function prices(): PriceBook {
  if (cachedPrices) return cachedPrices;
  const env = parsePrices(process.env.COST_PRICES, "COST_PRICES");
  const saved = parsePrices(getSetting("prices"), "Saved prices");
  const remote = parsePrices(getSetting("console_prices"), "Console prices");
  cachedPrices = {
    ...DEFAULT_PRICES,
    ...env,
    ...saved,
    ...remote,
    voiceUsdPerMin: { ...DEFAULT_PRICES.voiceUsdPerMin, ...(env.voiceUsdPerMin ?? {}), ...(saved.voiceUsdPerMin ?? {}), ...(remote.voiceUsdPerMin ?? {}) },
  };
  return cachedPrices;
}
export const _resetPrices = () => {
  cachedPrices = null;
  settingCache.clear();
};

// ── Usage scope: which lodge and call the current work is for ─────────────────────
export interface UsageScope {
  propertyId: number | null;
  sessionId: string;
  test?: boolean;
}
const scope = new AsyncLocalStorage<UsageScope>();
/** Attribute everything that happens in `fn` (AI requests, voice clips) to this lodge and call. */
export const withUsage = <T>(s: UsageScope, fn: () => T): T => scope.run(s, fn);
/** Same, for the rest of the current request. */
export const enterUsage = (s: UsageScope) => scope.enterWith(s);
export const currentUsage = () => scope.getStore();

// ── Ledger ───────────────────────────────────────────────────────────────────────
export type Category = "ai_voice" | "ai_text" | "tts" | "sms" | "telco" | "test";

export interface UsageEvent {
  propertyId: number | null;
  sessionId?: string;
  category: Category;
  item: string;
  quantity: number;
  unit: string;
  costKes: number;
  actual?: boolean;
}

export function meter(e: UsageEvent) {
  if (!(e.costKes >= 0) || !Number.isFinite(e.costKes)) return;
  try {
    db.query(
      `INSERT INTO usage_events (property_id, session_id, category, item, quantity, unit, cost_kes, actual, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(e.propertyId, e.sessionId ?? "", e.category, e.item, e.quantity, e.unit, Math.round(e.costKes * 10000) / 10000, e.actual ? 1 : 0, nowIso());
    if (e.propertyId && e.costKes > 0) scheduleAlertCheck(e.propertyId);
  } catch (err) {
    log.warn(`metering failed: ${(err as Error).message}`);
  }
}

const usd = (x: number) => x * prices().usdToKes;
const testOr = (c: Category, s?: UsageScope) => (s?.test ? "test" : c);

export function meterVoiceMinutes(propertyId: number, sessionId: string, brainKind: string, seconds: number, test = false) {
  if (seconds <= 0) return;
  const rate = prices().voiceUsdPerMin[brainKind] ?? prices().voiceUsdPerMin.gemini ?? 0;
  meter({ propertyId, sessionId, category: test ? "test" : "ai_voice", item: brainKind, quantity: Math.round(seconds), unit: "seconds", costKes: usd((rate * seconds) / 60) });
}

export function meterTextTokens(model: string, tokensIn: number, tokensOut: number) {
  const s = currentUsage();
  const p = prices();
  const cost = usd((tokensIn * p.textUsdPerMTokIn + tokensOut * p.textUsdPerMTokOut) / 1e6);
  meter({ propertyId: s?.propertyId ?? null, sessionId: s?.sessionId, category: testOr("ai_text", s), item: model, quantity: tokensIn + tokensOut, unit: "tokens", costKes: cost });
}

export function meterTts(chars: number) {
  const s = currentUsage();
  meter({ propertyId: s?.propertyId ?? null, sessionId: s?.sessionId, category: testOr("tts", s), item: "tts", quantity: chars, unit: "characters", costKes: usd((chars / 1000) * prices().ttsUsdPer1kChars) });
}

export function meterSttSeconds(provider: string, seconds: number) {
  if (!(seconds > 0)) return;
  const s = currentUsage();
  const rate = prices().sttUsdPerMin?.[provider] ?? DEFAULT_PRICES.sttUsdPerMin![provider] ?? 0;
  meter({ propertyId: s?.propertyId ?? null, sessionId: s?.sessionId, category: testOr("ai_text", s), item: `stt:${provider}`, quantity: Math.round(seconds), unit: "seconds", costKes: usd((rate * seconds) / 60) });
}

export function meterTranslation(chars: number) {
  if (!(chars > 0)) return;
  const s = currentUsage();
  const rate = prices().translateUsdPerMChars ?? DEFAULT_PRICES.translateUsdPerMChars!;
  meter({ propertyId: s?.propertyId ?? null, sessionId: s?.sessionId, category: testOr("ai_text", s), item: "translate", quantity: chars, unit: "characters", costKes: usd((chars * rate) / 1e6) });
}

export function meterSms(propertyId: number | null, body: string, kind: string) {
  const segments = Math.max(1, Math.ceil(body.length / 160));
  meter({ propertyId, category: "sms", item: kind, quantity: segments, unit: "segments", costKes: segments * prices().smsKes });
}

/** Africa's Talking reports e.g. "KES 1.2500" when a call ends. Falls back to an estimate from the duration. */
export function meterTelco(propertyId: number, sessionId: string, cost: string | undefined, seconds: number | undefined, item = "voice") {
  const m = /([A-Z]{3})\s*([\d.]+)/.exec(cost ?? "");
  if (m) {
    const amount = Number(m[2]);
    const kes = m[1] === "KES" ? amount : m[1] === "USD" ? usd(amount) : amount;
    meter({ propertyId, sessionId, category: "telco", item, quantity: seconds ?? 0, unit: "seconds", costKes: kes, actual: true });
  } else if (seconds && seconds > 0) {
    meter({ propertyId, sessionId, category: "telco", item, quantity: seconds, unit: "seconds", costKes: (seconds / 60) * prices().telcoKesPerMin });
  }
}

// ── Periods (lodge time zone) ─────────────────────────────────────────────────────
function localParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return { day: f, month: f.slice(0, 7) };
}
/** UTC ISO instant of local midnight on the given local date (YYYY-MM-DD). */
function localMidnightIso(date: string): string {
  const guess = new Date(`${date}T00:00:00Z`);
  const tzName = new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, timeZoneName: "longOffset" }).formatToParts(guess).find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(tzName);
  const offMin = m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  return new Date(guess.getTime() - offMin * 60000).toISOString();
}
export const periodStart = (period: "day" | "month", now = new Date()) => {
  const p = localParts(now);
  return localMidnightIso(period === "day" ? p.day : `${p.month}-01`);
};
export const periodKey = (period: "day" | "month", now = new Date()) => (period === "day" ? `day:${localParts(now).day}` : localParts(now).month);

// ── Spend ─────────────────────────────────────────────────────────────────────────
export function spentKes(propertyId: number | null, since: string, opts: { includeTests?: boolean } = {}): number {
  const where = propertyId === null ? "1=1" : "property_id = ?";
  const args: (string | number)[] = propertyId === null ? [since] : [propertyId, since];
  const r = db
    .query<{ s: number | null }, any[]>(`SELECT SUM(cost_kes) AS s FROM usage_events WHERE ${where} AND created_at >= ?${opts.includeTests === false ? " AND category != 'test'" : ""}`)
    .get(...args);
  return r?.s ?? 0;
}

export function spendBreakdown(propertyId: number, since: string) {
  return db
    .query<{ category: Category; cost: number; quantity: number }, [number, string]>(
      `SELECT category, SUM(cost_kes) AS cost, SUM(quantity) AS quantity FROM usage_events WHERE property_id = ? AND created_at >= ? GROUP BY category ORDER BY cost DESC`,
    )
    .all(propertyId, since);
}

export function dailySpend(propertyId: number, days = 30) {
  const since = new Date(Date.now() - days * 86400e3).toISOString();
  return db
    .query<{ day: string; cost: number }, [string, number, string]>(
      `SELECT strftime('%Y-%m-%d', datetime(created_at, ?)) AS day, SUM(cost_kes) AS cost FROM usage_events WHERE property_id = ? AND created_at >= ? GROUP BY day ORDER BY day`,
    )
    .all(`${tzOffsetHours()} hours`, propertyId, since);
}
function tzOffsetHours() {
  const start = new Date(periodStart("day"));
  const local = new Date(`${localParts().day}T00:00:00Z`);
  return Math.round((local.getTime() - start.getTime()) / 3600e3);
}

export function costliestCalls(propertyId: number, since: string, limit = 10) {
  return db
    .query<{ session_id: string; cost: number; caller: string; started_at: string; duration_seconds: number | null; engine: string; booking_id: number | null }, [number, string, number]>(
      `SELECT u.session_id, SUM(u.cost_kes) AS cost, c.caller, c.started_at, c.duration_seconds, c.engine, c.booking_id
       FROM usage_events u JOIN calls c ON c.session_id = u.session_id
       WHERE u.property_id = ? AND u.created_at >= ? AND u.session_id != '' GROUP BY u.session_id ORDER BY cost DESC LIMIT ?`,
    )
    .all(propertyId, since, limit);
}

export const callCost = (sessionId: string) =>
  db.query<{ s: number | null }, [string]>("SELECT SUM(cost_kes) AS s FROM usage_events WHERE session_id = ?").get(sessionId)?.s ?? 0;

// ── Limits ────────────────────────────────────────────────────────────────────────
export type OverBudget = "basic" | "message" | "forward" | "alert";

export interface Limits {
  monthBudgetKes: number; // 0 = no budget
  dayBudgetKes: number;
  overBudget: OverBudget;
  maxCallMinutes: number;
  maxCallsPerCaller: number; // per day, 0 = no limit
  maxConcurrent: number; // 0 = no limit
  maxToolCalls: number;
  blocklist: string[];
}

const envNum = (name: string, def: number) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== undefined && process.env[name] !== "" ? v : def;
};

/** Operator console (console_*) ← admin panel ← environment ← default. */
const settingNum = (key: string, envName: string, def: number) => {
  for (const k of [`console_${key}`, key]) {
    const raw = getSetting(k);
    const v = Number(raw);
    if (raw !== null && Number.isFinite(v)) return v;
  }
  return envNum(envName, def);
};
/** Which layer a server setting currently comes from, for the admin panel. */
export const settingSource = (key: string, envName: string) =>
  getSetting(`console_${key}`) !== null ? "console" : getSetting(key) !== null ? "panel" : process.env[envName] ? "env" : "default";
const truthy = (v: string | null | undefined) => /^(1|true|yes|on)$/i.test(v ?? "");

/**
 * Operator-wide settings, changed in the admin panel (/admin) or the environment. Lodges never see or loosen
 * these. AI_KILL_SWITCH=1 in the environment can't be switched off from the panel (an incident override).
 */
export const server = {
  killSwitch: () => truthy(process.env.AI_KILL_SWITCH) || truthy(getSetting("kill_switch")) || truthy(getSetting("console_kill_switch")),
  killSwitchFromConsole: () => truthy(getSetting("console_kill_switch")),
  killSwitchForcedByEnv: () => truthy(process.env.AI_KILL_SWITCH),
  monthBudgetKes: () => settingNum("server_budget_month_kes", "SERVER_BUDGET_MONTH_KES", 0),
  callMinutesCeiling: () => settingNum("max_call_minutes_ceiling", "MAX_CALL_MINUTES_CEILING", 20),
  toolCallsCeiling: () => settingNum("max_tool_calls_per_call", "MAX_TOOL_CALLS_PER_CALL", 30),
};

export function limitsFor(p: Property): Limits {
  const row = p as Property & Record<string, any>; // columns from migrate(); may be missing on old rows in tests
  return {
    monthBudgetKes: Number(row.budget_month_kes ?? 0),
    dayBudgetKes: Number(row.budget_day_kes ?? 0),
    overBudget: (["basic", "message", "forward", "alert"].includes(String(row.over_budget)) ? row.over_budget : "basic") as OverBudget,
    maxCallMinutes: Math.max(1, Math.min(Number(row.max_call_minutes ?? 10) || 10, server.callMinutesCeiling())),
    maxCallsPerCaller: Number(row.max_calls_per_caller ?? 8),
    maxConcurrent: Number(row.max_concurrent ?? 3),
    maxToolCalls: server.toolCallsCeiling(),
    blocklist: String(row.blocklist ?? "")
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.replace(/\D/g, "").length >= 6),
  };
}

export function saveLimits(propertyId: number, l: Partial<Omit<Limits, "maxToolCalls">>) {
  const sets: string[] = [];
  const args: (string | number)[] = [];
  const put = (col: string, v: string | number | undefined | null) => {
    if (v === null) return;
    if (v === undefined) return;
    sets.push(`${col} = ?`);
    args.push(v);
  };
  put("budget_month_kes", l.monthBudgetKes);
  put("budget_day_kes", l.dayBudgetKes);
  put("over_budget", l.overBudget);
  put("max_call_minutes", l.maxCallMinutes);
  put("max_calls_per_caller", l.maxCallsPerCaller);
  put("max_concurrent", l.maxConcurrent);
  put("blocklist", l.blocklist?.join("\n"));
  if (!sets.length) return;
  db.query(`UPDATE properties SET ${sets.join(", ")} WHERE id = ?`).run(...args, propertyId);
}

export interface BudgetState {
  month: number;
  day: number;
  monthBudget: number;
  dayBudget: number;
  monthPct: number | null;
  dayPct: number | null;
  serverMonth: number;
  serverBudget: number;
  lodgeOver: boolean;
  serverOver: boolean;
}

export function budgetState(p: Property): BudgetState {
  const l = limitsFor(p);
  const month = spentKes(p.id, periodStart("month"), { includeTests: true });
  const day = spentKes(p.id, periodStart("day"), { includeTests: true });
  const serverBudget = server.monthBudgetKes();
  const serverMonth = serverBudget ? spentKes(null, periodStart("month"), { includeTests: true }) : 0;
  return {
    month,
    day,
    monthBudget: l.monthBudgetKes,
    dayBudget: l.dayBudgetKes,
    monthPct: l.monthBudgetKes ? (100 * month) / l.monthBudgetKes : null,
    dayPct: l.dayBudgetKes ? (100 * day) / l.dayBudgetKes : null,
    serverMonth,
    serverBudget,
    lodgeOver: (!!l.monthBudgetKes && month >= l.monthBudgetKes) || (!!l.dayBudgetKes && day >= l.dayBudgetKes),
    serverOver: !!serverBudget && serverMonth >= serverBudget,
  };
}

// ── Admission ─────────────────────────────────────────────────────────────────────
export type Decision = "ai" | "basic" | "message" | "forward" | "reject";
export interface Admission {
  decision: Decision;
  reason: string;
}

const digits = (s: string) => s.replace(/\D/g, "").replace(/^0/, "254");

export function callsToday(propertyId: number, caller: string): number {
  if (!caller) return 0;
  return (
    db.query<{ n: number }, [number, string, string]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND caller = ? AND started_at >= ? AND origin = 'inbound'").get(propertyId, caller, periodStart("day"))?.n ?? 0
  );
}

export function activeAiCalls(propertyId: number): number {
  const since = new Date(Date.now() - 30 * 60000).toISOString();
  return (
    db
      .query<{ n: number }, [number, string]>(
        "SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND status = 'active' AND started_at >= ? AND mode NOT IN ('message', 'forwarded', 'limited', 'voice-test', 'chat')",
      )
      .get(propertyId, since)?.n ?? 0
  );
}

/** Where can't the AI take this call, and what should happen instead. Call before recording the new call. */
export function admitCall(p: Property, caller: string, opts: { ringBack?: boolean } = {}): Admission {
  const l = limitsFor(p);
  const fallback = (why: string): Admission => ({ decision: p.owner_phone && !p.forwarding_enabled ? "forward" : "message", reason: why });
  if (caller && l.blocklist.some((b) => digits(b) === digits(caller))) return { decision: "reject", reason: "blocked number" };
  if (server.killSwitch()) return fallback("AI switched off by the operator (AI_KILL_SWITCH)");
  if (!opts.ringBack && l.maxCallsPerCaller > 0 && callsToday(p.id, caller) >= l.maxCallsPerCaller)
    return { decision: "message", reason: `more than ${l.maxCallsPerCaller} calls from this number today` };
  if (l.maxConcurrent > 0 && activeAiCalls(p.id) >= l.maxConcurrent) return fallback(`${l.maxConcurrent} AI calls already in progress`);
  // Every AI key used up (or waiting for the owner/operator to approve a switch): don't put the guest on a dead line.
  if (!aiKeysAvailable(p.id)) return fallback("every AI key is used up or waiting for approval to switch");
  const b = budgetState(p);
  if (b.serverOver || b.lodgeOver) {
    const why = b.serverOver ? "the server's monthly AI budget is used up" : b.dayBudget && b.day >= b.dayBudget ? "today's AI budget is used up" : "this month's AI budget is used up";
    switch (l.overBudget) {
      case "alert":
        return { decision: "ai", reason: `${why} (alert only)` };
      case "basic":
        return { decision: "basic", reason: why };
      case "forward":
        return fallback(why);
      default:
        return { decision: "message", reason: why };
    }
  }
  return { decision: "ai", reason: "" };
}

/** Ring-backs cost an outbound call each: one per number per day, and none once the budget is used up. */
export function ringBackAllowed(p: Property, guestPhone: string): { ok: boolean; reason: string } {
  if (server.killSwitch()) return { ok: false, reason: "AI switched off by the operator" };
  const today = db
    .query<{ n: number }, [number, string, string]>("SELECT COUNT(*) AS n FROM callbacks WHERE property_id = ? AND guest_phone = ? AND created_at >= ?")
    .get(p.id, guestPhone, periodStart("day"))?.n ?? 0;
  if (today >= 1) return { ok: false, reason: "already rang this number back today" };
  const b = budgetState(p);
  if ((b.lodgeOver || b.serverOver) && limitsFor(p).overBudget !== "alert") return { ok: false, reason: "AI budget used up" };
  return { ok: true, reason: "" };
}

// ── In-call guard ─────────────────────────────────────────────────────────────────
export interface GuardActions {
  /** Tell the AI something (a system note). */
  note(text: string): void;
  /** End the call now. */
  hangup(reason: string): void;
}

/**
 * Watches one live call: asks the AI to wrap up near the length cap and ends it at the cap; checks a silent
 * line; counts booking steps. Time comes from `now` so tests can drive it.
 */
export class CallGuard {
  private timer: ReturnType<typeof setInterval> | null = null;
  private warned = false;
  private finalNote = false;
  private idleWarned = false;
  private lastVoice: number;
  private lastAgent = 0;
  private ended = false;
  readonly maxMs: number;
  toolCalls = 0;

  constructor(
    private limits: Limits,
    private actions: GuardActions,
    private opts: { idle?: boolean; now?: () => number; idleWarnMs?: number; idleEndMs?: number } = {},
  ) {
    this.maxMs = limits.maxCallMinutes * 60000;
    this.lastVoice = this.now();
    this.startedAt = this.now();
  }
  private startedAt: number;
  private now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  start(intervalMs = 1000) {
    this.timer = setInterval(() => this.tick(), intervalMs);
    (this.timer as any).unref?.();
  }

  /** Caller audio, to notice a silent line. */
  heard(pcm: Int16Array) {
    let sum = 0;
    for (let i = 0; i < pcm.length; i += 4) sum += pcm[i]! * pcm[i]!;
    if (Math.sqrt(sum / Math.max(1, pcm.length / 4)) > 400) this.lastVoice = this.now();
  }

  /** The guest said something (transcript). */
  activity() {
    this.lastVoice = this.now();
  }

  /** The receptionist is talking: not a silent line, but not proof the guest is there either. */
  agentSpoke() {
    this.lastAgent = this.now();
  }

  /** Returns an error result when this call has used up its booking steps. */
  toolAllowed(): { error: string; code: string } | null {
    this.toolCalls++;
    if (this.toolCalls <= this.limits.maxToolCalls) return null;
    if (this.toolCalls === this.limits.maxToolCalls + 1)
      this.actions.note("This call has used its limit of booking steps. Don't call any more tools: tell the guest the owner will follow up by SMS or phone, then say goodbye.");
    return { error: "This call has reached its limit of booking steps.", code: "limit_reached" };
  }

  tick() {
    if (this.ended) return;
    const t = this.now() - this.startedAt;
    const wrapAt = Math.max(this.maxMs - 120_000, this.maxMs * 0.8);
    if (!this.warned && t >= wrapAt) {
      this.warned = true;
      this.actions.note(
        `This call has gone on for ${Math.round(t / 60000)} minutes and will end soon. Start wrapping up: confirm any booking that is ready, offer to send remaining details by SMS, and say goodbye within the next minute or so.`,
      );
    }
    if (!this.finalNote && t >= this.maxMs) {
      this.finalNote = true;
      this.actions.note("Time is up for this call. Thank the guest and say goodbye now, in one short sentence.");
    }
    if (t >= this.maxMs + 15_000) return this.end(`reached the ${this.limits.maxCallMinutes}-minute limit`);
    if (this.opts.idle) {
      const quiet = this.now() - Math.max(this.lastVoice, this.lastAgent); // nobody has spoken
      const guestQuiet = this.now() - this.lastVoice; // the guest hasn't spoken
      const warnMs = this.opts.idleWarnMs ?? 25_000;
      if (!this.idleWarned && quiet >= warnMs) {
        this.idleWarned = true;
        this.actions.note("The line has been silent for a while. Ask once whether the guest is still there.");
      }
      if (guestQuiet < warnMs) this.idleWarned = false;
      if (guestQuiet >= (this.opts.idleEndMs ?? 60_000)) return this.end("silent line");
    }
  }

  private end(reason: string) {
    this.ended = true;
    this.stop();
    this.actions.hangup(reason);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

// ── Budget alerts ─────────────────────────────────────────────────────────────────
const pendingChecks = new Set<number>();
function scheduleAlertCheck(propertyId: number) {
  if (pendingChecks.has(propertyId)) return;
  pendingChecks.add(propertyId);
  setTimeout(() => {
    pendingChecks.delete(propertyId);
    checkAlerts(propertyId).catch((e) => log.warn(`budget alert: ${(e as Error).message}`));
  }, 500).unref?.();
}

type AlertSender = (to: string, body: string, propertyId: number) => Promise<unknown>;
let alertSender: AlertSender | null = null;
/** Set by the SMS module (avoids an import cycle). */
export const setAlertSender = (fn: AlertSender) => (alertSender = fn);

/** SMS the owner once per threshold per period. Returns the thresholds that fired. */
export async function checkAlerts(propertyId: number): Promise<string[]> {
  const p = db.query<Property, [number]>("SELECT * FROM properties WHERE id = ?").get(propertyId);
  if (!p) return [];
  const b = budgetState(p);
  const l = limitsFor(p);
  const fired: string[] = [];
  const once = (period: string, threshold: number) =>
    db.query("INSERT OR IGNORE INTO budget_alerts (property_id, period, threshold, sent_at) VALUES (?, ?, ?, ?)").run(propertyId, period, threshold, nowIso()).changes > 0;
  const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
  const after =
    l.overBudget === "alert"
      ? "Calls will keep being answered by the AI."
      : l.overBudget === "basic"
        ? "Calls now use the basic voice flow."
        : l.overBudget === "forward"
          ? "Calls now ring your phone."
          : "Callers now leave a message and you get an SMS.";
  if (b.monthPct !== null) {
    for (const t of [50, 80, 100]) {
      if (b.monthPct >= t && once(periodKey("month"), t)) {
        fired.push(`month:${t}`);
        const msg =
          t < 100
            ? `Simu Desk: ${p.name} has used ${t}% of this month's AI budget (${kes(b.month)} of ${kes(b.monthBudget)}).`
            : `Simu Desk: ${p.name} has used this month's AI budget (${kes(b.monthBudget)}). ${after} Raise it under Spend in the dashboard.`;
        if (p.owner_phone && alertSender) await alertSender(p.owner_phone, msg, p.id);
        log.warn(msg);
      }
    }
  }
  if (b.dayPct !== null && b.dayPct >= 100 && once(periodKey("day"), 100)) {
    fired.push("day:100");
    const msg = `Simu Desk: ${p.name} has used today's AI budget (${kes(b.dayBudget)}). ${after}`;
    if (p.owner_phone && alertSender) await alertSender(p.owner_phone, msg, p.id);
    log.warn(msg);
  }
  return fired;
}
