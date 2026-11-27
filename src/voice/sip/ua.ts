// Built-in SIP phone. Registers to Africa's Talking as one of your SIP phones, auto-answers calls that the
// voice callback <Dial>s to it, and connects the RTP audio to the lodge's voice brain.
//
//   guest ─PSTN─► AT number ─callback─► Simu Desk: <Dial phoneNumbers="agent@ke.sip.africastalking.com"/>
//                                         AT ─SIP INVITE─► this UA ─RTP⇄─► VoiceSession (Gemini / OpenAI / ElevenLabs / self-hosted)
//                                                                 └─RTP relay─► Vapi SIP number (hand-off brain)
//
// NAT-friendly for laptops behind a router: Via rport/received, CRLF keep-alives, STUN for the media port,
// and symmetric RTP (we send to wherever the far end's media comes from).
import { lookup } from "node:dns/promises";
import { networkInterfaces } from "node:os";
import type { udp } from "bun";
import { config } from "../../config";
import { properties } from "../../repo";
import { log, normalizePhone } from "../../lib/util";
import { resample } from "../../lib/audio";
import { LiveSession, type AudioSink } from "../live";
import type { GreetingKind } from "../../ai/prompt";
import { digestHeader, parseChallenge } from "./digest";
import { buildSip, header, headersAll, newBranch, paramOf, parseSip, randomToken, tagOf, uriOf, userOf, type SipMessage } from "./message";
import { RtpSession } from "./rtp";
import { buildAnswer, buildOffer, chooseCodec, parseSdp } from "./sdp";
import { calls } from "../../repo";
import { anyBrain, hasBrain, resolveBrains, type Brain } from "../brains";
import { endBridge, registerBridge } from "../handoff/vapi";

type Sock = udp.Socket<"buffer">;

// ── Hand-off from the AT voice callback to the SIP leg (so we know the real caller + session) ──
interface Handoff {
  sessionId: string;
  caller: string;
  propertyId: number;
  greeting?: GreetingKind;
  callContext?: string;
  at: number;
}
const handoffs: Handoff[] = [];
export function expectSipCall(h: Omit<Handoff, "at">) {
  handoffs.push({ ...h, at: Date.now() });
  while (handoffs.length > 20) handoffs.shift();
}
/** The AT call ended before its SIP leg arrived: forget it so it can't be matched to a later call. */
export function cancelSipHandoff(sessionId: string) {
  const i = handoffs.findIndex((h) => h.sessionId === sessionId);
  if (i >= 0) handoffs.splice(i, 1);
}
/** Match the INVITE to the AT call that dialled it: same caller if visible, otherwise the oldest pending. */
function takeHandoff(fromUser: string): Handoff | undefined {
  const cutoff = Date.now() - 60_000;
  while (handoffs.length && handoffs[0]!.at < cutoff) handoffs.shift();
  const from = normalizePhone(fromUser);
  const i = from ? handoffs.findIndex((h) => h.caller === from) : -1;
  return handoffs.splice(i >= 0 ? i : 0, 1)[0];
}

interface Dialog {
  callId: string;
  localTag: string;
  remoteFrom: string; // their From header (becomes To on our requests)
  localTo: string; // our To header with tag (becomes From on our requests)
  remoteTarget: string; // their Contact URI
  routeSet: string[];
  cseq: number;
  inviteResponse?: string;
  inviteSource: { ip: string; port: number };
  acked: boolean;
  rtp: RtpSession;
  live?: LiveSession;
  bridge?: BridgeLeg;
  sessionId?: string;
  answeredAt: number;
  retransmit?: ReturnType<typeof setTimeout>;
  ended: boolean;
}

/** Our outgoing leg to a hand-off platform (Vapi), relayed to the guest's leg. */
interface BridgeLeg {
  callId: string;
  from: string; // our From with tag
  to: string; // their To with tag (once answered)
  remoteTarget: string;
  routeSet: string[];
  cseq: number;
  dest: { ip: string; port: number };
  rtp: RtpSession;
  ack?: string;
  ended: boolean;
}

