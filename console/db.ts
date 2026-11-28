// Operator console database (SQLite). Separate from any lodge install's database.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  totp_secret TEXT NOT NULL DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  stage TEXT NOT NULL DEFAULT 'full',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS installs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  base_url TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_seen TEXT,
  snapshot TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS install_days (
  install_id TEXT NOT NULL REFERENCES installs(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  month_kes REAL NOT NULL DEFAULT 0,
  calls INTEGER NOT NULL DEFAULT 0,
  booked INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (install_id, day)
);
CREATE TABLE IF NOT EXISTS policies (
  scope TEXT PRIMARY KEY,
  json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT ''
);
`;

export let db: Database;

export function openConsoleDb(path = process.env.CONSOLE_DATABASE_PATH ?? "./data/console.sqlite"): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  return db;
}

export const now = () => new Date().toISOString();

export function setting(key: string): string | null {
  return db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(key)?.value ?? null;
}
export function setSetting(key: string, value: string) {
  db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function audit(actor: string, action: string, detail = "", ip = "") {
  db.query("INSERT INTO audit (at, actor, action, detail, ip) VALUES (?, ?, ?, ?, ?)").run(now(), actor, action, detail.slice(0, 500), ip);
}

export const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
export const randomToken = (prefix: string, bytes = 24) => `${prefix}_${Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url")}`;
