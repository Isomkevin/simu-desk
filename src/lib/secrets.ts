// Encryption for secrets stored in the database (voice-brain API keys).
// AES-256-GCM. The key comes from SECRET_KEY, or is generated once and kept next to the database
// (data/.secret-key, mode 600) so a self-hosted install needs no extra setup.
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "../config";

let cached: Promise<CryptoKey> | null = null;

function rawKey(): Uint8Array<ArrayBuffer> {
  const fromEnv = process.env.SECRET_KEY?.trim();
  if (fromEnv) return new Uint8Array(new Bun.CryptoHasher("sha256").update(fromEnv).digest() as Uint8Array);
  if (config.databasePath === ":memory:" || process.env.NODE_ENV === "test") {
    return new Uint8Array(new Bun.CryptoHasher("sha256").update("simu-desk-test-key").digest() as Uint8Array);
  }
  const file = join(dirname(config.databasePath), ".secret-key");
  if (existsSync(file)) return new Uint8Array(Buffer.from(readFileSync(file, "utf8").trim(), "base64"));
  const k = crypto.getRandomValues(new Uint8Array(32));
  writeFileSync(file, Buffer.from(k).toString("base64"), { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {}
  return k;
}

function key(): Promise<CryptoKey> {
  cached ??= crypto.subtle.importKey("raw", rawKey(), "AES-GCM", false, ["encrypt", "decrypt"]);
  return cached;
}

/** "v1:<iv b64>:<ciphertext b64>", or "" for an empty secret. */
export async function encryptSecret(plain: string): Promise<string> {
  if (!plain) return "";
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(plain)));
  return `v1:${Buffer.from(iv).toString("base64")}:${Buffer.from(ct).toString("base64")}`;
}

export async function decryptSecret(stored: string): Promise<string> {
  if (!stored) return "";
  const [v, iv, ct] = stored.split(":");
  if (v !== "v1" || !iv || !ct) return "";
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(iv, "base64") }, await key(), Buffer.from(ct, "base64"));
    return new TextDecoder().decode(pt);
  } catch {
    return ""; // key changed: the owner has to paste the API key again
  }
}

/** "sk-…abcd" style hint for showing a stored key without revealing it. */
export function maskSecret(plain: string): string {
  if (!plain) return "";
  return plain.length <= 8 ? "••••" : `${plain.slice(0, 3)}…${plain.slice(-4)}`;
}

/** Test helper. */
export function _resetSecretKey() {
  cached = null;
}

/** A stable token derived from the server's secret key (e.g. a lodge's Tool API key). Changes if SECRET_KEY changes. */
export function deriveToken(label: string): string {
  return new Bun.CryptoHasher("sha256", rawKey()).update(label).digest("hex").slice(0, 40);
}
