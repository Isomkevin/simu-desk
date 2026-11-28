// Console sign-in: email + password (argon2id) + a mandatory authenticator code (TOTP, RFC 6238).
// Sessions are random tokens in an HttpOnly, SameSite=Strict cookie; only their hash is stored.
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, now, sha256 } from "./db";

// ── TOTP ─────────────────────────────────────────────────────────────────────────
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function newTotpSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let bits = "";
  for (const b of bytes) bits += b.toString(2).padStart(8, "0");
  let out = "";
  for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)];
  return out;
}
function b32decode(s: string): Buffer {
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) {
    const v = B32.indexOf(c);
    if (v < 0) continue;
    bits += v.toString(2).padStart(5, "0");
  }
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
export function totpAt(secret: string, timeMs = Date.now(), step = 30): string {
  const counter = Math.floor(timeMs / 1000 / step);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", b32decode(secret)).update(buf).digest();
  const off = mac[mac.length - 1]! & 0xf;
  const code = ((mac.readUInt32BE(off) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
  return code;
}
export function verifyTotp(secret: string, code: string, timeMs = Date.now()): boolean {
  const c = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(c)) return false;
  return [-1, 0, 1].some((w) => {
    const want = Buffer.from(totpAt(secret, timeMs + w * 30_000));
    return timingSafeEqual(want, Buffer.from(c));
  });
}
export const otpauthUri = (secret: string, email: string) =>
  `otpauth://totp/${encodeURIComponent(`Simu Desk console:${email}`)}?secret=${secret}&issuer=${encodeURIComponent("Simu Desk console")}&algorithm=SHA1&digits=6&period=30`;

// ── Admins and sessions ──────────────────────────────────────────────────────────
export interface Admin {
  id: number;
  email: string;
  pass_hash: string;
  totp_secret: string;
  totp_enabled: number;
}
export const adminCount = () => db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM admins").get()!.n;
export const adminByEmail = (email: string) => db.query<Admin, [string]>("SELECT * FROM admins WHERE email = ?").get(email.trim().toLowerCase()) ?? null;
export const adminById = (id: number) => db.query<Admin, [number]>("SELECT * FROM admins WHERE id = ?").get(id) ?? null;

export async function createAdmin(email: string, password: string): Promise<Admin> {
  const hash = await Bun.password.hash(password, { algorithm: "argon2id" });
  db.query("INSERT INTO admins (email, pass_hash, totp_secret, created_at) VALUES (?, ?, ?, ?)").run(email.trim().toLowerCase(), hash, newTotpSecret(), now());
  return adminByEmail(email)!;
}

export const SESSION_COOKIE = "sd_console";
const SESSION_HOURS = 12;

/** stage "password" = password checked, code still needed; "full" = signed in. */
export function createSession(adminId: number, stage: "password" | "full", ip: string): string {
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const hours = stage === "full" ? SESSION_HOURS : 0.25;
  db.query("INSERT INTO sessions (token_hash, admin_id, stage, expires_at, created_at, ip) VALUES (?, ?, ?, ?, ?, ?)").run(
    sha256(token),
    adminId,
    stage,
    new Date(Date.now() + hours * 3600e3).toISOString(),
    now(),
    ip,
  );
  return token;
}
export function sessionFor(token: string | undefined): { admin: Admin; stage: string } | null {
  if (!token) return null;
  const s = db.query<{ admin_id: number; stage: string; expires_at: string }, [string]>("SELECT admin_id, stage, expires_at FROM sessions WHERE token_hash = ?").get(sha256(token));
  if (!s || s.expires_at < now()) return null;
  const admin = adminById(s.admin_id);
  return admin ? { admin, stage: s.stage } : null;
}
export const endSession = (token: string | undefined) => token && db.query("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
export const purgeSessions = () => db.query("DELETE FROM sessions WHERE expires_at < ?").run(now());

// ── Throttling: 5 failed sign-ins per IP per 15 minutes ──────────────────────────
const fails = new Map<string, { n: number; until: number }>();
export function throttled(ip: string): boolean {
  const f = fails.get(ip);
  return !!f && f.n >= 5 && f.until > Date.now();
}
export function noteFailure(ip: string) {
  const f = fails.get(ip);
  if (!f || f.until < Date.now()) fails.set(ip, { n: 1, until: Date.now() + 15 * 60_000 });
  else f.n++;
}
export const clearFailures = (ip: string) => fails.delete(ip);
export const _resetThrottle = () => fails.clear();
