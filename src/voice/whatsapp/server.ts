// WhatsApp calls (Meta Cloud API, SIP mode). Meta's SIP servers open a TLS connection to this listener and send
// an INVITE for every WhatsApp call to a lodge's connected number:
//
//   guest (WhatsApp app) ─► Meta ─SIP/TLS :5061─► this listener ─SRTP (SDES)⇄─► LiveSession (the lodge's voice brain)
//
// Signalling: SIP over TLS with digest auth (Meta answers our 407 with the lodge's SIP password, which Meta
// generated and Simu Desk read back when the lodge connected WhatsApp). Media: SRTP AES_CM_128_HMAC_SHA1_80 with
// keys exchanged in the SDP (SDES), G.711, no ICE/DTLS. Simu Desk starts sending audio as soon as it answers,
// which is also the first ("maiden") SRTP packet Meta waits for.
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { networkInterfaces } from "node:os";
import type { Socket, TCPSocketListener } from "bun";
import { config } from "../../config";
import { connections } from "../../connections";
import { properties } from "../../repo";
import { log, normalizePhone } from "../../lib/util";
import { resample } from "../../lib/audio";
import { LiveSession, type AudioSink } from "../live";
import { hasBrain, resolveBrains } from "../brains";
import { buildSip, header, headersAll, newBranch, parseSip, randomToken, tagOf, uriOf, userOf, type SipMessage } from "../sip/message";
import { RtpSession } from "../sip/rtp";
import { buildAnswer, chooseCodec, parseSdp } from "../sip/sdp";
import { inlineOf, newKeys, parseCryptoLines, SrtpReceiver, SrtpSender, SUITE } from "../sip/srtp";
import { updateWhatsappSipStatus } from "./state";

export { whatsappSipStatus } from "./state";

const md5 = (s: string) => createHash("md5").update(s).digest("hex");

interface ConnData {
  buf: Buffer;
  peer: string;
  /** Bytes TLS could not take yet; flushed on drain. */
  out: Buffer;
}
type Conn = Socket<ConnData>;

interface WaCall {
  callId: string;
  conn: Conn;
  localTag: string;
  remoteFrom: string;
  localTo: string;
  remoteTarget: string;
  routeSet: string[];
  cseq: number;
  inviteResponse?: string;
  acked: boolean;
  retransmit?: ReturnType<typeof setTimeout>;
  rtp: RtpSession;
  live?: LiveSession;
  sessionId: string;
  propertyId: number;
  business: string;
  ended: boolean;
  answeredAt: number;
}

export interface WhatsappSipOptions {
  port: number;
  host: string;
  cert: string;
  key: string;
  /** Interface to bind (all by default). */
  bind?: string;
  /** Public IP for media; STUN or the local address otherwise. */
  publicIp?: string;
  stun?: string;
  rtpPortMin?: number;
  rtpPortMax?: number;
  /** Tests: plain TCP instead of TLS. */
  insecure?: boolean;
}

const NONCE_TTL = 5 * 60_000;

export class WhatsappSipServer {
  private listener: TCPSocketListener<ConnData> | null = null;
  private calls = new Map<string, WaCall>();
  private nonces = new Map<string, number>();
  private conns = new Set<Conn>();
  /** Tests: swap the voice brain for a stand-in. */
  static sessionFactory: ((o: ConstructorParameters<typeof LiveSession>[0]) => Pick<LiveSession, "start" | "close" | "pushAudio" | "pushNote">) | null = null;

  constructor(readonly opts: WhatsappSipOptions) {}

