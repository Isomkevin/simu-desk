// Simu Desk operator console: every install in one place, behind its own sign-in.
//
//   installs ──heartbeat──► /api/v1/*      (bearer install token; enrolment with a shared enrol key)
//   operator ──browser────► /, /installs/:id, /settings, /audit   (email + password + authenticator code)
import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { CSS } from "../src/web/styles";
import { LOGO_SVG } from "../src/web/brand";
import { audit, db, now, randomToken, setSetting, setting, sha256 } from "./db";
import {
  SESSION_COOKIE,
  adminByEmail,
  adminCount,
  clearFailures,
  createAdmin,
  createSession,
  endSession,
  noteFailure,
  otpauthUri,
  purgeSessions,
  sessionFor,
  throttled,
  verifyTotp,
  type Admin,
} from "./auth";

// ── Types the installs send (see src/consolelink.ts) ─────────────────────────────
interface LodgeSnap {
  slug: string;
  name: string;
  aiEnabled: boolean;
  brains: string[];
  monthKes: number;
  dayKes: number;
  monthBudgetKes: number;
  dayBudgetKes: number;
  overBudget: boolean;
  whenOver: string;
  byCategory: Record<string, number>;
  calls: number;
  booked: number;
  minutes: number;
  alerts: number;
  /** Optional connections (v0.4+): "ok", "saved", "error", or null when not set up. */
  connections?: { whatsapp?: string | null; mpesa?: string | null; mtn_momo?: string | null; airtel_money?: string | null; irembopay?: string | null; paypack?: string | null };
  whatsappCalls?: number;
  whatsappChats?: number;
}
interface Snapshot {
  installId: string;
  name: string;
  version: string;
  baseUrl: string;
  sentAt: string;
  uptimeSec: number;
  health: { sipRegistered: boolean; sipConfigured: boolean; atConfigured: boolean; geminiConfigured: boolean; killSwitch: boolean; whatsappListener?: boolean };
  lodges: LodgeSnap[];
  /** Keys and balances used up, refused or running low (v0.5+). Labels and states only. */
  keys?: { label: string; provider: string; state: string; until: string | null; lodge: string | null; balance: string | null }[];
  atBalance?: { amount: number; currency: string; low: boolean } | null;
}
interface InstallRow {
  id: string;
  name: string;
  base_url: string;
  version: string;
  token_hash: string;
  revoked: number;
  created_at: string;
  last_seen: string | null;
  snapshot: string;
}
export interface Policy {
  killSwitch?: boolean;
  serverBudgetMonthKes?: number | null;
  maxCallMinutesCeiling?: number | null;
  maxToolCallsPerCall?: number | null;
  prices?: Record<string, unknown> | null;
  lodges?: Record<string, { monthBudgetKes?: number | null; dayBudgetKes?: number | null }>;
}

const STALE_MS = 15 * 60_000;
const h = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const kes = (n: number) => `KES ${n < 100 ? (n || 0).toFixed(2) : Math.round(n).toLocaleString("en-KE")}`;
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} d ago`;
};
const badge = (tone: string, text: string) => `<span class="badge ${tone}">${h(text)}</span>`;
const snap = (r: InstallRow): Snapshot | null => {
  try {
    const s = JSON.parse(r.snapshot);
    return s && s.installId ? s : null;
  } catch {
    return null;
  }
};
const installs = () => db.query<InstallRow, []>("SELECT * FROM installs ORDER BY COALESCE(last_seen, created_at) DESC").all();
const install = (id: string) => db.query<InstallRow, [string]>("SELECT * FROM installs WHERE id = ?").get(id) ?? null;

export function policyOf(scope: string): Policy {
  try {
    return JSON.parse(db.query<{ json: string }, [string]>("SELECT json FROM policies WHERE scope = ?").get(scope)?.json ?? "{}");
  } catch {
    return {};
  }
}
function savePolicy(scope: string, p: Policy) {
  db.query("INSERT INTO policies (scope, json, updated_at) VALUES (?, ?, ?) ON CONFLICT(scope) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at").run(scope, JSON.stringify(p), now());
}
/** What an install receives: the global policy, with the install's own values on top. Kill switch: either one. */
export function effectivePolicy(installId: string): Policy {
  const g = policyOf("global");
  const i = policyOf(installId);
  return {
    killSwitch: !!(g.killSwitch || i.killSwitch),
    serverBudgetMonthKes: i.serverBudgetMonthKes ?? g.serverBudgetMonthKes ?? null,
    maxCallMinutesCeiling: i.maxCallMinutesCeiling ?? g.maxCallMinutesCeiling ?? null,
    maxToolCallsPerCall: i.maxToolCallsPerCall ?? g.maxToolCallsPerCall ?? null,
    prices: g.prices ?? null,
    lodges: i.lodges ?? {},
  };
}

function health(r: InstallRow, s: Snapshot | null): string {
  if (r.revoked) return badge("muted", "Revoked");
  if (!r.last_seen || !s) return badge("muted", "Never reported");
  if (Date.now() - Date.parse(r.last_seen) > STALE_MS) return badge("bad", "Not reporting");
  if (s.health.killSwitch) return badge("bad", "AI off");
  if (s.lodges.some((l) => l.overBudget)) return badge("warn", "Over budget");
  if (s.health.sipConfigured && !s.health.sipRegistered) return badge("warn", "SIP down");
  if (s.keys?.some((k) => k.state === "exhausted" || k.state === "invalid")) return badge("bad", s.keys.some((k) => k.provider === "africastalking" && k.state === "exhausted") ? "AT credit empty" : "Key used up");
  if (s.keys?.some((k) => k.state === "low")) return badge("warn", s.keys.some((k) => k.provider === "africastalking" && k.state === "low") ? "AT credit low" : "Key running low");
  // Optional connections only count against health once a lodge set one up and it broke.
  if (s.lodges.some((l) => Object.values(l.connections ?? {}).includes("error"))) return badge("warn", "A connection is failing");
  if (s.health.whatsappListener === false && s.lodges.some((l) => l.connections?.whatsapp === "ok")) return badge("warn", "WhatsApp not listening");
  return badge("ok", "Healthy");
}

// ── Layout ───────────────────────────────────────────────────────────────────────
const NAV = [
  ["/", "Installs"],
  ["/settings", "Settings"],
  ["/audit", "Audit log"],
] as const;
function page(title: string, body: string, o: { active?: string; admin?: Admin | null; bare?: boolean } = {}) {
  const nav = NAV.map(([href, label]) => `<a class="nav-a${o.active === href ? " on" : ""}" href="${href}"><span>${label}</span></a>`).join("");
  const shell = o.bare
    ? `<main id="main" class="console-bare">${body}</main>`
    : `<div class="app"><aside class="side"><a class="brand" href="/">${LOGO_SVG.replace("<svg", '<svg width="30" height="30"')}<span>Simu Desk</span></a><p class="lodge-name">Operator console</p>