export interface SipStatus {
  enabled: boolean;
  registered: boolean;
  address: string;
  lastError: string;
  contact: string;
  activeCalls: number;
  lastRegisteredAt: string | null;
}

export class SipUserAgent {
  private sock!: Sock;
  private proxyIp = "";
  private localIp = "";
  private contactHost = "";
  private contactPort = 0;
  private registerCallId = `${randomToken(16)}@simu-desk`;
  private registerCseq = 0;
  private fromTag = randomToken(8);
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private keepAlive: ReturnType<typeof setInterval> | null = null;
  private pending = new Map<string, { resolve: (m: SipMessage) => void; timer: ReturnType<typeof setTimeout>; onProvisional?: () => void }>();
  private dialogs = new Map<string, Dialog>();
  private bridges = new Map<string, Dialog>(); // bridge leg Call-ID → the guest's dialog
  readonly status: SipStatus;

  constructor(
    private opts: {
      username: string;
      password: string;
      domain: string;
      proxy: string;
      port: number;
      localPort: number;
      publicIp?: string;
      rtpPortMin?: number;
      rtpPortMax?: number;
      stun?: string;
      expires: number;
    },
  ) {
    this.status = {
      enabled: true,
      registered: false,
      address: `${opts.username}@${opts.domain}`,
      lastError: "",
      contact: "",
      activeCalls: 0,
      lastRegisteredAt: null,
    };
  }

  get address() {
    return this.status.address;
  }

  async start() {
    this.proxyIp = /^\d+\.\d+\.\d+\.\d+$/.test(this.opts.proxy) ? this.opts.proxy : (await lookup(this.opts.proxy, { family: 4 })).address;
    this.sock = await Bun.udpSocket({
      port: this.opts.localPort,
      socket: {
        data: (_s, buf, port, addr) => this.onDatagram(buf.toString("utf8"), addr, port),
        error: (_s, err) => log.warn(`SIP socket: ${err.message}`),
      },
    });
    this.localIp = this.opts.publicIp || localIPv4();
    this.contactHost = this.localIp;
    this.contactPort = this.sock.port;
    log.info(`SIP: UA on udp/${this.sock.port}, registering ${this.address} via ${this.opts.proxy} (${this.proxyIp}:${this.opts.port})`);
    // CRLF keep-alive keeps the NAT binding for incoming INVITEs open.
    this.keepAlive = setInterval(() => this.sendRaw("\r\n\r\n", this.proxyIp, this.opts.port), 20_000);
    await this.register();
  }

  /** Remove our registration (Expires: 0) — used by the doctor so it never steals the live server's binding. */
  async unregister() {
    const saved = this.opts.expires;
    this.opts.expires = 0;
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    await this.register().catch(() => {});
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.opts.expires = saved;
  }

  stop() {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    if (this.keepAlive) clearInterval(this.keepAlive);
    for (const d of this.dialogs.values()) this.hangup(d);
    try {
      this.sock.close();
    } catch {}
  }