  start(): number {
    const self = this;
    this.listener = Bun.listen<ConnData>({
      hostname: this.opts.bind ?? "0.0.0.0",
      port: this.opts.port,
      ...(this.opts.insecure ? {} : { tls: { cert: this.opts.cert, key: this.opts.key } }),
      socket: {
        open(sock) {
          sock.data = { buf: Buffer.alloc(0), peer: `${sock.remoteAddress}`, out: Buffer.alloc(0) };
          self.conns.add(sock);
        },
        data(sock, chunk) {
          sock.data.buf = Buffer.concat([sock.data.buf, Buffer.from(chunk)]);
          self.drain(sock);
        },
        drain(sock) {
          self.flush(sock);
        },
        close(sock) {
          self.conns.delete(sock);
          for (const c of self.calls.values()) if (c.conn === sock) self.endCall(c, "connection closed");
        },
        error(sock, err) {
          log.warn(`WhatsApp SIP connection ${sock.data?.peer ?? ""}: ${err.message}`);
        },
      },
    });
    updateWhatsappSipStatus({ listening: true, host: this.opts.host, port: this.listener.port, lastError: "" });
    return this.listener.port;
  }

  stop() {
    for (const c of this.calls.values()) this.hangup(c);
    this.listener?.stop(true);
    this.listener = null;
    updateWhatsappSipStatus({ listening: false, activeCalls: 0 });
  }

  get activeCalls() {
    return this.calls.size;
  }