<nav><div class="nav-g">${nav}</div></nav>
<form method="post" action="/logout" class="console-out"><span class="muted small">${h(o.admin?.email ?? "")}</span><button class="btn btn-quiet btn-sm">Sign out</button></form></aside>
<div class="col"><header class="top"><a class="brand" href="/">${LOGO_SVG.replace("<svg", '<svg width="28" height="28"')}<span>Console</span></a><form method="post" action="/logout"><button class="btn btn-quiet btn-sm">Sign out</button></form></header><main id="main">${body}</main></div></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${h(title)} · Simu Desk console</title><link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO_SVG)}">
<style>${CSS}
.console-bare{max-width:420px;margin:10vh auto;padding:0 20px}.console-out{margin-top:auto;display:grid;gap:6px;padding-top:16px}
.flash{padding:10px 14px;border-radius:var(--r-m);margin-bottom:16px;font-size:14px;background:var(--forest-tint,#E7F2EC);border:1px solid #BFDCCB}.flash.err{background:#FBEAE6;border-color:#EBB8AC;color:#7A2414}
.secret{font-family:ui-monospace,Menlo,monospace;font-size:15px;letter-spacing:.06em;word-break:break-all;padding:10px 12px;background:var(--sunk);border-radius:var(--r-s)}
.tbl{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.tbl th{text-align:left;font-weight:550;color:var(--ink2);padding:6px 10px 6px 0;border-bottom:1px solid var(--line)}.tbl td{padding:8px 10px 8px 0;border-bottom:1px solid var(--line)}.tbl .num{text-align:right;white-space:nowrap}.tbl-wrap{overflow-x:auto}
.banner{padding:12px 16px;border-radius:var(--r-m);margin-bottom:16px;font-size:14px;border:1px solid var(--line)}.banner.bad{background:#FBEAE6;border-color:#EBB8AC;color:#7A2414}
</style></head><body>${shell}</body></html>`;
}
const flash = (c: any) => {
  const m = c.req.query("msg");
  const e = c.req.query("err");
  return `${m ? `<div class="flash" role="status">${h(m)}</div>` : ""}${e ? `<div class="flash err" role="alert">${h(e)}</div>` : ""}`;
};
const go = (c: any, path: string, f: { msg?: string; err?: string } = {}) => {
  const u = new URL(path, "http://x");
  if (f.msg) u.searchParams.set("msg", f.msg);
  if (f.err) u.searchParams.set("err", f.err);
  return c.redirect(u.pathname + u.search);
};
const ipOf = (c: any) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || c.env?.ip || "";

// ── App ──────────────────────────────────────────────────────────────────────────
export const consoleApp = new Hono<{ Variables: { admin: Admin } }>();

consoleApp.use("*", async (c, next) => {
  await next();
  c.header("X-Frame-Options", "DENY");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "same-origin"); // "no-referrer" would make browsers send Origin: null on our own forms
  c.header("Cache-Control", "no-store");
});

consoleApp.get("/health", (c) => c.json({ ok: true }));

// ── API for installs ─────────────────────────────────────────────────────────────
const bearer = (c: any) => (c.req.header("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();

consoleApp.post("/api/v1/enrol", async (c) => {
  const key = bearer(c);
  const want = setting("enrol_key_hash");
  if (!want || !key || sha256(key) !== want) return c.json({ error: "invalid enrol key" }, 401);
  const b = (await c.req.json().catch(() => ({}))) as Partial<Snapshot>;
  const id = String(b.installId ?? "").slice(0, 64);
  if (!/^inst_[\w-]{6,}$/.test(id)) return c.json({ error: "bad install id" }, 400);
  const existing = install(id);
  if (existing?.revoked) return c.json({ error: "install revoked" }, 403);
  const token = randomToken("sdi");
  if (existing) db.query("UPDATE installs SET token_hash = ?, name = ?, base_url = ?, version = ? WHERE id = ?").run(sha256(token), String(b.name ?? existing.name).slice(0, 120), String(b.baseUrl ?? "").slice(0, 300), String(b.version ?? "").slice(0, 30), id);
  else
    db.query("INSERT INTO installs (id, name, base_url, version, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)").run(id, String(b.name ?? "Simu Desk").slice(0, 120), String(b.baseUrl ?? "").slice(0, 300), String(b.version ?? "").slice(0, 30), sha256(token), now());
  audit("install", existing ? "re-enrolled" : "enrolled", `${id} ${b.name ?? ""} ${b.baseUrl ?? ""}`, ipOf(c));
  return c.json({ token });
});

consoleApp.post("/api/v1/heartbeat", async (c) => {
  const token = bearer(c);
  const row = token ? db.query<InstallRow, [string]>("SELECT * FROM installs WHERE token_hash = ?").get(sha256(token)) : null;
  if (!row) return c.json({ error: "invalid token" }, 401);
  if (row.revoked) return c.json({ error: "install revoked" }, 401);
  const raw = await c.req.text();
  if (raw.length > 512_000) return c.json({ error: "too large" }, 413);
  let s: Snapshot;
  try {
    s = JSON.parse(raw);
  } catch {
    return c.json({ error: "bad json" }, 400);
  }
  if (s.installId !== row.id || !Array.isArray(s.lodges)) return c.json({ error: "snapshot doesn't match this install" }, 400);
  const t = now();
  db.query("UPDATE installs SET name = ?, base_url = ?, version = ?, last_seen = ?, snapshot = ? WHERE id = ?").run(String(s.name).slice(0, 120), String(s.baseUrl).slice(0, 300), String(s.version).slice(0, 30), t, raw, row.id);
  const tot = s.lodges.reduce((a, l) => ({ kes: a.kes + (l.monthKes || 0), calls: a.calls + (l.calls || 0), booked: a.booked + (l.booked || 0) }), { kes: 0, calls: 0, booked: 0 });
  db.query(
    "INSERT INTO install_days (install_id, day, month_kes, calls, booked) VALUES (?, ?, ?, ?, ?) ON CONFLICT(install_id, day) DO UPDATE SET month_kes = excluded.month_kes, calls = excluded.calls, booked = excluded.booked",
  ).run(row.id, t.slice(0, 10), tot.kes, tot.calls, tot.booked);
  return c.json({ ok: true, policy: effectivePolicy(row.id) });
});

// ── Sign-in, first-run setup ─────────────────────────────────────────────────────
const cookieOpts = (c: any, maxAgeSec: number) => ({
  httpOnly: true,
  sameSite: "Strict" as const,
  secure: (c.req.header("x-forwarded-proto") ?? new URL(c.req.url).protocol.replace(":", "")) === "https",
  path: "/",
  maxAge: maxAgeSec,
});

/** Forms must come from this site (SameSite cookies already block most cross-site posts; this is belt and braces). */
consoleApp.use("*", async (c, next) => {
  if (c.req.method === "POST" && !c.req.path.startsWith("/api/")) {
    const origin = c.req.header("origin");
    if (origin) {
      let host = "";
      try {
        host = new URL(origin).host;
      } catch {}
      if (host !== (c.req.header("x-forwarded-host") ?? c.req.header("host"))) return c.text("Forbidden", 403);
    }
  }
  return next();
});

export function setupToken(): string {
  const env = (process.env.CONSOLE_SETUP_TOKEN ?? "").trim();
  if (env) return env;
  let t = setting("setup_token");
  if (!t) {
    t = randomToken("setup", 12);
    setSetting("setup_token", t);
  }
  return t;
}

consoleApp.get("/setup", (c) => {
  if (adminCount() > 0) return c.redirect("/login");
  const form = `<h1>Set up the console</h1><p class="muted">Create the operator account. You'll need the setup token printed in the console's log on first start (or CONSOLE_SETUP_TOKEN).</p>${flash(c)}
<form method="post" class="form" style="margin-top:16px">
<label class="field"><span class="field-l">Setup token</span><input name="setup" required autocomplete="off"></label>
<label class="field"><span class="field-l">Your email</span><input name="email" type="email" required autocomplete="username"></label>
<label class="field"><span class="field-l">Password</span><input name="password" type="password" minlength="12" required autocomplete="new-password"><span class="field-h">At least 12 characters.</span></label>
<button class="btn">Create account</button></form>`;
  return c.html(page("Set up", form, { bare: true }));
});
consoleApp.post("/setup", async (c) => {
  if (adminCount() > 0) return c.redirect("/login");
  const f = await c.req.parseBody();
  if (String(f.setup ?? "") !== setupToken()) return go(c, "/setup", { err: "That setup token isn't right." });
  const email = String(f.email ?? "").trim();
  const pw = String(f.password ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return go(c, "/setup", { err: "Enter a valid email." });
  if (pw.length < 12) return go(c, "/setup", { err: "Use a password of at least 12 characters." });
  const admin = await createAdmin(email, pw);
  db.query("DELETE FROM settings WHERE key = 'setup_token'").run();
  audit(admin.email, "created operator account", "", ipOf(c));
  setCookie(c, SESSION_COOKIE, createSession(admin.id, "password", ipOf(c)), cookieOpts(c, 900));
  return c.redirect("/login/2fa");
});

consoleApp.get("/login", (c) => {
  if (adminCount() === 0) return c.redirect("/setup");
  return c.html(
    page(
      "Sign in",
      `<h1>Simu Desk console</h1>${flash(c)}<form method="post" class="form" style="margin-top:16px">
<label class="field"><span class="field-l">Email</span><input name="email" type="email" required autocomplete="username"></label>
<label class="field"><span class="field-l">Password</span><input name="password" type="password" required autocomplete="current-password"></label>
<button class="btn">Continue</button></form>`,
      { bare: true },
    ),
  );
});
consoleApp.post("/login", async (c) => {
  const ip = ipOf(c);
  if (throttled(ip)) return go(c, "/login", { err: "Too many attempts. Try again in 15 minutes." });
  const f = await c.req.parseBody();
  const admin = adminByEmail(String(f.email ?? ""));
  const ok = admin ? await Bun.password.verify(String(f.password ?? ""), admin.pass_hash) : (await Bun.password.hash("x"), false);
  if (!admin || !ok) {
    noteFailure(ip);
    audit(String(f.email ?? "").slice(0, 80), "failed sign-in", "password", ip);
    return go(c, "/login", { err: "Email or password isn't right." });
  }
  setCookie(c, SESSION_COOKIE, createSession(admin.id, "password", ip), cookieOpts(c, 900));
  return c.redirect("/login/2fa");
});

consoleApp.get("/login/2fa", (c) => {
  const s = sessionFor(getCookie(c, SESSION_COOKIE));
  if (!s) return c.redirect("/login");
  const enrol = !s.admin.totp_enabled;
  const body = enrol
    ? `<h1>Add an authenticator</h1><p class="muted">Every sign-in needs a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). Add this key, then enter the 6-digit code it shows.</p>${flash(c)}
<p class="field-l" style="margin-top:14px">Key</p><p class="secret">${h(s.admin.totp_secret.replace(/(.{4})/g, "$1 ").trim())}</p>
<p class="small"><a href="${h(otpauthUri(s.admin.totp_secret, s.admin.email))}">Open in an authenticator app on this device</a></p>`
    : `<h1>Enter your code</h1><p class="muted">From your authenticator app.</p>${flash(c)}`;
  return c.html(
    page(
      "Authenticator",
      `${body}<form method="post" class="form" style="margin-top:14px"><label class="field"><span class="field-l">6-digit code</span><input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,7}" required autofocus></label><button class="btn">${enrol ? "Turn on and sign in" : "Sign in"}</button></form>`,
      { bare: true },
    ),
  );
});
consoleApp.post("/login/2fa", async (c) => {
  const ip = ipOf(c);
  const tok = getCookie(c, SESSION_COOKIE);
  const s = sessionFor(tok);
  if (!s) return c.redirect("/login");
  if (throttled(ip)) return go(c, "/login/2fa", { err: "Too many attempts. Try again in 15 minutes." });
  const code = String((await c.req.parseBody()).code ?? "");
  if (!verifyTotp(s.admin.totp_secret, code)) {
    noteFailure(ip);
    audit(s.admin.email, "failed sign-in", "code", ip);
    return go(c, "/login/2fa", { err: "That code isn't right. Check your phone's clock if it keeps failing." });
  }
  clearFailures(ip);
  if (!s.admin.totp_enabled) {
    db.query("UPDATE admins SET totp_enabled = 1 WHERE id = ?").run(s.admin.id);
    audit(s.admin.email, "turned on authenticator", "", ip);
  }
  endSession(tok);
  purgeSessions();
  setCookie(c, SESSION_COOKIE, createSession(s.admin.id, "full", ip), cookieOpts(c, 12 * 3600));
  audit(s.admin.email, "signed in", "", ip);
  return c.redirect("/");
});

