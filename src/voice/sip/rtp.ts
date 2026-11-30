// RTP media for one call: G.711 (PCMU/PCMA) at 8 kHz, 20 ms frames, RFC 4733 DTMF, STUN for NAT discovery.
import type { udp } from "bun";
import { alawDecode, alawEncode, mulawDecode, mulawEncode } from "../../lib/audio";
import { log } from "../../lib/util";
import type { Codec } from "./sdp";

const FRAME = 160; // samples per 20 ms at 8 kHz
const DTMF_KEYS = "0123456789*#ABCD";

type Sock = udp.Socket<"buffer">;

export class RtpSession {
  private sock!: Sock;
  private remote: { ip: string; port: number } | null = null;
  private latched = false;
  private seq = Math.floor(Math.random() * 65535);
  private ts = Math.floor(Math.random() * 2 ** 31);
  private ssrc = Math.floor(Math.random() * 2 ** 31) >>> 0;
  private out: Int16Array[] = [];
  private outBuf = new Int16Array(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private sent = 0;
  private marker = true;
  private lastDtmfTs = -1;
  private stunWaiters = new Map<string, (addr: { ip: string; port: number } | null) => void>();
  codec: Codec = "PCMU";
  pt = 0;
  dtmfPt?: number;
  onAudio: (pcm8k: Int16Array) => void = () => {};
  onDtmf: (digit: string) => void = () => {};
  /** SRTP (WhatsApp calls): encrypt each outgoing packet / authenticate and decrypt each incoming one. */
  protect?: (rtp: Uint8Array) => Uint8Array;
  unprotect?: (srtp: Uint8Array) => Uint8Array | null;
  /** Packets dropped because they failed SRTP authentication. */
  rejected = 0;
  packetsIn = 0;
  packetsOut = 0;

  static async create(bindHost = "0.0.0.0", port = 0): Promise<RtpSession> {
    const s = new RtpSession();
    s.sock = await Bun.udpSocket({
      hostname: bindHost,
      port,
      socket: {
        data: (_sock, buf, rport, raddr) => s.onPacket(buf, rport, raddr),
        // ICMP "port unreachable" etc. surface here; never let them crash the server.
        error: (_sock, err) => s.onSocketError(err),
      },
    });
    return s;
  }

  /**
   * Bind the first free port in [min, max] (both > 0), starting from a rotating offset so back-to-back
   * calls don't race for the same port. With no range, any free port is used.
   */
  static async createInRange(min: number, max: number, bindHost = "0.0.0.0"): Promise<RtpSession> {
    if (!(min > 0 && max >= min)) return RtpSession.create(bindHost, 0);
    const span = max - min + 1;
    const start = RtpSession.nextOffset++ % span;
    let lastErr: unknown;
    for (let i = 0; i < span; i++) {
      const port = min + ((start + i) % span);
      try {
        return await RtpSession.create(bindHost, port);
      } catch (e) {
        lastErr = e;
      }
    }
    throw new Error(`No free RTP port in ${min}-${max} (${(lastErr as Error)?.message ?? "all in use"})`);
  }
  private static nextOffset = 0;

  get localPort(): number {
    return this.sock.port;
  }

  setRemote(ip: string, port: number) {
    this.remote = { ip, port };
  }

  /** Ask a STUN server what public ip:port this socket maps to (for NAT). */
  stun(host: string, port: number, timeoutMs = 1200): Promise<{ ip: string; port: number } | null> {
    const tid = crypto.getRandomValues(new Uint8Array(12));
    const req = new Uint8Array(20);
    const v = new DataView(req.buffer);
    v.setUint16(0, 0x0001);
    v.setUint16(2, 0);
    v.setUint32(4, 0x2112a442);
    req.set(tid, 8);
    const key = Buffer.from(tid).toString("hex");
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.stunWaiters.delete(key);
        resolve(null);
      }, timeoutMs);
      this.stunWaiters.set(key, (a) => {
        clearTimeout(t);
        resolve(a);
      });
      this.sock.send(req, port, host);
    });
  }

  private socketErrors = 0;
  private onSocketError(err: Error) {
    if (this.socketErrors++ < 3) log.warn(`rtp socket: ${err.message}`);
  }

  /** Stop sending (call ended) without closing the socket yet. */
  stopClock() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private onPacket(buf: Buffer, rport: number, raddr: string) {
    // STUN response?
    if (buf.length >= 20 && buf.readUInt32BE(4) === 0x2112a442 && buf.readUInt16BE(0) === 0x0101) {
      const key = buf.subarray(8, 20).toString("hex");
      const waiter = this.stunWaiters.get(key);
      if (waiter) {
        this.stunWaiters.delete(key);
        waiter(parseStunAddress(buf));
      }
      return;
    }
    if (buf.length < 12 || buf[0]! >> 6 !== 2) return;
    // RTCP multiplexed on the RTP port (payload types 200–204 sit at 72–76 with the marker bit): not audio.
    if ((buf[1]! & 0x7f) >= 72 && (buf[1]! & 0x7f) <= 76) return;
    if (this.unprotect) {
      const plain = this.unprotect(buf);
      if (!plain) {
        this.rejected++;
        return;
      }
      buf = Buffer.from(plain);
    }
    // Symmetric RTP: answer to wherever the media actually comes from (NAT-friendly).
    if (!this.latched && (this.remote?.ip !== raddr || this.remote?.port !== rport)) {
      log.info(`rtp: latching media to ${raddr}:${rport}`);
      this.remote = { ip: raddr, port: rport };
    }
    this.latched = true;
    this.packetsIn++;
    const cc = buf[0]! & 0x0f;
    const hasExt = (buf[0]! & 0x10) !== 0;
    const pt = buf[1]! & 0x7f;
    let offset = 12 + cc * 4;
    if (hasExt && buf.length >= offset + 4) offset += 4 + buf.readUInt16BE(offset + 2) * 4;
    let end = buf.length;
    if (buf[0]! & 0x20) end -= buf[buf.length - 1]!; // padding
    const payload = new Uint8Array(buf.subarray(offset, end));
    if (this.dtmfPt !== undefined && pt === this.dtmfPt) {
      const ts = buf.readUInt32BE(4);
      if (payload.length >= 4 && payload[1]! & 0x80 && ts !== this.lastDtmfTs) {
        this.lastDtmfTs = ts;
        const key = DTMF_KEYS[payload[0]!];
        if (key) this.onDtmf(key);
      }
      return;
    }
    if (pt === 0) this.onAudio(mulawDecode(payload));
    else if (pt === 8) this.onAudio(alawDecode(payload));
  }

  /** Queue agent speech (8 kHz PCM16). */
  play(pcm8k: Int16Array) {
    this.out.push(pcm8k);
  }

  /** Barge-in: drop everything not yet sent. */
  clear() {
    this.out = [];
    this.outBuf = new Int16Array(0);
    this.marker = true;
  }

  get speaking() {
    return this.out.length > 0 || this.outBuf.length > 0;
  }

  /** Start the 20 ms send clock (silence when idle keeps NAT pinholes open and the far end happy). */
  start() {
    if (this.timer) return;
    this.startedAt = performance.now();
    this.sent = 0;
    this.timer = setInterval(() => this.tick(), 10);
  }

  private nextFrame(): Int16Array | null {
    while (this.outBuf.length < FRAME && this.out.length) {
      const next = this.out.shift()!;
      const merged = new Int16Array(this.outBuf.length + next.length);
      merged.set(this.outBuf);
      merged.set(next, this.outBuf.length);
      this.outBuf = merged;
    }
    if (!this.outBuf.length) return null;
    const frame = new Int16Array(FRAME);
    frame.set(this.outBuf.subarray(0, FRAME));
    this.outBuf = this.outBuf.subarray(Math.min(FRAME, this.outBuf.length));
    return frame;
  }

  private tick() {
    const due = Math.floor((performance.now() - this.startedAt) / 20);
    // Catch up at most 5 frames after a stall; otherwise resync the clock.
    if (due - this.sent > 5) this.sent = due - 5;
    while (this.sent < due) {
      this.sent++;
      const frame = this.nextFrame();
      this.sendFrame(frame ?? new Int16Array(FRAME), frame !== null);
    }
  }

  private sendFrame(pcm: Int16Array, voiced: boolean) {
    if (!this.remote) return;
    const payload = this.codec === "PCMA" ? alawEncode(pcm) : mulawEncode(pcm);
    const pkt = new Uint8Array(12 + payload.length);
    const v = new DataView(pkt.buffer);
    pkt[0] = 0x80;
    pkt[1] = (this.marker && voiced ? 0x80 : 0) | (this.pt & 0x7f);
    if (voiced) this.marker = false;
    else this.marker = true;
    v.setUint16(2, this.seq);
    v.setUint32(4, this.ts >>> 0);
    v.setUint32(8, this.ssrc);
    pkt.set(payload, 12);
    this.seq = (this.seq + 1) & 0xffff;
    this.ts = (this.ts + FRAME) >>> 0;
    this.sock.send(this.protect ? this.protect(pkt) : pkt, this.remote.port, this.remote.ip);
    this.packetsOut++;
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.sock.close();
    } catch {}
  }
}

function parseStunAddress(buf: Buffer): { ip: string; port: number } | null {
  let off = 20;
  const end = 20 + buf.readUInt16BE(2);
  let mapped: { ip: string; port: number } | null = null;
  while (off + 4 <= end && off + 4 <= buf.length) {
    const type = buf.readUInt16BE(off);
    const len = buf.readUInt16BE(off + 2);
    const val = buf.subarray(off + 4, off + 4 + len);
    if ((type === 0x0020 || type === 0x8020) && val[1] === 0x01) {
      const port = val.readUInt16BE(2) ^ 0x2112;
      const ip = [0, 1, 2, 3].map((i) => val[4 + i]! ^ [0x21, 0x12, 0xa4, 0x42][i]!).join(".");
      return { ip, port };
    }
    if (type === 0x0001 && val[1] === 0x01) mapped = { ip: [...val.subarray(4, 8)].join("."), port: val.readUInt16BE(2) };
    off += 4 + len + ((4 - (len % 4)) % 4);
  }
  return mapped;
}