  // ── Framing: SIP over a stream, one message per Content-Length ──
  private drain(sock: Conn) {
    for (;;) {
      let buf = sock.data.buf;
      // Keep-alives: a double CRLF ping gets a single CRLF pong (RFC 5626 §3.5.1).
      let skip = 0;
      while (skip + 1 < buf.length && buf[skip] === 13 && buf[skip + 1] === 10) skip += 2;
      if (skip) {
        if (skip >= 4) this.send(sock, "\r\n");
        buf = sock.data.buf = buf.subarray(skip);
      }
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) {
        if (buf.length > 64 * 1024) sock.end(); // garbage
        return;
      }
      const head = buf.subarray(0, end).toString("latin1");
      const len = Number(/^(?:content-length|l)\s*:\s*(\d+)/im.exec(head)?.[1] ?? 0);
      const total = end + 4 + len;
      if (buf.length < total) return;
      const raw = buf.subarray(0, total).toString("utf8");
      sock.data.buf = buf.subarray(total);
      const msg = parseSip(raw);
      if (msg) this.onMessage(sock, msg).catch((e) => log.error("WhatsApp SIP", e));
    }
  }

  private send(sock: Conn, raw: string) {
    sock.data.out = Buffer.concat([sock.data.out, Buffer.from(raw)]);
    this.flush(sock);
  }

  private flush(sock: Conn) {
    if (!sock.data.out.length) return;
    try {
      const n = sock.write(sock.data.out);
      sock.data.out = sock.data.out.subarray(Math.max(0, n));
    } catch (e) {
      log.warn(`WhatsApp SIP send failed: ${(e as Error).message}`);
    }
  }

  private respond(sock: Conn, req: SipMessage, status: number, reason: string, extra: [string, string][] = [], body = "", toTag?: string) {
    const headers: [string, string][] = [];
    for (const v of headersAll(req, "via")) headers.push(["Via", v]);
    headers.push(["From", header(req, "from")]);
    let to = header(req, "to");
    if (toTag && !tagOf(to)) to = `${to};tag=${toTag}`;
    headers.push(["To", to], ["Call-ID", header(req, "call-id")], ["CSeq", header(req, "cseq")]);
    if (status >= 200 && status < 300 && req.method === "INVITE") for (const rr of headersAll(req, "record-route")) headers.push(["Record-Route", rr]);
    headers.push(["User-Agent", "SimuDesk/0.3"], ...extra);
    const raw = buildSip(`SIP/2.0 ${status} ${reason}`, headers, body);
    this.send(sock, raw);
    return raw;
  }

  private async onMessage(sock: Conn, msg: SipMessage) {
    if (!msg.isRequest) return; // responses to our BYEs
    const call = this.calls.get(header(msg, "call-id"));
    switch (msg.method) {
      case "INVITE":
        if (call) {
          if (call.inviteResponse) this.send(sock, call.inviteResponse); // retransmission or re-INVITE: same answer
          return;
        }
        return this.onInvite(sock, msg);
      case "ACK":
        if (call) {
          call.acked = true;
          if (call.retransmit) clearTimeout(call.retransmit);
        }
        return;
      case "BYE":
        this.respond(sock, msg, 200, "OK");
        if (call) this.endCall(call, `guest hung up${header(msg, "x-wa-meta-call-duration") ? ` after ${header(msg, "x-wa-meta-call-duration")}s` : ""}`);
        return;
      case "CANCEL":
        this.respond(sock, msg, 200, "OK");
        if (call) this.endCall(call, "cancelled");
        return;
      case "OPTIONS":
        this.respond(sock, msg, 200, "OK", [["Allow", "INVITE, ACK, CANCEL, BYE, OPTIONS, INFO"]]);
        return;
      case "INFO": {
        this.respond(sock, msg, 200, "OK");
        const signal = /Signal\s*=\s*([0-9*#A-D])/i.exec(msg.body)?.[1];
        if (signal && call?.live) call.live.pushNote(`The guest pressed ${signal} on the keypad`);
        return;
      }
      default:
        this.respond(sock, msg, 501, "Not Implemented");
    }
  }

  // ── Digest auth: Meta authenticates as the business number with the lodge's SIP password ──
  private challenge(sock: Conn, req: SipMessage, stale = false) {
    const nonce = randomToken(24);
    this.nonces.set(nonce, Date.now() + NONCE_TTL);
    for (const [n, exp] of this.nonces) if (exp < Date.now()) this.nonces.delete(n);
    this.respond(sock, req, 407, "Proxy Authentication Required", [
      ["Proxy-Authenticate", `Digest realm="${this.opts.host}", nonce="${nonce}", algorithm=MD5, qop="auth"${stale ? ", stale=true" : ""}`],
    ]);
  }

  /** null = valid; otherwise why not. */
  private checkAuth(req: SipMessage, business: string, password: string): "missing" | "stale" | "bad" | null {
    const value = header(req, "proxy-authorization") || header(req, "authorization");
    if (!/^digest\s/i.test(value)) return "missing";
    const p: Record<string, string> = {};
    const re = /(\w+)=(?:"([^"]*)"|([^,\s]*))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(value.replace(/^digest\s+/i, "")))) p[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? "";
    const exp = this.nonces.get(p.nonce ?? "");
    if (!exp || exp < Date.now()) return "stale";
    if (normalizePhone(p.username ?? "", "") !== normalizePhone(business, "")) return "bad";
    const ha1 = md5(`${p.username}:${p.realm}:${password}`);
    const ha2 = md5(`INVITE:${p.uri}`);
    const expected = p.qop ? md5(`${ha1}:${p.nonce}:${p.nc}:${p.cnonce}:${p.qop}:${ha2}`) : md5(`${ha1}:${p.nonce}:${ha2}`);
    return expected === (p.response ?? "").toLowerCase() ? null : "bad";
  }

  private async onInvite(sock: Conn, req: SipMessage) {
    const callId = header(req, "call-id");
    const business = userOf(header(req, "to")) || userOf(req.uri);
    // Only numbers whose connection succeeded take calls; anything else is as if WhatsApp weren't set up.
    const lodge = connections
      .all("whatsapp")
      .find((c) => c.status === "ok" && normalizePhone(c.settings.number ?? "", "") === normalizePhone(business, ""));
    if (!lodge) {
      log.warn(`WhatsApp SIP: call ${callId} to ${business || "unknown number"}, which no lodge has connected`);
      this.respond(sock, req, 404, "Not Found", [], "", randomToken(10));
      return;
    }
    const secrets = (await connections.withSecrets(lodge.propertyId, "whatsapp"))?.secrets ?? {};
    const why = this.checkAuth(req, business, secrets.sipPassword ?? "");
    if (why === "missing" || why === "stale") return this.challenge(sock, req, why === "stale");
    if (why === "bad") {
      log.warn(`WhatsApp SIP: wrong credentials for ${business}. Reconnect WhatsApp under Connections to refresh the SIP password.`);
      connections.setStatus(lodge.propertyId, "whatsapp", "error", "Meta's call was refused: the SIP password no longer matches. Press Reconnect.");
      this.respond(sock, req, 403, "Forbidden", [], "", randomToken(10));
      return;
    }
    const localTag = randomToken(10);
    this.respond(sock, req, 100, "Trying");

    const property = properties.byId(lodge.propertyId);
    if (!property || !hasBrain(property.id)) {
      this.respond(sock, req, 480, "Temporarily Unavailable", [], "", localTag);
      return;
    }
    const offer = parseSdp(req.body);
    const codec = offer && chooseCodec(offer);
    const theirs = parseCryptoLines(req.body).find((c) => c.suite === SUITE);
    if (!offer || !codec || !theirs) {
      log.warn(`WhatsApp SIP: call ${callId} offered no usable audio (${!codec ? "no G.711" : "no " + SUITE + " key"})`);
      this.respond(sock, req, 488, "Not Acceptable Here", [], "", localTag);
      return;
    }

    const rtp = await RtpSession.createInRange(this.opts.rtpPortMin ?? 0, this.opts.rtpPortMax ?? 0);
    rtp.codec = codec.codec;
    rtp.pt = codec.pt;
    rtp.dtmfPt = offer.telephoneEvent;
    rtp.setRemote(offer.ip, offer.port);
    const ours = newKeys();
    const sender = new SrtpSender(ours);
    const receiver = new SrtpReceiver(theirs.keys);
    rtp.protect = (p) => sender.protect(p);
    rtp.unprotect = (p) => receiver.unprotect(p);
    const media = await this.mediaAddress(rtp);
    const answer = buildAnswer({
      ip: media.ip,
      port: media.port,
      pt: codec.pt,
      codec: codec.codec,
      telephoneEvent: offer.telephoneEvent,
      crypto: { tag: theirs.tag, suite: SUITE, inline: inlineOf(ours) },
      rtcpMux: /^a=rtcp-mux/m.test(req.body),
    });

    const call: WaCall = {
      callId,
      conn: sock,
      localTag,
      remoteFrom: header(req, "from"),
      localTo: `${header(req, "to")};tag=${localTag}`,
      remoteTarget: uriOf(header(req, "contact")) || uriOf(header(req, "from")),
      routeSet: headersAll(req, "record-route"),
      cseq: 1,
      acked: false,
      rtp,
      sessionId: `wa-${(header(req, "x-wa-meta-wacid") || callId).replace(/[^\w.-]/g, "").slice(-40)}`,
      propertyId: property.id,
      business,
      ended: false,
      answeredAt: Date.now(),
    };
    this.calls.set(callId, call);
    updateWhatsappSipStatus({ activeCalls: this.calls.size, lastCallAt: new Date().toISOString() });

    const ok = this.respond(
      sock,
      req,
      200,
      "OK",
      [
        ["Contact", `<sip:${business}@${this.opts.host}:${this.opts.port};transport=tls>`],
        ["Allow", "INVITE, ACK, CANCEL, BYE, OPTIONS, INFO"],
        ["Content-Type", "application/sdp"],
      ],
      answer,
      localTag,
    );
    call.inviteResponse = ok;
    // The stream is reliable, but the UAS still repeats a 2xx until the ACK arrives (RFC 3261 §13.3.1.4).
    let interval = 1000;
    const resend = () => {
      if (call.acked || call.ended) return;
      if (interval > 16_000) return this.endCall(call, "no ACK");
      this.send(sock, ok);
      interval *= 2;
      call.retransmit = setTimeout(resend, interval);
    };
    call.retransmit = setTimeout(resend, interval);

    // Start the 20 ms clock straight away: our first packet is the "maiden" SRTP packet Meta waits for.
    rtp.start();
    const caller = normalizePhone(userOf(call.remoteFrom));
    log.info(`WhatsApp: 📞 answered ${callId} for ${property.name} (${codec.codec}, SRTP) from ${caller || "unknown"}`);

    const sink: AudioSink = {
      play: (pcm, rate) => rtp.play(resample(pcm, rate, 8000)),
      clear: () => rtp.clear(),
      hangup: async () => {
        for (let i = 0; i < 200 && rtp.speaking && !call.ended; i++) await Bun.sleep(50);
        await Bun.sleep(400);
        this.hangup(call);
      },
    };
    const brains = (await resolveBrains(property.id)).filter((b) => b.kind !== "vapi");
    if (call.ended) return;
    if (!brains.length && !WhatsappSipServer.sessionFactory) return this.hangup(call);
    const opts = {
      property,
      sessionId: call.sessionId,
      callerPhone: caller,
      provider: "whatsapp",
      mode: "realtime-whatsapp",
      sink,
      brains,
      callContext:
        "This guest is calling on WhatsApp. Their confirmation and any deposit request details come to their WhatsApp chat, " +
        "not by SMS; say so when you confirm. Their WhatsApp number is the phone number above unless they give another.",
    };
    const live = (WhatsappSipServer.sessionFactory?.(opts) ?? new LiveSession(opts)) as LiveSession;
    call.live = live;
    rtp.onAudio = (pcm) => live.pushAudio(pcm, 8000);
    rtp.onDtmf = (digit) => live.pushNote(`The guest pressed ${digit} on the keypad`);
    live.start();
  }

  private async mediaAddress(rtp: RtpSession): Promise<{ ip: string; port: number }> {
    if (this.opts.publicIp) return { ip: this.opts.publicIp, port: rtp.localPort };
    if (this.opts.stun) {
      const [host, p] = this.opts.stun.split(":");
      const mapped = await rtp.stun(host!, Number(p ?? 3478)).catch(() => null);
      if (mapped) return mapped;
    }
    return { ip: localIPv4(), port: rtp.localPort };
  }

  /** We end the call (the receptionist said goodbye, or a guardrail). */
  hangup(call: WaCall) {
    if (call.ended) return;
    if (call.acked || call.inviteResponse) {
      const raw = buildSip(`BYE ${call.remoteTarget} SIP/2.0`, [
        ["Via", `SIP/2.0/TLS ${this.opts.host}:${this.opts.port};branch=${newBranch()}`],
        ["Max-Forwards", "70"],
        ...call.routeSet.map((r): [string, string] => ["Route", r]),
        ["From", call.localTo],
        ["To", call.remoteFrom],
        ["Call-ID", call.callId],
        ["CSeq", `${++call.cseq} BYE`],
        ["User-Agent", "SimuDesk/0.3"],
      ]);
      this.send(call.conn, raw);
    }
    this.endCall(call, "hung up by Simu Desk");
  }

  private endCall(call: WaCall, why: string) {
    if (call.ended) return;
    call.ended = true;
    if (call.retransmit) clearTimeout(call.retransmit);
    log.info(`WhatsApp: call ${call.callId} ended (${why}); srtp in ${call.rtp.packetsIn} / out ${call.rtp.packetsOut}, rejected ${call.rtp.rejected}`);
    call.rtp.stopClock();
    call.live?.close();
    setTimeout(() => call.rtp.close(), 300);
    this.calls.delete(call.callId);
    updateWhatsappSipStatus({ activeCalls: this.calls.size });
  }
}