consoleApp.post("/logout", (c) => {
  endSession(getCookie(c, SESSION_COOKIE));
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.redirect("/login");
});

// Everything below needs a full session.
consoleApp.use("*", async (c, next) => {
  const p = c.req.path;
  if (p.startsWith("/api/") || p === "/health" || p.startsWith("/login") || p === "/setup" || p === "/logout") return next();
  if (adminCount() === 0) return c.redirect("/setup");
  const s = sessionFor(getCookie(c, SESSION_COOKIE));
  if (!s) return c.redirect("/login");
  if (s.stage !== "full") return c.redirect("/login/2fa");
  c.set("admin", s.admin);
  return next();
});

// ── Installs ─────────────────────────────────────────────────────────────────────
consoleApp.get("/", (c) => {
  const rows = installs().map((r) => ({ r, s: snap(r) }));
  const live = rows.filter(({ r }) => !r.revoked);
  const sum = (f: (l: LodgeSnap) => number) => live.reduce((a, { s }) => a + (s?.lodges.reduce((x, l) => x + (f(l) || 0), 0) ?? 0), 0);
  const total = sum((l) => l.monthKes);
  const calls = sum((l) => l.calls);
  const booked = sum((l) => l.booked);
  const lodges = sum(() => 1);
  const g = policyOf("global");
  const table = rows.length
    ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Install</th><th>Status</th><th>Version</th><th class="num">Lodges</th><th class="num">This month</th><th class="num">Calls</th><th class="num">Booked</th><th class="num">Per booking</th><th>Last report</th></tr></thead><tbody>${rows
        .map(({ r, s }) => {
          const m = s?.lodges.reduce((a, l) => a + l.monthKes, 0) ?? 0;
          const b = s?.lodges.reduce((a, l) => a + l.booked, 0) ?? 0;
          return `<tr><td><a href="/installs/${encodeURIComponent(r.id)}">${h(r.name || r.id)}</a><br><span class="muted">${h(r.base_url.replace(/^https?:\/\//, ""))}</span></td><td>${health(r, s)}</td><td>${h(r.version)}</td><td class="num">${s?.lodges.length ?? "–"}</td><td class="num">${kes(m)}</td><td class="num">${s?.lodges.reduce((a, l) => a + l.calls, 0) ?? "–"}</td><td class="num">${b}</td><td class="num">${b ? kes(m / b) : "–"}</td><td>${ago(r.last_seen)}</td></tr>`;
        })
        .join("")}</tbody></table></div>`
    : `<div class="panel-b"><p>No installs yet. Give new installs <code>CONSOLE_URL</code> and the enrol key from <a href="/settings">Settings</a>; they appear here after their first report.</p></div>`;
  const body = `<div class="ph"><div><h1>Installs</h1><p class="ph-sub">Every Simu Desk that reports to this console.</p></div></div>${flash(c)}
${g.killSwitch ? `<div class="banner bad">The AI is switched off on every install from Settings.</div>` : ""}
<div class="facts"><div class="fact"><div class="fact-n num">${live.length}</div><div class="fact-l">${live.length === 1 ? "install" : "installs"}, ${lodges} ${lodges === 1 ? "lodge" : "lodges"}</div></div>
<div class="fact"><div class="fact-n num">${kes(total)}</div><div class="fact-l">AI and phone spend this month</div></div>
<div class="fact"><div class="fact-n num">${calls}</div><div class="fact-l">calls this month</div></div>
<div class="fact"><div class="fact-n num">${booked ? kes(total / booked) : "–"}</div><div class="fact-l">cost per booking</div></div></div>
<section class="panel"><header class="panel-h"><div><h2>Installs</h2></div></header><div class="panel-flush">${table}</div></section>`;
  return c.html(page("Installs", body, { active: "/", admin: c.get("admin") }));
});

/** Optional connections a lodge has set up. Nothing set up is normal, not a problem. */
function connectionChips(l: LodgeSnap): string {
  const names: [keyof NonNullable<LodgeSnap["connections"]>, string][] = [
    ["whatsapp", "WhatsApp"],
    ["mpesa", "M-Pesa"],
    ["mtn_momo", "MTN MoMo"],
    ["airtel_money", "Airtel"],
    ["irembopay", "IremboPay"],
    ["paypack", "Paypack"],
  ];
  const chips = names
    .filter(([k]) => l.connections?.[k])
    .map(([k, label]) => {
      const st = l.connections![k];
      return st === "ok" ? badge("ok", label) : st === "error" ? badge("bad", `${label}: failing`) : badge("muted", `${label}: not connected`);
    });
  const calls =
    (l.whatsappCalls ? ` <span class="muted">${l.whatsappCalls} WhatsApp call${l.whatsappCalls === 1 ? "" : "s"}</span>` : "") +
    (l.whatsappChats ? ` <span class="muted">${l.whatsappChats} WhatsApp chat${l.whatsappChats === 1 ? "" : "s"}</span>` : "");
  return chips.length ? chips.join(" ") + calls : `<span class="muted">–</span>`;
}

const KEY_STATE: Record<string, string> = { exhausted: "used up", invalid: "refused", low: "running low" };
/** Keys and balances this install reported as used up, refused or low. */
function keysList(s: Snapshot | null): string {
  const at = s?.atBalance ? `<p class="small" style="margin-top:10px">Africa's Talking credit: <b>${h(s.atBalance.currency)} ${Math.round(s.atBalance.amount).toLocaleString("en-KE")}</b>${s.atBalance.low ? ` ${badge("warn", "Low")}` : ""}</p>` : "";
  const keys = s?.keys ?? [];
  if (!keys.length) return at + (s && "keys" in s ? `<p class="muted small" style="margin-top:6px">Every AI key is working.</p>` : "");
  return `${at}<p class="small" style="margin-top:10px;font-weight:600">Keys that need attention</p><ul class="plain small">${keys
    .map(
      (k) =>
        `<li>${h(k.lodge ? `${k.lodge}: ` : "")}${h(k.label)}: <b>${KEY_STATE[k.state] ?? h(k.state)}</b>${k.until && k.state === "exhausted" ? ` until ${h(new Date(k.until).toISOString().slice(0, 16).replace("T", " "))} UTC` : ""}${k.balance ? ` (${h(k.balance)})` : ""}</li>`,
    )
    .join("")}</ul><p class="muted small">Details and spare keys: the install's admin panel → Keys and balances.</p>`;
}

consoleApp.get("/installs/:id", (c) => {
  const r = install(c.req.param("id"));
  if (!r) return go(c, "/", { err: "No such install." });
  const s = snap(r);
  const ip = policyOf(r.id);
  const days = db.query<{ day: string; month_kes: number }, [string]>("SELECT day, month_kes FROM install_days WHERE install_id = ? ORDER BY day DESC LIMIT 31").all(r.id).reverse();
  const lodges = s?.lodges ?? [];
  const lodgeRows = lodges.length
    ? `<div class="tbl-wrap"><table class="tbl small"><thead><tr><th>Lodge</th><th>Brains</th><th class="num">This month</th><th class="num">Today</th><th class="num">Calls</th><th class="num">Booked</th><th class="num">Minutes</th><th>Connections</th><th>When over</th><th>Status</th></tr></thead><tbody>${lodges
        .map(
          (l) =>
            `<tr><td>${h(l.name)}${l.aiEnabled ? "" : ` ${badge("muted", "AI off")}`}</td><td>${h(l.brains.join(", ") || "–")}</td><td class="num">${kes(l.monthKes)}${l.monthBudgetKes ? ` / ${kes(l.monthBudgetKes)}` : ""}</td><td class="num">${kes(l.dayKes)}${l.dayBudgetKes ? ` / ${kes(l.dayBudgetKes)}` : ""}</td><td class="num">${l.calls}</td><td class="num">${l.booked}</td><td class="num">${l.minutes}</td><td>${connectionChips(l)}</td><td>${h(l.whenOver)}</td><td>${l.overBudget ? badge("bad", "Over budget") : l.monthBudgetKes && l.monthKes >= 0.8 * l.monthBudgetKes ? badge("warn", "Near budget") : badge("ok", "OK")}</td></tr>`,
        )
        .join("")}</tbody></table></div>`
    : `<div class="panel-b"><p class="muted">No report yet.</p></div>`;
  const hl = s?.health;
  const healthList = hl
    ? `<ul class="plain small"><li>Phone line (SIP): ${hl.sipConfigured ? (hl.sipRegistered ? "registered" : "<b>not registered</b>") : "not used"}</li><li>Africa's Talking key: ${hl.atConfigured ? "set" : "<b>missing</b>"}</li><li>Gemini key: ${hl.geminiConfigured ? "set" : "missing"}</li><li>AI: ${hl.killSwitch ? "<b>switched off</b>" : "on"}</li>${
        hl.whatsappListener === undefined
          ? ""
          : `<li>WhatsApp calls (optional): ${hl.whatsappListener ? "listening on 5061" : lodges.some((l) => l.connections?.whatsapp) ? "<b>not listening</b>" : "not set up"}</li>`
      }<li>Up for ${Math.round((s!.uptimeSec || 0) / 3600)} h, version ${h(s!.version)}</li></ul>`
    : `<p class="muted small">No report yet.</p>`;
  const num = (name: string, v: unknown, ph = "Use the global setting") => `<input name="${name}" type="number" min="0" step="any" value="${v ?? ""}" placeholder="${ph}">`;
  const lodgeBudgets = lodges
    .map(
      (l) =>
        `<div class="grid g-3" style="gap:12px;align-items:end"><p style="margin:0 0 10px">${h(l.name)}</p><label class="field"><span class="field-l">Monthly budget (KES)</span>${num(`m_${l.slug}`, ip.lodges?.[l.slug]?.monthBudgetKes, "Set at the install")}</label><label class="field"><span class="field-l">Daily budget (KES)</span>${num(`d_${l.slug}`, ip.lodges?.[l.slug]?.dayBudgetKes, "Set at the install")}</label></div>`,
    )
    .join("");
  const max = Math.max(1, ...days.map((d) => d.month_kes));
  const body = `<div class="ph"><div><h1>${h(r.name || r.id)}</h1><p class="ph-sub"><a href="/">All installs</a> · ${r.base_url ? `<a href="${h(r.base_url)}/admin" target="_blank" rel="noopener">Open its admin panel</a> · ` : ""}<code>${h(r.id)}</code></p></div><div>${health(r, s)}</div></div>${flash(c)}
<div class="grid g-main">
<section class="panel"><header class="panel-h"><div><h2>Spend this month</h2><p class="panel-sub">Month to date, by day</p></div></header><div class="panel-b"><div class="spark" style="display:flex;align-items:flex-end;gap:2px;height:80px">${days.map((d) => `<i style="flex:1;background:var(--forest);opacity:.8;border-radius:2px 2px 0 0;height:${Math.max(3, Math.round((d.month_kes / max) * 100))}%" title="${d.day}: ${kes(d.month_kes)}"></i>`).join("")}</div><p class="muted small">Last report ${ago(r.last_seen)}.</p></div></section>
<section class="panel"><header class="panel-h"><div><h2>Health</h2></div></header><div class="panel-b">${healthList}${keysList(s)}</div></section>
</div>
<section class="panel" style="margin-top:16px"><header class="panel-h"><div><h2>Lodges</h2></div></header><div class="panel-flush">${lodgeRows}</div></section>
<section class="panel" style="margin-top:16px"><header class="panel-h"><div><h2>Policy for this install</h2><p class="panel-sub">Sent with its next report (within 5 minutes). Empty fields use the global settings.</p></div></header><div class="panel-b">
<form method="post" action="/installs/${encodeURIComponent(r.id)}/policy" class="form">
<label class="tgl"><input type="checkbox" name="kill" value="1" ${ip.killSwitch ? "checked" : ""}><span class="tgl-ui" aria-hidden="true"></span><span><span class="tgl-l">Switch the AI off on this install</span><span class="field-h">Calls ring the owner or become messages.</span></span></label>
<div class="grid g-3" style="gap:12px">
<label class="field"><span class="field-l">Install monthly budget (KES)</span>${num("serverBudgetMonthKes", ip.serverBudgetMonthKes)}</label>
<label class="field"><span class="field-l">Longest call allowed (min)</span>${num("maxCallMinutesCeiling", ip.maxCallMinutesCeiling)}</label>
<label class="field"><span class="field-l">Booking steps per call</span>${num("maxToolCallsPerCall", ip.maxToolCallsPerCall)}</label>
</div>
${lodgeBudgets ? `<p class="field-l" style="margin-top:8px">Lodge allowances</p>${lodgeBudgets}` : ""}
<div class="form-foot"><button class="btn">Save policy</button></div></form></div></section>
<section class="panel" style="margin-top:16px"><header class="panel-h"><div><h2>Access</h2></div></header><div class="panel-b">
${
  r.revoked
    ? `<p>This install is revoked: its reports are refused.</p><form method="post" action="/installs/${encodeURIComponent(r.id)}/delete" onsubmit="return confirm('Delete this install and its history?')"><button class="btn btn-quiet">Delete it</button></form>`
    : `<p class="small">Revoking stops this install from reporting or receiving policy. It keeps its last settings and keeps answering calls.</p><form method="post" action="/installs/${encodeURIComponent(r.id)}/revoke" onsubmit="return confirm('Revoke this install?')"><button class="btn btn-quiet">Revoke</button></form>`
}</div></section>`;
  return c.html(page(r.name || r.id, body, { active: "/", admin: c.get("admin") }));
});

const numOrNull = (v: unknown) => {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

consoleApp.post("/installs/:id/policy", async (c) => {
  const r = install(c.req.param("id"));
  if (!r) return go(c, "/");
  const f = await c.req.parseBody();
  const lodges: Policy["lodges"] = {};
  for (const l of snap(r)?.lodges ?? []) {
    const m = numOrNull(f[`m_${l.slug}`]);
    const d = numOrNull(f[`d_${l.slug}`]);
    if (m !== null || d !== null) lodges[l.slug] = { ...(m !== null ? { monthBudgetKes: m } : {}), ...(d !== null ? { dayBudgetKes: d } : {}) };
  }
  const p: Policy = {
    killSwitch: String(f.kill ?? "") === "1",
    serverBudgetMonthKes: numOrNull(f.serverBudgetMonthKes),
    maxCallMinutesCeiling: numOrNull(f.maxCallMinutesCeiling),
    maxToolCallsPerCall: numOrNull(f.maxToolCallsPerCall),
    lodges,
  };
  savePolicy(r.id, p);
  audit(c.get("admin").email, "changed install policy", `${r.id} ${JSON.stringify(p)}`, ipOf(c));
  return go(c, `/installs/${encodeURIComponent(r.id)}`, { msg: "Saved. The install picks it up with its next report." });
});

consoleApp.post("/installs/:id/revoke", (c) => {
  const r = install(c.req.param("id"));
  if (r) {
    db.query("UPDATE installs SET revoked = 1 WHERE id = ?").run(r.id);
    audit(c.get("admin").email, "revoked install", r.id, ipOf(c));
  }
  return go(c, `/installs/${encodeURIComponent(c.req.param("id"))}`, { msg: "Revoked." });
});
consoleApp.post("/installs/:id/delete", (c) => {
  const r = install(c.req.param("id"));
  if (r?.revoked) {
    db.query("DELETE FROM installs WHERE id = ?").run(r.id);
    db.query("DELETE FROM policies WHERE scope = ?").run(r.id);
    audit(c.get("admin").email, "deleted install", r.id, ipOf(c));
  }
  return go(c, "/", { msg: "Deleted." });
});

// ── Settings ─────────────────────────────────────────────────────────────────────
consoleApp.get("/settings", (c) => {
  const g = policyOf("global");
  const pr = (g.prices ?? {}) as Record<string, any>;
  const v = (x: unknown) => (x === undefined || x === null ? "" : String(x));
  const shown = c.req.query("key");
  const voice = (pr.voiceUsdPerMin ?? {}) as Record<string, number>;
  const field = (label: string, name: string, val: unknown, ph = "") =>
    `<label class="field"><span class="field-l">${label}</span><input name="${name}" type="number" min="0" step="any" value="${v(val)}" placeholder="${h(ph)}"></label>`;
  const body = `<div class="ph"><div><h1>Settings</h1><p class="ph-sub">Applies to every install unless an install's own policy says otherwise.</p></div></div>${flash(c)}
<form method="post" action="/settings" class="form stack">
<section class="panel"><header class="panel-h"><div><h2>Kill switch</h2></div></header><div class="panel-b">
<label class="tgl"><input type="checkbox" name="kill" value="1" ${g.killSwitch ? "checked" : ""}><span class="tgl-ui" aria-hidden="true"></span><span><span class="tgl-l">Switch the AI off on every install</span><span class="field-h">Takes effect as each install reports in (within 5 minutes). Calls ring the owners or become messages.</span></span></label></div></section>
<section class="panel"><header class="panel-h"><div><h2>Limits</h2></div></header><div class="panel-b"><div class="grid g-3" style="gap:12px">
${field("Monthly budget per install (KES)", "serverBudgetMonthKes", g.serverBudgetMonthKes, "No limit")}
${field("Longest call allowed (min)", "maxCallMinutesCeiling", g.maxCallMinutesCeiling, "Install default (20)")}
${field("Booking steps per call", "maxToolCallsPerCall", g.maxToolCallsPerCall, "Install default (30)")}
</div></div></section>
<section class="panel"><header class="panel-h"><div><h2>Rates</h2><p class="panel-sub">What you pay. Empty uses each install's own rates.</p></div></header><div class="panel-b"><div class="grid g-3" style="gap:12px">
${field("USD → KES", "usdToKes", pr.usdToKes, "129")}
${["gemini", "openai", "elevenlabs", "vapi", "local"].map((k) => field(`${k}, USD per voice minute`, `voice_${k}`, voice[k])).join("")}
${field("Text in, USD per million tokens", "textUsdPerMTokIn", pr.textUsdPerMTokIn)}
${field("Text out, USD per million tokens", "textUsdPerMTokOut", pr.textUsdPerMTokOut)}
${field("Text-to-speech, USD per 1,000 characters", "ttsUsdPer1kChars", pr.ttsUsdPer1kChars)}
${field("SMS, KES per segment", "smsKes", pr.smsKes)}
</div></div></section>
<div class="form-foot"><button class="btn">Save settings</button></div></form>
<section class="panel" style="margin-top:16px"><header class="panel-h"><div><h2>Enrol key</h2><p class="panel-sub">New installs use it once to join this console, then get their own token.</p></div></header><div class="panel-b">
${shown ? `<p class="small">Copy it now; it won't be shown again.</p><p class="secret">${h(shown)}</p><p class="small">On each install (or in the Marketplace image's environment):</p><p class="secret">CONSOLE_URL=${h(new URL(c.req.url).origin)}<br>CONSOLE_ENROL_KEY=${h(shown)}</p>` : `<p class="small">${setting("enrol_key_hash") ? "An enrol key is set. Make a new one to see it again (the old one stops working; installs already enrolled aren't affected)." : "No enrol key yet."}</p>`}
<form method="post" action="/settings/enrol-key"><button class="btn btn-quiet">${setting("enrol_key_hash") ? "Make a new enrol key" : "Make an enrol key"}</button></form></div></section>`;
  return c.html(page("Settings", body, { active: "/settings", admin: c.get("admin") }));
});

consoleApp.post("/settings", async (c) => {
  const f = await c.req.parseBody();
  const voice: Record<string, number> = {};
  for (const k of ["gemini", "openai", "elevenlabs", "vapi", "local"]) {
    const n = numOrNull(f[`voice_${k}`]);
    if (n !== null) voice[k] = n;
  }
  const prices: Record<string, unknown> = {};
  for (const k of ["usdToKes", "textUsdPerMTokIn", "textUsdPerMTokOut", "ttsUsdPer1kChars", "smsKes"]) {
    const n = numOrNull(f[k]);
    if (n !== null) prices[k] = n;
  }
  if (Object.keys(voice).length) prices.voiceUsdPerMin = voice;
  const p: Policy = {
    killSwitch: String(f.kill ?? "") === "1",
    serverBudgetMonthKes: numOrNull(f.serverBudgetMonthKes),
    maxCallMinutesCeiling: numOrNull(f.maxCallMinutesCeiling),
    maxToolCallsPerCall: numOrNull(f.maxToolCallsPerCall),
    prices: Object.keys(prices).length ? prices : null,
  };
  const before = policyOf("global");
  savePolicy("global", p);
  audit(c.get("admin").email, p.killSwitch && !before.killSwitch ? "switched the AI off everywhere" : "changed global settings", JSON.stringify(p), ipOf(c));
  return go(c, "/settings", { msg: "Saved. Installs pick it up with their next report." });
});

consoleApp.post("/settings/enrol-key", (c) => {
  const key = randomToken("sdenrol");
  setSetting("enrol_key_hash", sha256(key));
  audit(c.get("admin").email, "made a new enrol key", "", ipOf(c));
  return go(c, `/settings?key=${encodeURIComponent(key)}`);
});

// ── Audit log ────────────────────────────────────────────────────────────────────
consoleApp.get("/audit", (c) => {
  const rows = db.query<{ at: string; actor: string; action: string; detail: string; ip: string }, []>("SELECT * FROM audit ORDER BY id DESC LIMIT 300").all();
  const body = `<div class="ph"><div><h1>Audit log</h1><p class="ph-sub">Sign-ins, enrolments and every change.</p></div></div>
<section class="panel"><div class="panel-flush"><div class="tbl-wrap"><table class="tbl small"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th><th>IP</th></tr></thead><tbody>${rows
    .map((r) => `<tr><td>${ago(r.at)}</td><td>${h(r.actor)}</td><td>${h(r.action)}</td><td class="muted">${h(r.detail.slice(0, 160))}</td><td class="muted">${h(r.ip)}</td></tr>`)
    .join("")}</tbody></table></div></div></section>`;
  return c.html(page("Audit log", body, { active: "/audit", admin: c.get("admin") }));
});
