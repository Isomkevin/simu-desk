import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config";

export interface Property {
  id: number;
  name: string;
  slug: string;
  at_number: string;
  owner_name: string;
  owner_phone: string;
  location: string;
  description: string;
  directions: string;
  checkin_time: string;
  checkout_time: string;
  deposit_percent: number;
  currency: string;
  ai_enabled: number;
  /** Owner's own phone forwards unanswered/busy/off calls to the Simu Desk number. */
  forwarding_enabled: number;
  /** Seconds the owner's phone rings before the network forwards (for the setup codes). */
  ring_seconds: number;
  /** Ring back guests whose call was missed (hung up before speaking, dropped, or not connected). */
  auto_callback: number;
  budget_month_kes?: number;
  budget_day_kes?: number;
  over_budget?: string;
  max_call_minutes?: number;
  max_calls_per_caller?: number;
  max_concurrent?: number;
  blocklist?: string;
  /** ISO country code (KE, RW, UG, TZ, BI): currency words, payments, default languages. */
  country?: string;
  /** JSON language settings (src/lang/settings.ts). */
  languages?: string;
  /** "standard" (default): the speech-to-speech brain answers first. "economy": the cheaper turn-by-turn cascade
   *  answers first, with the brains behind it as backups. */
  voice_tier?: string;
  /** Owner alerts: "sms" (default), "app" (phone notification first, SMS if none reaches a device) or "both". */
  owner_alerts?: string;
  /** What guests are told when they cancel (src/rules.ts). Empty: the cancellation FAQ answer is used. */
  cancellation_policy?: string;
  /** JSON: which booking actions the receptionist may finish on its own and which wait for the owner (src/rules.ts). */
  approvals?: string;
  /** Map pin link (Google Maps, Apple Maps, Bing, OpenStreetMap…) sent with directions. */
  map_link?: string;
  created_at: string;
}

export interface RoomType {
  id: number;
  property_id: number;
  name: string;
  description: string;
  capacity: number;
  price_per_night: number;
  total_units: number;
}

export type BookingStatus = "held" | "confirmed" | "cancelled" | "expired";
export type PaymentStatus = "none" | "pending" | "paid" | "failed" | "demo_paid";