  // ── Registration ─────────────────────────────────────────────
  private async register(auth?: { header: string; value: string }, authTries = 0, natTries = 0): Promise<void> {
    const cseq = ++this.registerCseq;
    const branch = newBranch();
    const aor = `sip:${this.opts.username}@${this.opts.domain}`;
    const contact = `<sip:${this.opts.username}@${this.contactHost}:${this.contactPort};transport=udp>`;
    this.status.contact = contact;
    const headers: [string, string][] = [
      ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${branch};rport`],
      ["Max-Forwards", "70"],
      ["From", `<${aor}>;tag=${this.fromTag}`],
      ["To", `<${aor}>`],
      ["Call-ID", this.registerCallId],
      ["CSeq", `${cseq} REGISTER`],
      ["Contact", contact],
      ["Expires", String(this.opts.expires)],
      ["Allow", "INVITE, ACK, CANCEL, BYE, OPTIONS, INFO, NOTIFY"],
      ["User-Agent", "SimuDesk/0.2"],
    ];
    if (auth) headers.push([auth.header, auth.value]);
    let res: SipMessage;
    try {
      res = await this.request(buildSip(`REGISTER sip:${this.opts.domain} SIP/2.0`, headers), branch);
    } catch (err) {
      this.fail(`REGISTER timed out (${(err as Error).message}). Check SIP_PROXY / firewall (UDP ${this.opts.port}).`);
      return this.scheduleRegister(30);
    }

    if ((res.status === 401 || res.status === 407) && authTries < 2) {
      const ch = parseChallenge(header(res, res.status === 401 ? "www-authenticate" : "proxy-authenticate"));
      if (!ch) return this.fail("REGISTER challenge could not be parsed");
      const value = digestHeader(ch, { username: this.opts.username, password: this.opts.password, method: "REGISTER", uri: `sip:${this.opts.domain}` });
      return this.register({ header: res.status === 401 ? "Authorization" : "Proxy-Authorization", value }, authTries + 1, natTries);
    }
    if (res.status >= 200 && res.status < 300) {
      // Learn our public address from the registrar (rport/received) and re-register once if it differs.
      const via = header(res, "via");
      const received = paramOf(via, "received");
      const rport = Number(paramOf(via, "rport"));
      if (!this.opts.publicIp && received && rport && (received !== this.contactHost || rport !== this.contactPort) && natTries < 2) {
        log.info(`SIP: public address is ${received}:${rport} (NAT) — updating Contact`);
        this.contactHost = received;
        this.contactPort = rport;
        return this.register(undefined, 0, natTries + 1);
      }
      const expires = Number(paramOf(header(res, "contact"), "expires") || header(res, "expires") || this.opts.expires) || this.opts.expires;
      this.status.registered = true;
      this.status.lastError = "";
      this.status.lastRegisteredAt = new Date().toISOString();
      log.info(`SIP: ✅ registered ${this.address} (expires ${expires}s)`);
      return this.scheduleRegister(Math.max(30, Math.floor(expires * 0.8)));
    }
    this.fail(`REGISTER rejected: ${res.status} ${res.reason}`);
    this.scheduleRegister(60);
  }

  private scheduleRegister(seconds: number) {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.register().catch((e) => this.fail(String(e))), seconds * 1000);
  }

  private fail(msg: string) {
    this.status.registered = false;
    this.status.lastError = msg;
    log.warn(`SIP: ${msg}`);
  }

  /**
   * Sends a request and resolves with its final response (retransmits over UDP per RFC 3261 timer A).
   * By default to the registrar; for an INVITE, a provisional (100/180) stops retransmits and we wait up to timeoutMs.
   */
  private request(raw: string, branch: string, o: { dest?: { ip: string; port: number }; timeoutMs?: number; invite?: boolean } = {}): Promise<SipMessage> {
    const dest = o.dest ?? { ip: this.proxyIp, port: this.opts.port };
    const timeoutMs = o.timeoutMs ?? 8000;
    return new Promise((resolve, reject) => {
      let interval = 500;
      let elapsed = 0;
      let provisional = false;
      const send = () => this.sendRaw(raw, dest.ip, dest.port);
      const giveUp = () => {
        clearTimeout(entry.timer);
        clearTimeout(deadline);
        this.pending.delete(branch);
        reject(new Error("no response"));
      };
      const retry = () => {
        elapsed += interval;
        if (elapsed >= 8000 && !o.invite) return giveUp();
        if (provisional) return;
        send();
        interval = Math.min(interval * 2, 4000);
        entry.timer = setTimeout(retry, interval);
      };
      const deadline = setTimeout(giveUp, Math.max(timeoutMs, 1000));
      const entry = {
        resolve: (m: SipMessage) => {
          clearTimeout(deadline);
          resolve(m);
        },
        timer: setTimeout(retry, interval),
        onProvisional: o.invite
          ? () => {
              provisional = true;
              clearTimeout(entry.timer);
            }
          : undefined,
      };
      this.pending.set(branch, entry);
      send();
    });
  }

  // ── Incoming datagrams ───────────────────────────────────────
  private onDatagram(raw: string, ip: string, port: number) {
    if (!raw.trim()) return; // keep-alive pong
    const msg = parseSip(raw);
    if (!msg) return;
    if (!msg.isRequest) {
      const branch = paramOf(header(msg, "via"), "branch") ?? "";
      const p = this.pending.get(branch);
      if (msg.status < 200) {
        p?.onProvisional?.(); // INVITE: stop retransmitting, keep waiting for the answer
        return;
      }
      if (!p && msg.status < 300) {
        // A retransmitted 200 OK for our bridge INVITE: our ACK was lost, send it again.
        const leg = this.bridges.get(header(msg, "call-id"))?.bridge;
        if (leg?.ack) this.sendRaw(leg.ack, leg.dest.ip, leg.dest.port);
        return;
      }
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(branch);
        p.resolve(msg);
      }
      return;
    }
    switch (msg.method) {
      case "INVITE":
        this.onInvite(msg, ip, port).catch((e) => log.error("SIP INVITE", e));
        break;
      case "ACK": {
        const d = this.dialogs.get(header(msg, "call-id"));
        if (d) {
          d.acked = true;
          if (d.retransmit) clearTimeout(d.retransmit);
        }
        break;
      }
      case "BYE": {
        this.respond(msg, ip, port, 200, "OK");
        const d = this.dialogs.get(header(msg, "call-id"));
        if (d) this.endDialog(d, "remote hangup");
        const bridged = this.bridges.get(header(msg, "call-id"));
        if (bridged?.bridge) {
          bridged.bridge.ended = true; // they hung up: no BYE back to them
          this.hangup(bridged);
        }
        break;
      }
      case "CANCEL": {
        this.respond(msg, ip, port, 200, "OK");
        const d = this.dialogs.get(header(msg, "call-id"));
        if (d) this.endDialog(d, "cancelled");
        break;
      }
      case "INFO": {
        this.respond(msg, ip, port, 200, "OK");
        const signal = /Signal\s*=\s*([0-9*#A-D])/i.exec(msg.body)?.[1];
        const d = this.dialogs.get(header(msg, "call-id"));
        if (signal && d?.live) d.live.pushNote(`The guest pressed ${signal} on the keypad`);
        break;
      }
      case "OPTIONS":
      case "NOTIFY":
        this.respond(msg, ip, port, 200, "OK");
        break;
      default:
        this.respond(msg, ip, port, 501, "Not Implemented");
    }
  }

  private respond(req: SipMessage, ip: string, port: number, status: number, reason: string, extra: [string, string][] = [], body = "", toTag?: string) {
    const headers: [string, string][] = [];
    for (const v of headersAll(req, "via")) headers.push(["Via", v]);
    headers.push(["From", header(req, "from")]);
    let to = header(req, "to");
    if (toTag && !tagOf(to)) to = `${to};tag=${toTag}`;
    headers.push(["To", to], ["Call-ID", header(req, "call-id")], ["CSeq", header(req, "cseq")]);
    if (status >= 200 && status < 300 && req.method === "INVITE") for (const rr of headersAll(req, "record-route")) headers.push(["Record-Route", rr]);
    headers.push(["User-Agent", "SimuDesk/0.2"], ...extra);
    const raw = buildSip(`SIP/2.0 ${status} ${reason}`, headers, body);
    this.sendRaw(raw, ip, port);
    return raw;
  }

  // ── Calls ────────────────────────────────────────────────────
  private async onInvite(req: SipMessage, ip: string, port: number) {
    const callId = header(req, "call-id");
    const existing = this.dialogs.get(callId);
    if (existing) {
      if (existing.inviteResponse) this.sendRaw(existing.inviteResponse, ip, port); // retransmitted INVITE
      return;
    }
    const localTag = randomToken(10);
    this.respond(req, ip, port, 100, "Trying");

    const offer = parseSdp(req.body);
    const codec = offer && chooseCodec(offer);
    if (!offer || !codec) {
      this.respond(req, ip, port, 488, "Not Acceptable Here", [], "", localTag);
      return;
    }
    const handoff = takeHandoff(userOf(header(req, "from")));
    const property =
      (handoff && properties.byId(handoff.propertyId)) || properties.forNumber(userOf(header(req, "to"))) || properties.all()[0];
    if (!property || !hasBrain(property.id)) {
      this.respond(req, ip, port, 480, "Temporarily Unavailable", [], "", localTag);
      return;
    }

    const rtp = await RtpSession.createInRange(this.opts.rtpPortMin ?? 0, this.opts.rtpPortMax ?? 0);
    rtp.codec = codec.codec;
    rtp.pt = codec.pt;
    rtp.dtmfPt = offer.telephoneEvent;
    rtp.setRemote(offer.ip, offer.port);

    const { ip: mediaIp, port: mediaPort } = await this.mediaAddress(rtp);
    const answer = buildAnswer({ ip: mediaIp, port: mediaPort, pt: codec.pt, codec: codec.codec, telephoneEvent: offer.telephoneEvent });

    const dialog: Dialog = {
      callId,
      localTag,
      remoteFrom: header(req, "from"),
      localTo: `${header(req, "to")};tag=${localTag}`,
      remoteTarget: uriOf(header(req, "contact")) || uriOf(header(req, "from")),
      routeSet: headersAll(req, "record-route"),
      cseq: 1,
      inviteSource: { ip, port },
      acked: false,
      rtp,
      answeredAt: Date.now(),
      ended: false,
    };
    this.dialogs.set(callId, dialog);
    this.status.activeCalls = this.dialogs.size;

    const ok = this.respond(
      req,
      ip,
      port,
      200,
      "OK",
      [
        ["Contact", `<sip:${this.opts.username}@${this.contactHost}:${this.contactPort};transport=udp>`],
        ["Allow", "INVITE, ACK, CANCEL, BYE, OPTIONS, INFO, NOTIFY"],
        ["Content-Type", "application/sdp"],
      ],
      answer,
      localTag,
    );
    dialog.inviteResponse = ok;
    // Retransmit 200 OK until ACK (timer G).
    let interval = 500;
    const resend = () => {
      if (dialog.acked || dialog.ended) return;
      this.sendRaw(ok, ip, port);
      interval = Math.min(interval * 2, 4000);
      dialog.retransmit = setTimeout(resend, interval);
    };
    dialog.retransmit = setTimeout(resend, interval);

    const sessionId = handoff?.sessionId ?? `sip-${callId.slice(0, 24)}`;
    const caller = handoff ? handoff.caller : normalizePhone(userOf(dialog.remoteFrom));
    dialog.sessionId = sessionId;
    rtp.start();
    log.info(`SIP: 📞 answered ${callId} (${codec.codec}) caller ${caller || "unknown"} media ${offer.ip}:${offer.port} ⇄ ${mediaIp}:${mediaPort}`);

    // Which brain takes the call? A hand-off brain (Vapi) at the top of the list gets the whole call over SIP;
    // if it can't be reached, the next streaming brain answers instead.
    let brains = await resolveBrains(property.id);
    const first = brains[0];
    if (first?.kind === "vapi" && first.settings.sipUri) {
      if (await this.bridgeTo(dialog, first, { propertyId: property.id, sessionId, caller, greeting: handoff?.greeting, callContext: handoff?.callContext })) return;
      if (dialog.ended) return;
      brains = brains.filter((b) => b.kind !== "vapi");
      if (!brains.length) return this.hangup(dialog);
      log.warn(`SIP: Vapi hand-off failed for ${property.name}; ${brains[0]!.label} takes the call`);
    }
    this.startLive(dialog, { property, sessionId, caller, greeting: handoff?.greeting, callContext: handoff?.callContext, brains });
  }

  private startLive(
    dialog: Dialog,
    o: { property: NonNullable<ReturnType<typeof properties.byId>>; sessionId: string; caller: string; greeting?: GreetingKind; callContext?: string; brains: Brain[] },
  ) {
    const { rtp } = dialog;
    const sink: AudioSink = {
      play: (pcm, rate) => rtp.play(resample(pcm, rate, 8000)),
      clear: () => rtp.clear(),
      // Let the goodbye finish playing before sending BYE.
      hangup: async () => {
        for (let i = 0; i < 200 && rtp.speaking && !dialog.ended; i++) await Bun.sleep(50);
        await Bun.sleep(400);
        this.hangup(dialog);
      },
    };
    const live = new LiveSession({
      property: o.property,
      sessionId: o.sessionId,
      callerPhone: o.caller,
      provider: "africastalking-sip",
      mode: "realtime-sip",
      sink,
      greeting: o.greeting,
      callContext: o.callContext,
      brains: o.brains,
    });
    dialog.live = live;
    rtp.onAudio = (pcm) => live.pushAudio(pcm, 8000);
    rtp.onDtmf = (digit) => live.pushNote(`The guest pressed ${digit} on the keypad`);
    live.start();
  }

  /** The address the far end should send media to (public IP, STUN mapping, or our contact host). */
  private async mediaAddress(rtp: RtpSession): Promise<{ ip: string; port: number }> {
    if (!this.opts.publicIp && this.opts.stun) {
      const [host, p] = this.opts.stun.split(":");
      const mapped = await rtp.stun(host!, Number(p ?? 3478)).catch(() => null);
      if (mapped) return mapped;
    }
    return { ip: this.opts.publicIp || this.contactHost, port: rtp.localPort };
  }

  // ── Hand-off: call the lodge's Vapi SIP number and relay audio between the two legs ──
  private async bridgeTo(
    a: Dialog,
    brain: Brain,
    o: { propertyId: number; sessionId: string; caller: string; greeting?: GreetingKind; callContext?: string },
  ): Promise<boolean> {
    const target = brain.settings.sipUri!;
    let dest: { ip: string; port: number };
    try {
      const override = (process.env.VAPI_SIP_PROXY ?? "").trim();
      const [host, port] = override ? override.split(":") : [/@([^;>:]+)/.exec(target)?.[1] ?? "", "5060"];
      dest = { ip: /^\d+\.\d+\.\d+\.\d+$/.test(host!) ? host! : (await lookup(host!, { family: 4 })).address, port: Number(port || 5060) };
    } catch (e) {
      log.warn(`SIP bridge: cannot resolve ${target}: ${(e as Error).message}`);
      return false;
    }
    const rtp = await RtpSession.createInRange(this.opts.rtpPortMin ?? 0, this.opts.rtpPortMax ?? 0);
    const media = await this.mediaAddress(rtp);
    const leg: BridgeLeg = {
      callId: `${randomToken(16)}@simu-desk`,
      from: `<sip:simudesk@${this.contactHost}:${this.contactPort}>;tag=${randomToken(8)}`,
      to: `<${target}>`,
      remoteTarget: target,
      routeSet: [],
      cseq: 1,
      dest,
      rtp,
      ended: false,
    };
    a.bridge = leg;
    this.bridges.set(leg.callId, a);
    const branch = newBranch();
    const invite = buildSip(
      `INVITE ${target} SIP/2.0`,
      [
        ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${branch};rport`],
        ["Max-Forwards", "70"],
        ["From", leg.from],
        ["To", leg.to],
        ["Call-ID", leg.callId],
        ["CSeq", "1 INVITE"],
        ["Contact", `<sip:simudesk@${this.contactHost}:${this.contactPort};transport=udp>`],
        ["Allow", "INVITE, ACK, CANCEL, BYE, OPTIONS"],
        ["X-Simu-Session", o.sessionId],
        ...(o.caller ? ([["X-Simu-Caller", o.caller]] as [string, string][]) : []),
        ["User-Agent", "SimuDesk/0.2"],
        ["Content-Type", "application/sdp"],
      ],
      buildOffer(media),
    );
    const timeoutMs = Number(process.env.VAPI_BRIDGE_TIMEOUT_MS ?? 20_000);
    let res: SipMessage;
    try {
      res = await this.request(invite, branch, { dest, timeoutMs, invite: true });
    } catch {
      log.warn(`SIP bridge: no answer from ${target} within ${timeoutMs / 1000}s`);
      return this.dropBridge(a, leg);
    }
    if (res.status < 200 || res.status >= 300) {
      // ACK for a failed INVITE uses the INVITE's branch and the To tag from the response.
      this.sendRaw(
        buildSip(`ACK ${target} SIP/2.0`, [
          ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${branch};rport`],
          ["Max-Forwards", "70"],
          ["From", leg.from],
          ["To", header(res, "to")],
          ["Call-ID", leg.callId],
          ["CSeq", "1 ACK"],
        ]),
        dest.ip,
        dest.port,
      );
      log.warn(`SIP bridge: ${target} answered ${res.status} ${res.reason}`);
      return this.dropBridge(a, leg);
    }
    const answer = parseSdp(res.body);
    const codec = answer && chooseCodec(answer);
    leg.to = header(res, "to");
    leg.remoteTarget = uriOf(header(res, "contact")) || target;
    leg.routeSet = headersAll(res, "record-route").reverse();
    leg.ack = buildSip(`ACK ${leg.remoteTarget} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${newBranch()};rport`],
      ["Max-Forwards", "70"],
      ...leg.routeSet.map((r): [string, string] => ["Route", r]),
      ["From", leg.from],
      ["To", leg.to],
      ["Call-ID", leg.callId],
      ["CSeq", "1 ACK"],
    ]);
    this.sendRaw(leg.ack, dest.ip, dest.port);
    if (!answer || !codec) {
      log.warn(`SIP bridge: ${target} answered without a G.711 audio stream`);
      this.byeBridge(leg);
      return this.dropBridge(a, leg);
    }
    if (a.ended) {
      this.byeBridge(leg);
      this.dropBridge(a, leg);
      return true;
    }
    rtp.codec = codec.codec;
    rtp.pt = codec.pt;
    rtp.dtmfPt = answer.telephoneEvent;
    rtp.setRemote(answer.ip, answer.port);
    // Both legs are 8 kHz G.711: decode one side, re-encode for the other (codecs may differ).
    a.rtp.onAudio = (pcm) => rtp.play(pcm);
    rtp.onAudio = (pcm) => a.rtp.play(pcm);
    rtp.start();

    calls.start(o.sessionId, o.propertyId, o.caller, "africastalking-sip", "handoff-vapi");
    calls.setMode(o.sessionId, "handoff-vapi");
    registerBridge({ sessionId: o.sessionId, propertyId: o.propertyId, callerPhone: o.caller, callContext: o.callContext, greeting: o.greeting, hangup: () => this.hangup(a) });
    log.info(`SIP: 🔀 ${a.callId} handed to Vapi (${target}, ${codec.codec})`);
    return true;
  }

  private dropBridge(a: Dialog, leg: BridgeLeg): false {
    leg.ended = true;
    this.bridges.delete(leg.callId);
    if (a.bridge === leg) a.bridge = undefined;
    setTimeout(() => leg.rtp.close(), 300);
    return false;
  }

  private byeBridge(leg: BridgeLeg) {
    if (leg.ended) return;
    leg.ended = true;
    const raw = buildSip(`BYE ${leg.remoteTarget} SIP/2.0`, [
      ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${newBranch()};rport`],
      ["Max-Forwards", "70"],
      ...leg.routeSet.map((r): [string, string] => ["Route", r]),
      ["From", leg.from],
      ["To", leg.to],
      ["Call-ID", leg.callId],
      ["CSeq", `${++leg.cseq} BYE`],
      ["User-Agent", "SimuDesk/0.2"],
    ]);
    this.sendRaw(raw, leg.dest.ip, leg.dest.port);
  }

  /** We hang up (agent said goodbye, or Gemini closed). */
  hangup(d: Dialog) {
    if (d.ended) return;
    const cseq = ++d.cseq;
    const branch = newBranch();
    const headers: [string, string][] = [
      ["Via", `SIP/2.0/UDP ${this.contactHost}:${this.contactPort};branch=${branch};rport`],
      ["Max-Forwards", "70"],
      ...d.routeSet.map((r): [string, string] => ["Route", r]),
      ["From", d.localTo],
      ["To", d.remoteFrom],
      ["Call-ID", d.callId],
      ["CSeq", `${cseq} BYE`],
      ["User-Agent", "SimuDesk/0.2"],
    ];
    const raw = buildSip(`BYE ${d.remoteTarget} SIP/2.0`, headers);
    // Send via the proxy we registered with (works through NAT); fall back to the INVITE's source.
    this.sendRaw(raw, this.proxyIp, this.opts.port);
    if (d.inviteSource.ip !== this.proxyIp) this.sendRaw(raw, d.inviteSource.ip, d.inviteSource.port);
    this.endDialog(d, "local hangup");
  }

  private endDialog(d: Dialog, why: string) {
    if (d.ended) return;
    d.ended = true;
    if (d.retransmit) clearTimeout(d.retransmit);
    log.info(`SIP: call ${d.callId} ended (${why}); rtp in ${d.rtp.packetsIn} / out ${d.rtp.packetsOut}`);
    d.rtp.stopClock();
    d.live?.close();
    if (d.bridge) {
      const leg = d.bridge;
      this.byeBridge(leg);
      leg.rtp.stopClock();
      setTimeout(() => leg.rtp.close(), 300);
      this.bridges.delete(leg.callId);
      if (d.sessionId) endBridge(d.sessionId, Math.round((Date.now() - d.answeredAt) / 1000));
    }
    setTimeout(() => d.rtp.close(), 300);
    this.dialogs.delete(d.callId);
    this.status.activeCalls = this.dialogs.size;
  }

  private sendRaw(raw: string, ip: string, port: number) {
    try {
      this.sock.send(raw, port, ip);
    } catch (err) {
      log.warn("SIP send failed", String(err));
    }
  }
}

