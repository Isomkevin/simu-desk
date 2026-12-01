// Web Push (no dependencies): message encryption (RFC 8291, aes128gcm) and VAPID sign-in (RFC 8292) with WebCrypto.
// Used for free owner alerts on the installed dashboard app (src/notify/owner.ts).
//
// Keys: VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (base64url, the same format as the `web-push` tool prints), or, if
// unset, a key pair generated on first use and kept (encrypted) in server_settings. Changing keys invalidates
// existing subscriptions; owners just turn notifications on again.
import { db, nowIso } from "../db";
import { decryptSecret, encryptSecret } from "../lib/secrets";
import { log } from "../lib/util";

const subtle = crypto.subtle;
const enc = new TextEncoder();

/** Bytes backed by a plain ArrayBuffer (what WebCrypto and fetch accept). */
type Bytes = Uint8Array<ArrayBuffer>;
export const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
export const unb64u = (s: string): Bytes => new Uint8Array(Buffer.from(s, "base64url"));
const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
};

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string; // base64url, the browser's P-256 public key (65 bytes uncompressed)
  auth: string; // base64url, 16-byte auth secret
}

// ── Encryption (RFC 8291 / RFC 8188) ─────────────────────────────────────────────────────────────────────────

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, bytes: number): Promise<Bytes> {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8));
}

/** Encrypt a payload for one subscription. Returns the request body (aes128gcm, a single record). */
export async function encryptPayload(sub: Pick<PushSubscriptionKeys, "p256dh" | "auth">, payload: Uint8Array, opts: { salt?: Bytes; serverKeys?: CryptoKeyPair } = {}): Promise<Bytes> {
  const uaPublic = unb64u(sub.p256dh);
  const authSecret = unb64u(sub.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("bad p256dh key");
  if (authSecret.length < 16) throw new Error("bad auth secret");
  const as = opts.serverKeys ?? ((await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair);
  const asPublic = new Uint8Array(await subtle.exportKey("raw", as.publicKey));
  const uaKey = await subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = opts.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const key = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = 4096;
  if (payload.length + 1 + 16 > rs) throw new Error("payload too large");
  const header = concat(salt, new Uint8Array([(rs >>> 24) & 255, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255, asPublic.length]), asPublic);
  return concat(header, sealed);
}

// ── VAPID (RFC 8292) ─────────────────────────────────────────────────────────────────────────────────────────

interface Vapid {
  publicKey: string; // base64url raw (65 bytes)
  privateKey: CryptoKey;
}
let cached: Vapid | null = null;
const SETTING = "vapid_keys";

async function importVapid(publicB64: string, privateB64: string): Promise<Vapid> {
  const pub = unb64u(publicB64);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY must be a base64url P-256 public key (65 bytes)");
  const jwk = { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: privateB64, ext: true };
  const privateKey = await subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  return { publicKey: publicB64, privateKey };
}

/** The server's VAPID keys (from the environment, or generated once and stored). */
export async function vapidKeys(): Promise<Vapid> {
  if (cached) return cached;
  const envPub = (process.env.VAPID_PUBLIC_KEY ?? "").trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY ?? "").trim();
  if (envPub && envPriv) return (cached = await importVapid(envPub, envPriv));
  const row = db.query<{ value: string }, [string]>("SELECT value FROM server_settings WHERE key = ?").get(SETTING);
  if (row) {
    try {
      const { publicKey, privateKey } = JSON.parse(await decryptSecret(row.value));
      return (cached = await importVapid(publicKey, privateKey));
    } catch (e) {
      log.warn("web push: stored VAPID keys unreadable, making new ones (owners will need to turn notifications on again)", e);
    }
  }
  const pair = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = b64u(await subtle.exportKey("raw", pair.publicKey));
  const privateKey = String(((await subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey).d);
  const stored = await encryptSecret(JSON.stringify({ publicKey, privateKey }));
  db.query("INSERT INTO server_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(SETTING, stored, nowIso());
  return (cached = await importVapid(publicKey, privateKey));
}
export function _resetVapid() {
  cached = null;
}

async function vapidHeader(endpoint: string, subject: string): Promise<string> {
  const k = await vapidKeys();
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject })));
  const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.privateKey, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${k.publicKey}`;
}

// ── Sending ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Only real browser push services: a subscription can't be used to make the server call anything else. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.api\.chromium\.org$/];
export function allowedEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" && !u.port && PUSH_HOSTS.some((r) => r.test(u.hostname));
  } catch {
    return false;
  }
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
let fetcher: Fetcher | null = null;
/** Tests: capture pushes instead of sending them (the endpoint check is skipped too). */
export function setPushFetch(f: Fetcher | null) {
  fetcher = f;
}

export type PushResult = "sent" | "gone" | "failed";

/** Send one notification. "gone" means the browser dropped the subscription (404/410): delete it. */
export async function sendPush(sub: PushSubscriptionKeys, data: unknown, opts: { ttl?: number; urgency?: "normal" | "high" } = {}): Promise<PushResult> {
  if (!fetcher && !allowedEndpoint(sub.endpoint)) return "gone";
  try {
    const body = await encryptPayload(sub, enc.encode(JSON.stringify(data)));
    const subject = process.env.VAPID_SUBJECT?.trim() || "mailto:lesomdynamics@gmail.com";
    const res = await (fetcher ?? ((u, i) => fetch(u, i)))(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidHeader(sub.endpoint, subject),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(opts.ttl ?? 24 * 3600),
        Urgency: opts.urgency ?? "high",
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    if (!res.ok) {
      log.warn(`web push: ${new URL(sub.endpoint).hostname} answered ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return "failed";
    }
    return "sent";
  } catch (e) {
    log.warn("web push: send failed", e);
    return "failed";
  }
}