function localIPv4(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const i of list ?? []) if (i.family === "IPv4" && !i.internal) return i.address;
  }
  return "127.0.0.1";
}

// ── Process-wide listener, started from server.ts ──

let server: WhatsappSipServer | null = null;
let certWatch: ReturnType<typeof setInterval> | null = null;

/** Certificate files: WHATSAPP_TLS_CERT/KEY, else the copy the deploy stack keeps next to the database. */
export function certFiles(): { cert: string; key: string } {
  const dir = join(dirname(config.databasePath), "tls");
  return { cert: config.whatsapp.tlsCert || join(dir, "cert.pem"), key: config.whatsapp.tlsKey || join(dir, "key.pem") };
}

/**
 * Start listening when WhatsApp calling can work here: a port, a domain name and a certificate. Without them the
 * rest of Simu Desk runs as before and the Connections page explains what's missing. Restarts itself when the
 * certificate is renewed.
 */
export function startWhatsappSip(hostOverride?: string): WhatsappSipServer | null {
  const port = config.whatsapp.sipPort;
  let host = hostOverride || config.whatsapp.sipHost;
  if (!host) {
    try {
      host = new URL(config.publicBaseUrl).hostname;
    } catch {}
  }
  updateWhatsappSipStatus({ host, port });
  if (!port) {
    updateWhatsappSipStatus({ listening: false, lastError: "WhatsApp calling is switched off on this server (WHATSAPP_SIP_PORT=0)." });
    return null;
  }
  // A laptop behind a web tunnel can't take WhatsApp calls: Meta needs TCP 5061 with a certificate for a fixed name.
  if (!host || /(^|\.)(localhost|trycloudflare\.com|ngrok(-free)?\.(app|dev|io)|ngrok\.io|loca\.lt)$/i.test(host) || /^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    updateWhatsappSipStatus({
      listening: false,
      lastError: `WhatsApp calls need the production server: a fixed domain name with TCP port 5061 open. ${host ? `${host} is a temporary or local address, so` : "Without one,"} they can't reach this copy. Everything else, including MoMo and Airtel deposits, works here.`,
    });
    return null;
  }
  const files = certFiles();
  if (!existsSync(files.cert) || !existsSync(files.key)) {
    updateWhatsappSipStatus({
      listening: false,
      lastError: `No TLS certificate yet for WhatsApp calls. The deploy stack copies Caddy's certificate to ${files.cert} within a few minutes of HTTPS going live; or set WHATSAPP_TLS_CERT and WHATSAPP_TLS_KEY.`,
    });
    return null;
  }
  let cert: string, key: string, expires: string | null = null;
  try {
    cert = readFileSync(files.cert, "utf8");
    key = readFileSync(files.key, "utf8");
    try {
      expires = new Date(new X509Certificate(cert).validTo).toISOString();
    } catch {}
  } catch (e) {
    updateWhatsappSipStatus({ listening: false, lastError: `Cannot read the TLS certificate: ${(e as Error).message}` });
    return null;
  }
  const s = new WhatsappSipServer({
    port,
    host,
    cert,
    key,
    publicIp: config.sip.publicIp,
    stun: config.sip.stun,
    rtpPortMin: config.sip.rtpPortMin,
    rtpPortMax: config.sip.rtpPortMax,
  });
  try {
    s.start();
  } catch (e) {
    updateWhatsappSipStatus({ listening: false, lastError: `Cannot listen on TCP ${port}: ${(e as Error).message}` });
    return null;
  }
  server = s;
  updateWhatsappSipStatus({ certFile: files.cert, certExpires: expires });
  log.info(`WhatsApp calls: listening for Meta on sips://${host}:${port}`);
  // Let's Encrypt renews every ~60 days: pick up the new certificate between calls.
  if (!certWatch) {
    let mtime = statSync(files.cert).mtimeMs;
    certWatch = setInterval(
      () => {
        try {
          const now = statSync(certFiles().cert).mtimeMs;
          if (now === mtime || (server && server.activeCalls > 0)) return;
          mtime = now;
          log.info("WhatsApp calls: certificate renewed, restarting the listener");
          server?.stop();
          server = null;
          startWhatsappSip(hostOverride);
        } catch {}
      },
      30 * 60_000,
    );
    (certWatch as any).unref?.();
  }
  return s;
}

/** Try again later (the deploy stack may copy the certificate a few minutes after first boot). */
export function startWhatsappSipWhenReady() {
  if (startWhatsappSip()) return;
  if (!config.whatsapp.sipPort) return;
  const t = setInterval(() => {
    if (server || startWhatsappSip()) clearInterval(t);
  }, 2 * 60_000);
  (t as any).unref?.();
}

export const whatsappSipServer = () => server;