function localIPv4(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const ni of list ?? []) if (ni.family === "IPv4" && !ni.internal) return ni.address;
  }
  return "127.0.0.1";
}

// ── Singleton wiring ───────────────────────────────────────────
let ua: SipUserAgent | null = null;

export function sipStatus(): SipStatus | null {
  return ua?.status ?? null;
}

let realtimeEnabled = true;
/** Showcase / ops switch: route calls to the turn-based flow even while the SIP phone is registered. */
export function setRealtimeEnabled(on: boolean) {
  realtimeEnabled = on;
}

/** True when calls can be handed to the built-in realtime SIP phone. */
export function sipReady(): boolean {
  return realtimeEnabled && !!ua?.status.registered && anyBrain();
}

export function sipAddress(): string {
  return ua?.address ?? "";
}

export async function startSipPhone(): Promise<SipUserAgent | null> {
  const s = config.sip;
  if (!s.username || !s.password) return null;
  ua = new SipUserAgent({
    username: s.username,
    password: s.password,
    domain: s.domain,
    proxy: s.proxy || s.domain,
    port: s.port,
    localPort: s.localPort,
    publicIp: s.publicIp || undefined,
    rtpPortMin: s.rtpPortMin,
    rtpPortMax: s.rtpPortMax,
    stun: s.stun || undefined,
    expires: s.expires,
  });
  await ua.start().catch((e) => log.error("SIP start failed", e));
  return ua;
}

export function stopSipPhone() {
  ua?.stop();
  ua = null;
}