export interface Booking {
  /** Made on a Simulator test call: kept out of the lodge's records (src/lib/testscope.ts). */
  is_test?: number;
  id: number;
  ref: string;
  property_id: number;
  room_type_id: number;
  guest_name: string;
  guest_phone: string;
  check_in: string;
  check_out: string;
  units: number;
  guests: number;
  nights: number;
  total: number;
  deposit: number;
  status: BookingStatus;
  payment_status: PaymentStatus;
  mpesa_checkout_id: string | null;
  mpesa_receipt: string | null;
  /** IremboPay payment page for the deposit, when one was made. */
  pay_link?: string;
  source: string;
  call_id: number | null;
  notes: string;
  /** Language the guest booked in (for their SMS). */
  language?: string;
  hold_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface Faq {
  id: number;
  property_id: number;
  question: string;
  answer: string;
}

export interface TranscriptLine {
  /** "staff": the lodge's staff member on a Co-Pilot call (src/burn/copilot.ts) */
  role: "guest" | "agent" | "system" | "staff";
  text: string;
  at: string;
}

export interface CallRecord {
  /** A Simulator test call (the phone emulator). */
  is_test?: number;
  id: number;
  session_id: string;
  property_id: number;
  provider: string;
  mode: string;
  caller: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  status: string;
  transcript: string; // JSON TranscriptLine[]
  summary: string;
  booking_id: number | null;
  cost: string;
  /** inbound | callback */
  origin: string;
  /** Voice brain that handled a realtime call, e.g. "openai: OpenAI Realtime". */
  engine: string;
  /** Milliseconds from answering to the agent's first audio. */
  first_audio_ms: number | null;
  tool_calls: number;
  tool_errors: number;
  /** Languages the guest used, most used first, e.g. "rw,en". */
  languages?: string;
}

export type CallbackStatus = "scheduled" | "dialing" | "answered" | "no_answer" | "failed" | "cancelled";

export interface CallbackRecord {
  id: number;
  property_id: number;
  guest_phone: string;
  reason: string;
  status: CallbackStatus;
  client_request_id: string;
  source_session_id: string;
  callback_session_id: string;
  attempts: number;
  scheduled_for: string;
  updated_at: string;
  created_at: string;
  /** "auto" = ring-back after a missed call; "agent" = the owner asked the receptionist to call. */
  kind?: string;
  purpose?: string;
  note?: string;
  booking_id?: number | null;
}

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  at_number TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  directions TEXT NOT NULL DEFAULT '',
  checkin_time TEXT NOT NULL DEFAULT '14:00',
  checkout_time TEXT NOT NULL DEFAULT '10:00',
  deposit_percent INTEGER NOT NULL DEFAULT 30,
  currency TEXT NOT NULL DEFAULT 'KES',
  ai_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_properties_number ON properties(at_number);

CREATE TABLE IF NOT EXISTS room_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  capacity INTEGER NOT NULL DEFAULT 2,
  price_per_night INTEGER NOT NULL,
  total_units INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS inventory_blocks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  units_closed INTEGER NOT NULL,
  reason TEXT NOT NULL DEFAULT 'owner',
  UNIQUE(room_type_id, date)
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  guest_name TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  units INTEGER NOT NULL DEFAULT 1,
  guests INTEGER NOT NULL DEFAULT 1,
  nights INTEGER NOT NULL,
  total INTEGER NOT NULL,
  deposit INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'held',
  payment_status TEXT NOT NULL DEFAULT 'none',
  mpesa_checkout_id TEXT,
  mpesa_receipt TEXT,
  source TEXT NOT NULL DEFAULT 'phone',
  call_id INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  hold_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_bookings_dates ON bookings(room_type_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_bookings_phone ON bookings(guest_phone);

CREATE TABLE IF NOT EXISTS faqs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  answer TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL UNIQUE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'africastalking',
  mode TEXT NOT NULL DEFAULT 'turn',
  caller TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  duration_seconds INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  transcript TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '',
  booking_id INTEGER,
  cost TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_calls_property ON calls(property_id, started_at);

CREATE TABLE IF NOT EXISTS callbacks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  guest_phone TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled',
  client_request_id TEXT NOT NULL UNIQUE,
  source_session_id TEXT NOT NULL DEFAULT '',
  callback_session_id TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  scheduled_for TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_callbacks_due ON callbacks(status, scheduled_for);

CREATE TABLE IF NOT EXISTS calendar_feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  last_synced_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT NOT NULL DEFAULT '',
  events INTEGER NOT NULL DEFAULT 0,
  nights_blocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS calendar_blocks (
  feed_id INTEGER NOT NULL REFERENCES calendar_feeds(id) ON DELETE CASCADE,
  room_type_id INTEGER NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  uid TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  UNIQUE(feed_id, uid, date)
);
CREATE INDEX IF NOT EXISTS idx_calendar_blocks_room ON calendar_blocks(room_type_id, date);

CREATE TABLE IF NOT EXISTS voice_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  settings TEXT NOT NULL DEFAULT '{}',
  secret TEXT NOT NULL DEFAULT '',
  priority INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'untested',
  status_detail TEXT NOT NULL DEFAULT '',
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_voice_connections_property ON voice_connections(property_id, priority);

CREATE TABLE IF NOT EXISTS brain_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  brain TEXT NOT NULL,
  scenario TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  booked INTEGER NOT NULL DEFAULT 0,
  turns INTEGER NOT NULL DEFAULT 0,
  first_audio_ms INTEGER,
  avg_reply_ms INTEGER,
  tool_calls INTEGER NOT NULL DEFAULT 0,
  tool_errors INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS usage_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER,
  session_id TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  item TEXT NOT NULL DEFAULT '',
  quantity REAL NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '',
  cost_kes REAL NOT NULL DEFAULT 0,
  actual INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_property ON usage_events(property_id, created_at);
CREATE INDEX IF NOT EXISTS idx_usage_session ON usage_events(session_id);

CREATE TABLE IF NOT EXISTS server_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_alerts (
  property_id INTEGER NOT NULL,
  period TEXT NOT NULL,
  threshold INTEGER NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (property_id, period, threshold)
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER,
  to_phone TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'sms',
  status TEXT NOT NULL DEFAULT 'queued',
  provider_ref TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

export interface MessageRecord {
  id: number;
  property_id: number | null;
  to_phone: string;
  body: string;
  kind: string;
  status: string;
  provider_ref: string;
  /** "sms", "whatsapp" or "push" (an owner alert delivered as a phone notification). */
  channel?: string;
  created_at: string;
}

function open(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

/** Additive migrations for databases created by earlier versions. */
function migrate(db: Database) {
  const addColumn = (table: string, column: string, ddl: string) => {
    const cols = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  };
  addColumn("properties", "forwarding_enabled", "INTEGER NOT NULL DEFAULT 0");
  addColumn("bookings", "pay_link", "TEXT NOT NULL DEFAULT ''");
  addColumn("properties", "ring_seconds", "INTEGER NOT NULL DEFAULT 20");
  addColumn("properties", "auto_callback", "INTEGER NOT NULL DEFAULT 1");
  addColumn("calls", "origin", "TEXT NOT NULL DEFAULT 'inbound'");
  addColumn("properties", "ical_token", "TEXT NOT NULL DEFAULT ''");
  addColumn("calls", "engine", "TEXT NOT NULL DEFAULT ''");
  addColumn("calls", "first_audio_ms", "INTEGER");
  addColumn("calls", "tool_calls", "INTEGER NOT NULL DEFAULT 0");
  addColumn("calls", "tool_errors", "INTEGER NOT NULL DEFAULT 0");
  // Receptionist call-backs the owner asks for (src/callbacks.ts)
  addColumn("callbacks", "kind", "TEXT NOT NULL DEFAULT 'auto'");
  addColumn("callbacks", "purpose", "TEXT NOT NULL DEFAULT ''");
  addColumn("callbacks", "note", "TEXT NOT NULL DEFAULT ''");
  addColumn("callbacks", "booking_id", "INTEGER");
  // Cost governance (src/governance.ts)
  addColumn("properties", "budget_month_kes", "REAL NOT NULL DEFAULT 0");
  addColumn("properties", "budget_day_kes", "REAL NOT NULL DEFAULT 0");
  addColumn("properties", "over_budget", "TEXT NOT NULL DEFAULT 'basic'");
  addColumn("properties", "max_call_minutes", "INTEGER NOT NULL DEFAULT 10");
  addColumn("properties", "max_calls_per_caller", "INTEGER NOT NULL DEFAULT 8");
  addColumn("properties", "max_concurrent", "INTEGER NOT NULL DEFAULT 3");
  addColumn("properties", "blocklist", "TEXT NOT NULL DEFAULT ''");
  // Languages (src/lang)
  addColumn("properties", "country", "TEXT NOT NULL DEFAULT 'KE'");
  addColumn("properties", "languages", "TEXT NOT NULL DEFAULT ''");
  addColumn("calls", "languages", "TEXT NOT NULL DEFAULT ''");
  addColumn("bookings", "language", "TEXT NOT NULL DEFAULT ''");
  // Guest messages can go by WhatsApp as well as SMS.
  addColumn("messages", "channel", "TEXT NOT NULL DEFAULT 'sms'");
  // Voice routing: which pipeline answers first (src/voice/live.ts).
  addColumn("properties", "voice_tier", "TEXT NOT NULL DEFAULT 'standard'");
  // Owner alerts as free phone notifications (src/notify).
  addColumn("properties", "owner_alerts", "TEXT NOT NULL DEFAULT 'sms'");
  // Lodge rules: cancellation policy, what needs the owner's OK, and a map pin (src/rules.ts).
  addColumn("properties", "cancellation_policy", "TEXT NOT NULL DEFAULT ''");
  addColumn("properties", "approvals", "TEXT NOT NULL DEFAULT ''");
  addColumn("properties", "map_link", "TEXT NOT NULL DEFAULT ''");
  // Simulator test calls and what they made (src/lib/testscope.ts): kept out of the lodge's real records.
  addColumn("calls", "is_test", "INTEGER NOT NULL DEFAULT 0");
  addColumn("bookings", "is_test", "INTEGER NOT NULL DEFAULT 0");
  addColumn("messages", "is_test", "INTEGER NOT NULL DEFAULT 0");
  // The owner's to-do list: guests to call back and requests waiting for approval (src/tasks.ts).
  db.exec(`
CREATE TABLE IF NOT EXISTS owner_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  guest_phone TEXT NOT NULL DEFAULT '',
  guest_name TEXT NOT NULL DEFAULT '',
  booking_id INTEGER,
  detail TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_owner_tasks_open ON owner_tasks(property_id, status);`);
  addColumn("owner_tasks", "is_test", "INTEGER NOT NULL DEFAULT 0");
  db.exec(`
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_ok_at TEXT,
  failures INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_push_property ON push_subscriptions(property_id);`);
  db.exec(`
CREATE TABLE IF NOT EXISTS language_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  capability TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT '',
  metric TEXT NOT NULL,
  value REAL NOT NULL,
  n INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_language_evidence ON language_evidence(lang, capability);
CREATE TABLE IF NOT EXISTS review_links (
  token TEXT PRIMARY KEY,
  lang TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS language_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  lang TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  item_key TEXT NOT NULL,
  item_text TEXT NOT NULL DEFAULT '',
  rating_natural INTEGER,
  rating_clear INTEGER,
  correct INTEGER,
  correction TEXT NOT NULL DEFAULT '',
  reviewer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE(token, reviewer, item_kind, item_key)
);
-- Spare AI keys the operator adds in the admin panel (on top of GEMINI_API_KEY / GEMINI_API_KEYS).
CREATE TABLE IF NOT EXISTS ai_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  secret TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  daily_limit INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
-- What Simu Desk has learnt about each key: working, running low, used up (until when) or refused.
CREATE TABLE IF NOT EXISTS key_health (
  ref TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  property_id INTEGER,
  state TEXT NOT NULL DEFAULT 'ok',
  detail TEXT NOT NULL DEFAULT '',
  until TEXT,
  used_day TEXT NOT NULL DEFAULT '',
  used_today INTEGER NOT NULL DEFAULT 0,
  balance REAL,
  balance_limit REAL,
  balance_unit TEXT NOT NULL DEFAULT '',
  last_ok_at TEXT,
  last_error_at TEXT,
  notified_at TEXT,
  updated_at TEXT NOT NULL
);
-- Each time calls move off a used-up key: done automatically, or waiting for someone to approve it.
CREATE TABLE IF NOT EXISTS key_switches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  property_id INTEGER,
  from_ref TEXT NOT NULL,
  from_label TEXT NOT NULL,
  to_ref TEXT NOT NULL,
  to_label TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS key_switches_open ON key_switches (scope, property_id, state);
CREATE TABLE IF NOT EXISTS lodge_connections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  property_id INTEGER NOT NULL,
  kind TEXT NOT NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  secrets TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'saved',
  last_error TEXT NOT NULL DEFAULT '',
  checked_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE(property_id, kind)
);
CREATE TABLE IF NOT EXISTS language_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'reply',
  context TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS review_clips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL,
  lang TEXT NOT NULL,
  prompt_key TEXT NOT NULL,
  reference TEXT NOT NULL,
  file TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  reviewer TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);`);
}

// `bun test` sets NODE_ENV=test: always use an in-memory database there.
export let db = open(process.env.NODE_ENV === "test" ? ":memory:" : config.databasePath);

/** Test helper: swap in a fresh database (e.g. ":memory:"). */
export function resetDatabase(path = ":memory:"): Database {
  db = open(path);
  return db;
}

export const nowIso = () => new Date().toISOString();
