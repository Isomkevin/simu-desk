// SRTP (RFC 3711) with SDES keys (RFC 4568), AES_CM_128_HMAC_SHA1_80: what WhatsApp's SIP calling uses when the
// business picks "SDES" key exchange. Keys travel in the SDP over TLS; no DTLS or ICE needed.
//
//   session keys = AES-CM PRF(master key, master salt, label)          (§4.3, key derivation rate 0)
//   encrypt      = payload XOR AES-128-CTR(k_e, IV = salt·2^16 ⊕ SSRC·2^64 ⊕ index·2^16)   (§4.1.1)
//   authenticate = first 80 bits of HMAC-SHA1(k_a, header ‖ encrypted payload ‖ ROC)        (§4.2)
// The receiver tracks the rollover counter (Appendix A) and rejects replays and forged packets.
import { createCipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SUITE = "AES_CM_128_HMAC_SHA1_80";
const TAG = 10;

export interface SrtpKeys {
  masterKey: Uint8Array; // 16 bytes
  masterSalt: Uint8Array; // 14 bytes
}

/** "inline:<base64 of key‖salt>" → keys. */
export function parseInlineKey(inline: string): SrtpKeys | null {
  const m = /inline:([A-Za-z0-9+/=]+)/.exec(inline);
  if (!m) return null;
  const raw = Buffer.from(m[1]!, "base64");
  if (raw.length < 30) return null;
  return { masterKey: new Uint8Array(raw.subarray(0, 16)), masterSalt: new Uint8Array(raw.subarray(16, 30)) };
}

export function newKeys(): SrtpKeys {
  const raw = randomBytes(30);
  return { masterKey: new Uint8Array(raw.subarray(0, 16)), masterSalt: new Uint8Array(raw.subarray(16, 30)) };
}

export const inlineOf = (k: SrtpKeys) => `inline:${Buffer.concat([k.masterKey, k.masterSalt]).toString("base64")}`;

/** AES-CM keystream of `len` bytes starting at counter block `iv` (16 bytes). */
function keystream(key: Uint8Array, iv: Uint8Array, len: number): Buffer {
  const c = createCipheriv("aes-128-ctr", key, iv);
  return Buffer.concat([c.update(Buffer.alloc(len)), c.final()]);
}

/** RFC 3711 §4.3.1 with key derivation rate 0: label 0 = cipher key, 1 = auth key, 2 = salt. */
export function deriveSessionKeys(k: SrtpKeys) {
  const derive = (label: number, len: number) => {
    const x = Buffer.from(k.masterSalt); // 14 bytes
    x[7] = x[7]! ^ label; // key_id = label ‖ index/kdr(=0), aligned to the salt's byte 7
    const iv = Buffer.concat([x, Buffer.alloc(2)]);
    return keystream(k.masterKey, iv, len);
  };
  return { encKey: derive(0, 16), authKey: derive(1, 20), salt: derive(2, 14) };
}

class Context {
  private encKey: Buffer;
  private authKey: Buffer;
  private salt: Buffer;
  constructor(keys: SrtpKeys) {
    const s = deriveSessionKeys(keys);
    this.encKey = s.encKey;
    this.authKey = s.authKey;
    this.salt = s.salt;
  }

  protected iv(ssrc: number, index: bigint): Buffer {
    const iv = Buffer.alloc(16);
    this.salt.copy(iv, 0);
    // ⊕ SSRC·2^64 → bytes 4..7
    for (let i = 0; i < 4; i++) iv[4 + i] = iv[4 + i]! ^ ((ssrc >>> (24 - 8 * i)) & 0xff);
    // ⊕ index·2^16 → bytes 8..13 (48-bit index)
    for (let i = 0; i < 6; i++) iv[8 + i] = iv[8 + i]! ^ Number((index >> BigInt(40 - 8 * i)) & 0xffn);
    return iv;
  }

  protected crypt(payload: Uint8Array, ssrc: number, index: bigint): Buffer {
    const ks = keystream(this.encKey, this.iv(ssrc, index), payload.length);
    const out = Buffer.alloc(payload.length);
    for (let i = 0; i < payload.length; i++) out[i] = payload[i]! ^ ks[i]!;
    return out;
  }

  protected tag(authed: Uint8Array, roc: number): Buffer {
    const r = Buffer.alloc(4);
    r.writeUInt32BE(roc >>> 0);
    return createHmac("sha1", this.authKey).update(authed).update(r).digest().subarray(0, TAG);
  }
}

const headerLength = (p: Uint8Array) => {
  let off = 12 + (p[0]! & 0x0f) * 4;
  if (p[0]! & 0x10 && p.length >= off + 4) off += 4 + ((p[off + 2]! << 8) | p[off + 3]!) * 4;
  return off;
};

/** Our outgoing stream. */
export class SrtpSender extends Context {
  private roc = 0;
  private lastSeq = -1;

  protect(rtp: Uint8Array): Uint8Array {
    const seq = (rtp[2]! << 8) | rtp[3]!;
    if (this.lastSeq >= 0 && seq < this.lastSeq && this.lastSeq - seq > 0x8000) this.roc = (this.roc + 1) >>> 0;
    this.lastSeq = seq;
    const ssrc = ((rtp[8]! << 24) | (rtp[9]! << 16) | (rtp[10]! << 8) | rtp[11]!) >>> 0;
    const h = headerLength(rtp);
    const index = (BigInt(this.roc) << 16n) | BigInt(seq);
    const enc = this.crypt(rtp.subarray(h), ssrc, index);
    const body = Buffer.concat([Buffer.from(rtp.subarray(0, h)), enc]);
    return Buffer.concat([body, this.tag(body, this.roc)]);
  }
}

/** The far end's stream: authenticate, replay-check, decrypt. Returns null for anything that fails. */
export class SrtpReceiver extends Context {
  private roc = 0;
  private sl = -1; // highest sequence number seen
  private seen = new Set<bigint>();

  unprotect(srtp: Uint8Array): Uint8Array | null {
    if (srtp.length < 12 + TAG) return null;
    const seq = (srtp[2]! << 8) | srtp[3]!;
    // Appendix A: guess the ROC for this packet.
    let v = this.roc;
    if (this.sl >= 0) {
      if (this.sl < 0x8000) {
        if (seq - this.sl > 0x8000) v = (this.roc - 1) >>> 0;
      } else if (this.sl - 0x8000 > seq) v = (this.roc + 1) >>> 0;
    }
    const index = (BigInt(v) << 16n) | BigInt(seq);
    if (this.seen.has(index)) return null; // replay
    const authed = srtp.subarray(0, srtp.length - TAG);
    const tag = srtp.subarray(srtp.length - TAG);
    if (!timingSafeEqual(Buffer.from(tag), this.tag(authed, v))) return null;
    const ssrc = ((srtp[8]! << 24) | (srtp[9]! << 16) | (srtp[10]! << 8) | srtp[11]!) >>> 0;
    const h = headerLength(authed);
    const plain = this.crypt(authed.subarray(h), ssrc, index);
    // Accept: move the window.
    if (this.sl < 0 || v > this.roc || (v === this.roc && seq > this.sl)) {
      this.roc = v;
      this.sl = seq;
    }
    this.seen.add(index);
    if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value!);
    return Buffer.concat([Buffer.from(authed.subarray(0, h)), plain]);
  }
}

/** a=crypto lines from an SDP: tag, suite, keys. */
export function parseCryptoLines(sdp: string): { tag: number; suite: string; keys: SrtpKeys }[] {
  const out: { tag: number; suite: string; keys: SrtpKeys }[] = [];
  for (const line of sdp.split(/\r?\n/)) {
    const m = /^a=crypto:(\d+)\s+(\S+)\s+(inline:\S+)/.exec(line.trim());
    if (!m) continue;
    const keys = parseInlineKey(m[3]!.split("|")[0]!);
    if (keys) out.push({ tag: Number(m[1]), suite: m[2]!, keys });
  }
  return out;
}
