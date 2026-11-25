// HTTP Digest authentication for SIP REGISTER/INVITE challenges (RFC 2617 / 8760, MD5).
import { createHash } from "node:crypto";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

export interface Challenge {
  realm: string;
  nonce: string;
  qop?: string;
  opaque?: string;
  algorithm?: string;
}

export function parseChallenge(value: string): Challenge | null {
  if (!/^digest\s/i.test(value)) return null;
  const params: Record<string, string> = {};
  const re = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value.replace(/^digest\s+/i, "")))) params[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? "";
  if (!params.nonce) return null;
  return { realm: params.realm ?? "", nonce: params.nonce, qop: params.qop, opaque: params.opaque, algorithm: params.algorithm };
}

let nc = 0;

export function digestHeader(
  ch: Challenge,
  opts: { username: string; password: string; method: string; uri: string },
): string {
  const ha1 = md5(`${opts.username}:${ch.realm}:${opts.password}`);
  const ha2 = md5(`${opts.method}:${opts.uri}`);
  const qop = ch.qop?.split(",").map((s) => s.trim()).includes("auth") ? "auth" : undefined;
  const parts = [
    `username="${opts.username}"`,
    `realm="${ch.realm}"`,
    `nonce="${ch.nonce}"`,
    `uri="${opts.uri}"`,
    `algorithm=MD5`,
  ];
  let response: string;
  if (qop) {
    const ncHex = (++nc).toString(16).padStart(8, "0");
    const cnonce = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    response = md5(`${ha1}:${ch.nonce}:${ncHex}:${cnonce}:${qop}:${ha2}`);
    parts.push(`qop=${qop}`, `nc=${ncHex}`, `cnonce="${cnonce}"`);
  } else {
    response = md5(`${ha1}:${ch.nonce}:${ha2}`);
  }
  parts.push(`response="${response}"`);
  if (ch.opaque !== undefined) parts.push(`opaque="${ch.opaque}"`);
  return `Digest ${parts.join(", ")}`;
}

/** Server-side check, used by tests' fake registrar. */
export function verifyDigest(authHeader: string, password: string, method: string): boolean {
  const p: Record<string, string> = {};
  const re = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(authHeader.replace(/^digest\s+/i, "")))) p[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? "";
  const ha1 = md5(`${p.username}:${p.realm}:${password}`);
  const ha2 = md5(`${method}:${p.uri}`);
  const expected = p.qop ? md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
  return expected === p.response;
}
