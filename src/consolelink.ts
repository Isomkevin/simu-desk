// Link to the operator console (console/): this install reports totals and health every few minutes and picks
// up the operator's policy (kill switch, budgets, ceilings, rates).
//
//   install ── POST /api/v1/enrol   (CONSOLE_ENROL_KEY, once)  ──► console  → install token (stored here)
//   install ── POST /api/v1/heartbeat (Bearer install token)    ──► console  → policy
//
// What is sent: version, health, and per lodge its name, spend by type, calls, bookings and budget status.
// Never transcripts, guest names, phone numbers or recordings. If the console can't be reached the install
// keeps its last policy and goes on answering calls.
import { hasGeminiKey } from "./ai/keys";
import { connections } from "./connections";
import { keyHealth, keyUsable } from "./ai/keys";
import { whatsappSipStatus } from "./voice/whatsapp/state";
import { config } from "./config";
import { db } from "./db";
import { properties } from "./repo";
import { log } from "./lib/util";
import { budgetState, getSetting, limitsFor, periodStart, saveLimits, server, setSetting, spendBreakdown } from "./governance";
import { sipStatus } from "./voice/sip/ua";
import { resolveBrains } from "./voice/brains";
import pkg from "../package.json";

export interface ConsolePolicy {
  killSwitch?: boolean;
  serverBudgetMonthKes?: number | null;
  maxCallMinutesCeiling?: number | null;
  maxToolCallsPerCall?: number | null;
  prices?: Record<string, unknown> | null;
  /** Per lodge (by slug): the plan allowance. */
  lodges?: Record<string, { monthBudgetKes?: number | null; dayBudgetKes?: number | null }>;
}

const consoleUrl = () => (process.env.CONSOLE_URL ?? "").trim().replace(/\/+$/, "");
export const consoleEnabled = () => !!consoleUrl() && !!(installToken() || (process.env.CONSOLE_ENROL_KEY ?? "").trim());
const installToken = () => (process.env.CONSOLE_TOKEN ?? "").trim() || getSetting("console_token") || "";

export function installId(): string {
  let id = getSetting("install_id");
  if (!id) {
    id = `inst_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    setSetting("install_id", id);
  }
  return id;
}

export const status = { lastOk: "" as string, lastError: "" as string, managed: false };

/** Totals and health for the console. No personal data. */
export async function snapshot() {
  const month = periodStart("month");
  const lodges = [];
  for (const p of properties.all()) {
    const b = budgetState(p);
    const c = db
      .query<{ n: number; booked: number; mins: number | null }, [number, string]>(
        "SELECT COUNT(*) AS n, SUM(booking_id IS NOT NULL) AS booked, SUM(duration_seconds) / 60.0 AS mins FROM calls WHERE property_id = ? AND started_at >= ? AND mode != 'voice-test' AND is_test = 0",
      )
      .get(p.id, month)!;
    const brains = await resolveBrains(p.id).catch(() => []);
    const alerts = db.query<{ n: number }, [number, string]>("SELECT COUNT(*) AS n FROM budget_alerts WHERE property_id = ? AND sent_at >= ?").get(p.id, month)!.n;
    lodges.push({
      slug: p.slug,
      name: p.name,
      aiEnabled: !!p.ai_enabled,
      brains: brains.map((x) => x.kind),
      monthKes: round(b.month),
      dayKes: round(b.day),
      monthBudgetKes: b.monthBudget,
      dayBudgetKes: b.dayBudget,
      overBudget: b.lodgeOver,
      whenOver: limitsFor(p).overBudget,
      byCategory: Object.fromEntries(spendBreakdown(p.id, month).map((x) => [x.category, round(x.cost)])),
      calls: c.n,
      booked: c.booked ?? 0,
      minutes: Math.round(c.mins ?? 0),
      alerts,
      // Optional per-lodge connections: their state only, never numbers or keys.
      connections: Object.fromEntries(
        (["whatsapp", "mpesa", "mtn_momo", "airtel_money", "irembopay", "paypack"] as const).map((k) => [k, connections.get(p.id, k)?.status ?? null]),
      ),
      whatsappChats: db
        .query<{ n: number }, [number, string]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND started_at >= ? AND provider = 'whatsapp' AND mode = 'chat'")
        .get(p.id, month)!.n,
      whatsappCalls: db
        .query<{ n: number }, [number, string]>("SELECT COUNT(*) AS n FROM calls WHERE property_id = ? AND started_at >= ? AND provider = 'whatsapp' AND mode != 'chat'")
        .get(p.id, month)!.n,
    });
  }
  const sip = sipStatus();
  return {
    installId: installId(),
    name: (process.env.INSTALL_NAME ?? "").trim() || properties.all()[0]?.name || "Simu Desk",
    version: (pkg as { version: string }).version,
    baseUrl: config.publicBaseUrl,
    sentAt: new Date().toISOString(),
    uptimeSec: Math.round(process.uptime()),
    health: {
      sipRegistered: !!sip?.registered,
      sipConfigured: !!config.sip.username,
      atConfigured: !!config.at.apiKey,
      geminiConfigured: hasGeminiKey(),
      killSwitch: server.killSwitch(),
      whatsappListener: whatsappSipStatus().listening,
    },
    // Keys and balances that are used up, refused or running low: labels and states only, never the keys.
    keys: keyHealth
      .all()
      .filter((k) => k.state !== "ok" && (k.state === "low" || !keyUsable(k.ref)) && k.state !== "busy")
      .map((k) => ({
        label: k.label,
        provider: k.provider,
        state: k.state,
        until: k.until,
        lodge: k.property_id ? (properties.byId(k.property_id)?.name ?? null) : null,
        balance: k.provider === "africastalking" && k.balance !== null ? `${k.balance_unit} ${Math.round(k.balance)}` : null,
      })),
    atBalance: (() => {
      const at = keyHealth.get("at:account");
      return at?.balance !== null && at?.balance !== undefined ? { amount: at.balance, currency: at.balance_unit, low: at.state !== "ok" } : null;
    })(),
    lodges,
  };
}
const round = (n: number) => Math.round(n * 100) / 100;

/** Apply the operator's policy. Console values are stored like admin-panel settings, under console_* keys. */
export function applyPolicy(p: ConsolePolicy) {
  const put = (key: string, v: unknown) => setSetting(key, v === null || v === undefined || v === "" ? null : String(v));
  put("console_kill_switch", p.killSwitch ? "1" : null);
  put("console_server_budget_month_kes", p.serverBudgetMonthKes);
  put("console_max_call_minutes_ceiling", p.maxCallMinutesCeiling);
  put("console_max_tool_calls_per_call", p.maxToolCallsPerCall);
  setSetting("console_prices", p.prices ? JSON.stringify(p.prices) : null);
  for (const [slug, l] of Object.entries(p.lodges ?? {})) {
    const lodge = properties.bySlug(slug);
    if (!lodge) continue;
    saveLimits(lodge.id, {
      ...(l.monthBudgetKes !== undefined ? { monthBudgetKes: Number(l.monthBudgetKes) || 0 } : {}),
      ...(l.dayBudgetKes !== undefined ? { dayBudgetKes: Number(l.dayBudgetKes) || 0 } : {}),
    });
  }
  status.managed = true;
}

async function post(path: string, body: unknown, headers: Record<string, string>) {
  const res = await fetch(`${consoleUrl()}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": `SimuDesk/${(pkg as { version: string }).version}`, ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error ?? `console answered ${res.status}`);
  return json;
}

/** One round: enrol if needed, send the heartbeat, apply the policy that comes back. */
export async function syncOnce(): Promise<boolean> {
  if (!consoleUrl()) return false;
  try {
    let token = installToken();
    if (!token) {
      const key = (process.env.CONSOLE_ENROL_KEY ?? "").trim();
      if (!key) return false;
      const snap = await snapshot();
      const r = await post("/api/v1/enrol", { installId: snap.installId, name: snap.name, baseUrl: snap.baseUrl, version: snap.version }, { Authorization: `Bearer ${key}` });
      token = String(r.token ?? "");
      if (!token) throw new Error("console didn't return a token");
      setSetting("console_token", token);
      log.info(`console: enrolled as ${snap.installId}`);
    }
    const r = await post("/api/v1/heartbeat", await snapshot(), { Authorization: `Bearer ${token}` });
    if (r.policy) applyPolicy(r.policy as ConsolePolicy);
    status.lastOk = new Date().toISOString();
    status.lastError = "";
    return true;
  } catch (e) {
    const msg = (e as Error).message;
    if (msg !== status.lastError) log.warn(`console: ${msg} (keeping the last policy)`);
    status.lastError = msg;
    if (/revoked|unknown install|invalid token/i.test(msg)) setSetting("console_token", null);
    return false;
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startConsoleLink() {
  if (!consoleUrl() || timer) return;
  const every = Math.max(30, Number(process.env.CONSOLE_INTERVAL_SEC ?? 300)) * 1000;
  setTimeout(() => void syncOnce(), 5_000).unref?.();
  timer = setInterval(() => void syncOnce(), every);
  (timer as any).unref?.();
  log.info(`console: reporting to ${consoleUrl()} every ${every / 1000}s`);
}
