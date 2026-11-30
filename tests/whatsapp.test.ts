// WhatsApp calls end to end: a lodge connects its WhatsApp number (fake Meta Graph API), then "Meta" opens a
// TLS connection, sends an INVITE, answers the 407 digest challenge with the SIP password, and exchanges SRTP
// (SDES keys from the SDP) with the receptionist. The receptionist hangs up with a BYE over the same connection,
// and the guest's booking text goes out on WhatsApp instead of SMS. Plus SRTP against RFC 3711's test vectors.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildSip, header, parseSip, type SipMessage } from "../src/voice/sip/message";
import { digestHeader, parseChallenge } from "../src/voice/sip/digest";
import { deriveSessionKeys, inlineOf, newKeys, parseCryptoLines, SrtpReceiver, SrtpSender } from "../src/voice/sip/srtp";
import { mulawEncode } from "../src/lib/audio";

// ── Self-signed certificate for the TLS listener ──
const dir = mkdtempSync(join(tmpdir(), "wa-tls-"));
const gen = Bun.spawnSync(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"), "-days", "2", "-subj", "/CN=simu.example.rw"]);
if (gen.exitCode !== 0) throw new Error("openssl failed: " + gen.stderr.toString());
const CERT = await Bun.file(join(dir, "cert.pem")).text();
const KEY = await Bun.file(join(dir, "key.pem")).text();

// ── Fake Meta Graph API ──
const graphLog: { method: string; path: string; body: any }[] = [];
const SIP_PASSWORD = "meta-generated-pw";
const fakeGraph = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    const body = req.method === "POST" ? await req.json() : null;
    graphLog.push({ method: req.method, path: u.pathname + u.search, body });
    if (req.headers.get("authorization") !== "Bearer EAAG-test") return Response.json({ error: { message: "Invalid OAuth access token.", code: 190 } }, { status: 401 });
    if (u.pathname === "/v24.0/1098765432" && req.method === "GET") return Response.json({ display_phone_number: "+250 788 100 200", verified_name: "Kigali Hills Lodge", id: "1098765432" });
    if (u.pathname === "/v24.0/1098765432/settings" && req.method === "POST") return Response.json({ success: true });
    if (u.pathname === "/v24.0/1098765432/settings")
      return Response.json({ calling: { status: "ENABLED", sip: { status: "ENABLED", servers: [{ hostname: "simu.example.rw", port: 5061, sip_user_password: SIP_PASSWORD }] } } });
    if (u.pathname === "/v24.0/1098765432/messages") return Response.json({ messaging_product: "whatsapp", messages: [{ id: "wamid.TEST1" }] });
    return Response.json({ error: { message: "unknown" } }, { status: 404 });
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { calls, roomTypes } = await import("../src/repo");
const { connections } = await import("../src/connections");
const { createHold, getBooking } = await import("../src/booking");
const { finalizeBooking } = await import("../src/flows");
const { connectWhatsapp } = await import("../src/channels/whatsapp");
const { WhatsappSipServer } = await import("../src/voice/whatsapp/server");
const { updateWhatsappSipStatus } = await import("../src/voice/whatsapp/state");

let lodgeId = 0;
let server: InstanceType<typeof WhatsappSipServer>;
let port = 0;

// The receptionist stand-in: greets, counts what it hears, says goodbye after hearing some speech.
const fake = { started: 0, audioIn: 0, closed: 0, notes: [] as string[], sink: null as any, sessionId: "" };
WhatsappSipServer.sessionFactory = (o) => {
  fake.sink = o.sink;
  fake.sessionId = o.sessionId;
  calls.start(o.sessionId, o.property.id, o.callerPhone, o.provider, o.mode);
  return {
    start() {
      fake.started++;
      o.sink.play(new Int16Array(8000).fill(3000), 8000); // one second of "Muraho!"
    },
    pushAudio(pcm: Int16Array) {
      if (pcm.some((x) => Math.abs(x) > 1000)) fake.audioIn++;
      if (fake.audioIn === 10) setTimeout(() => o.sink.hangup(), 50);
    },
    pushNote(t: string) {
      fake.notes.push(t);
    },
    close() {
      fake.closed++;
    },
  } as any;
};

beforeAll(() => {
  config.whatsapp.graphBase = `http://localhost:${fakeGraph.port}/v24.0`;
  config.whatsapp.sipHost = "simu.example.rw";
  config.ai.geminiApiKey = "test-key"; // hasBrain()
  dbm.resetDatabase(":memory:");
  lodgeId = seedDemo({ atNumber: "+250788000100", ownerPhone: "+250788000111" });
  dbm.db.query("UPDATE properties SET country = 'RW', currency = 'RWF', languages = 'rw,en,fr' WHERE id = ?").run(lodgeId);
  server = new WhatsappSipServer({ port: 0, host: "simu.example.rw", cert: CERT, key: KEY, bind: "127.0.0.1", publicIp: "127.0.0.1" });
  port = server.start();
});
afterAll(() => {
  server.stop();
  fakeGraph.stop(true);
  config.ai.geminiApiKey = "";
  WhatsappSipServer.sessionFactory = null;
});

describe("SRTP (RFC 3711)", () => {
  test("session keys match the RFC's Appendix B.3 vectors", () => {
    const k = deriveSessionKeys({
      masterKey: new Uint8Array(Buffer.from("E1F97A0D3E018BE0D64FA32C06DE4139", "hex")),
      masterSalt: new Uint8Array(Buffer.from("0EC675AD498AFEEBB6960B3AABE6", "hex")),
    });
    expect(Buffer.from(k.encKey).toString("hex").toUpperCase()).toBe("C61E7A93744F39EE10734AFE3FF7A087");
    expect(Buffer.from(k.salt).toString("hex").toUpperCase()).toBe("30CBBC08863D8C85D49DB34A9AE1");
    expect(Buffer.from(k.authKey).toString("hex").toUpperCase()).toBe("CEBE321F6FF7716B6FD4AB49AF256A156D38BAA4");
  });

  test("round trip, tamper, replay and sequence wrap", () => {
    const keys = newKeys();
    const tx = new SrtpSender(keys);
    const rx = new SrtpReceiver(parseCryptoLines(`a=crypto:1 AES_CM_128_HMAC_SHA1_80 ${inlineOf(keys)}`)[0]!.keys);
    const pkt = (seq: number) => {
      const p = new Uint8Array(12 + 160);
      p[0] = 0x80;
      p[2] = seq >> 8;
      p[3] = seq & 0xff;
      p.set([1, 2, 3, 4], 8);
      p.fill(seq & 0xff, 12);
      return p;
    };
    for (const seq of [65533, 65534, 65535, 0, 1, 2]) {
      const s = tx.protect(pkt(seq));
      expect(s.length).toBe(12 + 160 + 10);
      expect(Buffer.from(s.subarray(12, 172)).equals(Buffer.from(pkt(seq).subarray(12)))).toBe(false);
      const back = rx.unprotect(s)!;
      expect(Buffer.from(back).equals(Buffer.from(pkt(seq)))).toBe(true);
      expect(rx.unprotect(s)).toBeNull(); // replay
    }
    const bad = tx.protect(pkt(3));
    bad[20] = bad[20]! ^ 1;
    expect(rx.unprotect(bad)).toBeNull();
  });
});

describe("connecting a lodge's WhatsApp number", () => {
  test("a laptop behind a web tunnel says plainly that WhatsApp calls need the production server", async () => {
    const { startWhatsappSip } = await import("../src/voice/whatsapp/server");
    const { whatsappSipStatus } = await import("../src/voice/whatsapp/state");
    const before = whatsappSipStatus();
    expect(startWhatsappSip("quiet-lake-1234.trycloudflare.com")).toBeNull();
    expect(whatsappSipStatus().lastError).toContain("production server");
    expect(whatsappSipStatus().lastError).toContain("MoMo and Airtel deposits, works here");
    updateWhatsappSipStatus(before);
  });

  test("a wrong token is reported in plain words", async () => {
    updateWhatsappSipStatus({ listening: true });
    await connections.save(lodgeId, "whatsapp", { number: "+250788100200", phoneNumberId: "1098765432" }, { accessToken: "EAAG-wrong" });
    const r = await connectWhatsapp(lodgeId);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("access token");
    expect(connections.get(lodgeId, "whatsapp")!.status).toBe("error");
  });

  test("until connecting succeeds, nothing changes: no call link, no WhatsApp texts, calls refused", async () => {
    const { whatsappCallLink, prefersWhatsapp } = await import("../src/channels/whatsapp");
    expect(connections.get(lodgeId, "whatsapp")!.status).toBe("error");
    expect(whatsappCallLink(lodgeId)).toBeNull();
    calls.start("pre-wa-1", lodgeId, "+250788777666", "whatsapp", "realtime-whatsapp");
    expect(prefersWhatsapp(lodgeId, "+250788777666")).toBe(false);
    const meta = await metaClient();
    meta.send(invite({ callId: "c-notready", to: "+250788100200", mediaPort: 40000, inline: inlineOf(newKeys()) }));
    expect((await meta.next((m) => header(m, "call-id") === "c-notready")).status).toBe(404);
    meta.sock.end();
    const room = roomTypes.forProperty(lodgeId)[0]!;
    const d = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
    const b = createHold({ propertyId: lodgeId, roomTypeId: room.id, guestName: "Eric", guestPhone: "+250788777666", checkIn: d(30), checkOut: d(31), guests: 1 });
    await finalizeBooking(b.id);
    const m = dbm.db.query<{ channel: string; body: string }, [string]>("SELECT channel, body FROM messages WHERE to_phone = ? AND kind = 'guest-confirmation'").get("+250788777666")!;
    expect(m.channel).toBe("sms");
    expect(m.body).not.toContain("wa.me");
  });

  test("switches calling on with SIP pointing here (SDES), and keeps Meta's SIP password encrypted", async () => {
    await connections.save(lodgeId, "whatsapp", { number: "+250788100200", phoneNumberId: "1098765432" }, { accessToken: "EAAG-test" });
    const r = await connectWhatsapp(lodgeId);
    expect(r).toMatchObject({ ok: true });
    const set = graphLog.find((g) => g.method === "POST" && g.path.endsWith("/settings") && g.body?.calling?.status === "ENABLED")!;
    expect(set.body.calling).toMatchObject({ srtp_key_exchange_protocol: "SDES", sip: { status: "ENABLED", servers: [{ hostname: "simu.example.rw", port: 5061 }] } });
    expect(graphLog.some((g) => g.path.includes("include_sip_credentials=true"))).toBe(true);
    const c = await connections.withSecrets(lodgeId, "whatsapp");
    expect(c!.secrets.sipPassword).toBe(SIP_PASSWORD);
    expect(c!.status).toBe("ok");
    const raw = dbm.db.query<{ secrets: string }, []>("SELECT secrets FROM lodge_connections WHERE kind = 'whatsapp'").get()!;
    expect(raw.secrets).not.toContain(SIP_PASSWORD);
    expect(raw.secrets).not.toContain("EAAG-test");
  });

  test("refuses a phone number ID that belongs to another number", async () => {
    await connections.save(lodgeId, "whatsapp", { number: "+250788999999", phoneNumberId: "1098765432" }, {});
    const r = await connectWhatsapp(lodgeId);
    expect(r.ok).toBe(false);
    expect(r.message).toContain("+250 788 100 200");
    await connections.save(lodgeId, "whatsapp", { number: "+250788100200" }, {});
    expect((await connectWhatsapp(lodgeId)).ok).toBe(true);
  });
});

// ── A minimal "Meta": TLS client that reads SIP messages off the stream ──
async function metaClient() {
  const inbox: SipMessage[] = [];
  let buf = "";
  const waiters: (() => void)[] = [];
  let ready: () => void = () => {};
  const handshake = new Promise<void>((r) => (ready = r));
  const sock = await Bun.connect({
    hostname: "127.0.0.1",
    port,
    tls: { rejectUnauthorized: false, serverName: "simu.example.rw" },
    socket: {
      handshake() {
        ready();
      },
      data(_s, chunk) {
        buf += Buffer.from(chunk).toString();
        for (;;) {
          const end = buf.indexOf("\r\n\r\n");
          if (end < 0) break;
          const len = Number(/content-length:\s*(\d+)/i.exec(buf.slice(0, end))?.[1] ?? 0);
          if (buf.length < end + 4 + len) break;
          const m = parseSip(buf.slice(0, end + 4 + len));
          buf = buf.slice(end + 4 + len);
          if (m) inbox.push(m);
          waiters.splice(0).forEach((w) => w());
        }
      },
    },
  });
  await handshake;
  const next = async (pred: (m: SipMessage) => boolean, ms = 4000): Promise<SipMessage> => {
    const t0 = Date.now();
    for (;;) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0]!;
      if (Date.now() - t0 > ms) throw new Error("timed out waiting for SIP message; have: " + inbox.map((m) => m.status || m.method).join(","));
      await new Promise<void>((r) => {
        waiters.push(r);
        setTimeout(r, 50);
      });
    }
  };
  return { sock, next, send: (raw: string) => sock.write(raw) };
}

function invite(o: { callId: string; to: string; mediaPort: number; inline: string; auth?: string; cseq?: number }) {
  const sdp =
    [
      "v=0",
      "o=- 1 1 IN IP4 127.0.0.1",
      "s=-",
      "c=IN IP4 127.0.0.1",
      "t=0 0",
      `m=audio ${o.mediaPort} RTP/SAVP 111 0 8 126`,
      "a=rtpmap:111 opus/48000/2",
      "a=rtpmap:0 PCMU/8000",
      "a=rtpmap:8 PCMA/8000",
      "a=rtpmap:126 telephone-event/8000",
      `a=crypto:1 AES_CM_128_HMAC_SHA1_80 ${o.inline}`,
      "a=rtcp-mux",
      "a=sendrecv",
    ].join("\r\n") + "\r\n";
  const headers: [string, string][] = [
    ["Via", `SIP/2.0/TLS 157.240.0.1:5061;branch=z9hG4bK${o.callId.slice(-8)}${o.cseq ?? 1}`],
    ["Max-Forwards", "70"],
    ["From", `"Aline" <sip:+250788123456@wa.meta.vc;transport=tls>;tag=meta${o.callId.slice(-4)}`],
    ["To", `<sip:${o.to}@simu.example.rw;transport=tls>`],
    ["Call-ID", o.callId],
    ["CSeq", `${o.cseq ?? 1} INVITE`],
    ["Contact", "<sip:+250788123456@157.240.0.1:5061;transport=tls>"],
    ["Record-Route", "<sip:157.240.0.1:5061;transport=tls;lr>"],
    ["x-wa-meta-wacid", "wacid.HBgMMjUwNzg4MTIzNDU2FQIAEhggQTk="],
    ["Content-Type", "application/sdp"],
  ];
  if (o.auth) headers.push(["Proxy-Authorization", o.auth]);
  return buildSip(`INVITE sip:${o.to}@simu.example.rw;transport=tls SIP/2.0`, headers, sdp);
}

describe("a WhatsApp call", () => {
  test("digest challenge, SRTP both ways, the receptionist answers and hangs up with a BYE", async () => {
    // Meta's media endpoint.
    const metaKeys = newKeys();
    const metaTx = new SrtpSender(metaKeys);
    let fromSimu = 0;
    let voicedFromSimu = 0;
    let rejected = 0;
    let metaRx: SrtpReceiver | null = null;
    const media = await Bun.udpSocket({
      hostname: "127.0.0.1",
      socket: {
        data(_s, buf) {
          if (!metaRx) return;
          const plain = metaRx.unprotect(buf);
          if (!plain) return void rejected++;
          fromSimu++;
          if (plain.subarray(12).some((b) => b !== 0xff && b !== 0x7f)) voicedFromSimu++;
        },
      },
    });

    const meta = await metaClient();
    const callId = "outgoing:wacid.HBgMMjUwNzg4MTIzNDU2FQIAEhggQTk=";
    meta.send(invite({ callId, to: "+250788100200", mediaPort: media.port, inline: inlineOf(metaKeys) }));
    const challenge = await meta.next((m) => m.status === 407);
    const ch = parseChallenge(header(challenge, "proxy-authenticate"))!;
    expect(ch.realm).toBe("simu.example.rw");
    const auth = digestHeader(ch, { username: "+250788100200", password: SIP_PASSWORD, method: "INVITE", uri: "sip:+250788100200@simu.example.rw;transport=tls" });
    meta.send(invite({ callId, to: "+250788100200", mediaPort: media.port, inline: inlineOf(metaKeys), auth, cseq: 2 }));
    const ok = await meta.next((m) => m.status === 200 && m.method === "INVITE");
    expect(ok.body).toContain("RTP/SAVP");
    expect(ok.body).toContain("a=rtpmap:0 PCMU/8000");
    expect(ok.body).toContain("a=rtcp-mux");
    expect(header(ok, "contact")).toContain("transport=tls");
    expect(header(ok, "record-route")).toContain("157.240.0.1");
    const crypto = parseCryptoLines(ok.body);
    expect(crypto[0]!.tag).toBe(1);
    metaRx = new SrtpReceiver(crypto[0]!.keys);
    const simuMedia = Number(/m=audio (\d+)/.exec(ok.body)![1]);
    meta.send(
      buildSip(`ACK sip:+250788100200@simu.example.rw;transport=tls SIP/2.0`, [
        ["Via", "SIP/2.0/TLS 157.240.0.1:5061;branch=z9hG4bKack1"],
        ["From", header(ok, "from")],
        ["To", header(ok, "to")],
        ["Call-ID", callId],
        ["CSeq", "2 ACK"],
      ]),
    );

    // Simu Desk sends first (the maiden packet), then the greeting.
    await Bun.sleep(300);
    expect(fromSimu).toBeGreaterThan(3);
    // The guest speaks: SRTP PCMU at 20 ms.
    const voiced = mulawEncode(new Int16Array(160).fill(6000));
    for (let seq = 1; seq <= 30; seq++) {
      const p = new Uint8Array(12 + 160);
      p[0] = 0x80;
      p[1] = 0;
      p[2] = seq >> 8;
      p[3] = seq & 0xff;
      new DataView(p.buffer).setUint32(4, seq * 160);
      p.set([9, 9, 9, 9], 8);
      p.set(voiced, 12);
      media.send(metaTx.protect(p), simuMedia, "127.0.0.1");
      await Bun.sleep(5);
    }
    // A forged packet (wrong key) is dropped, not heard.
    const forged = new SrtpSender(newKeys()).protect(Object.assign(new Uint8Array(172), { 0: 0x80, 3: 99 }));
    media.send(forged, simuMedia, "127.0.0.1");

    const bye = await meta.next((m) => m.isRequest && m.method === "BYE", 6000);
    expect(header(bye, "call-id")).toBe(callId);
    expect(header(bye, "route")).toContain("157.240.0.1");
    expect(bye.uri).toContain("+250788123456@157.240.0.1");
    expect(fake.started).toBe(1);
    expect(fake.audioIn).toBeGreaterThanOrEqual(10);
    expect(voicedFromSimu).toBeGreaterThan(10);
    expect(rejected).toBe(0);
    expect(fake.closed).toBe(1);
    expect(server.activeCalls).toBe(0);

    const call = calls.bySession(fake.sessionId)!;
    expect(call.provider).toBe("whatsapp");
    expect(call.caller).toBe("+250788123456");
    meta.sock.end();
    media.close();
  });

  test("wrong password → 403; unknown number → 404; no SRTP key → 488", async () => {
    const meta = await metaClient();
    const keys = inlineOf(newKeys());
    meta.send(invite({ callId: "c-badpw", to: "+250788100200", mediaPort: 40000, inline: keys }));
    const ch = parseChallenge(header(await meta.next((m) => m.status === 407), "proxy-authenticate"))!;
    const auth = digestHeader(ch, { username: "+250788100200", password: "guess", method: "INVITE", uri: "sip:+250788100200@simu.example.rw" });
    meta.send(invite({ callId: "c-badpw", to: "+250788100200", mediaPort: 40000, inline: keys, auth, cseq: 2 }));
    expect((await meta.next((m) => m.status >= 400 && header(m, "call-id") === "c-badpw" && m.status !== 407)).status).toBe(403);
    expect(connections.get(lodgeId, "whatsapp")!.status).toBe("error");
    connections.setStatus(lodgeId, "whatsapp", "ok");

    meta.send(invite({ callId: "c-unknown", to: "+250700000000", mediaPort: 40000, inline: keys }));
    expect((await meta.next((m) => header(m, "call-id") === "c-unknown")).status).toBe(404);

    meta.send(invite({ callId: "c-nokey", to: "+250788100200", mediaPort: 40000, inline: "inline:short" }));
    const ch2 = parseChallenge(header(await meta.next((m) => m.status === 407 && header(m, "call-id") === "c-nokey"), "proxy-authenticate"))!;
    const auth2 = digestHeader(ch2, { username: "+250788100200", password: SIP_PASSWORD, method: "INVITE", uri: "sip:+250788100200@simu.example.rw" });
    meta.send(invite({ callId: "c-nokey", to: "+250788100200", mediaPort: 40000, inline: "inline:short", auth: auth2, cseq: 2 }));
    expect((await meta.next((m) => header(m, "call-id") === "c-nokey" && m.status >= 200)).status).toBe(488);

    // Keep-alive ping gets a pong; OPTIONS gets 200.
    meta.send(buildSip("OPTIONS sip:simu.example.rw SIP/2.0", [["Via", "SIP/2.0/TLS 1.2.3.4;branch=z9hG4bKo"], ["From", "<sip:meta@wa.meta.vc>;tag=o"], ["To", "<sip:simu.example.rw>"], ["Call-ID", "opt1"], ["CSeq", "1 OPTIONS"]]));
    expect((await meta.next((m) => header(m, "call-id") === "opt1")).status).toBe(200);
    meta.sock.end();
  });

  test("after a WhatsApp call, the guest's booking texts go out on WhatsApp", async () => {
    const room = roomTypes.forProperty(lodgeId)[0]!;
    const d = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
    const b = createHold({ propertyId: lodgeId, roomTypeId: room.id, guestName: "Aline Uwase", guestPhone: "+250788123456", checkIn: d(5), checkOut: d(7), guests: 2 });
    await finalizeBooking(b.id);
    const sent = dbm.db.query<{ channel: string; kind: string; to_phone: string; provider_ref: string }, []>("SELECT channel, kind, to_phone, provider_ref FROM messages ORDER BY id").all();
    const guest = sent.find((m) => m.kind === "guest-confirmation" && m.to_phone === "+250788123456")!;
    expect(guest.channel).toBe("whatsapp");
    expect(guest.provider_ref).toBe("wamid.TEST1");
    const msg = graphLog.filter((g) => g.path.endsWith("/messages")).at(-1)!;
    expect(msg.body).toMatchObject({ messaging_product: "whatsapp", to: "250788123456", type: "text" });
    // The owner still gets an SMS.
    expect(sent.find((m) => m.kind === "owner-alert")!.channel).toBe("sms");
  });
});

describe("call link, QR code and payment buttons", () => {
  const { createHmac } = require("node:crypto") as typeof import("node:crypto");
  const APP_SECRET = "meta-app-secret";
  const room = () => roomTypes.forProperty(lodgeId)[0]!;
  const d = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
  let nth = 40;
  const book = async (phone: string) => {
    const b = createHold({ propertyId: lodgeId, roomTypeId: room().id, guestName: "Guest", guestPhone: phone, checkIn: d(nth), checkOut: d(nth + 1), guests: 1 });
    nth += 2;
    return finalizeBooking(b.id);
  };
  const lastWa = () => graphLog.filter((g) => g.path.endsWith("/messages")).at(-1)!;
  const hook = () => connections.get(lodgeId, "whatsapp")!.settings.webhookId!;
  const post = (payload: unknown, secret = APP_SECRET) => {
    const raw = JSON.stringify(payload);
    return app.fetch(
      new Request(`http://localhost/webhooks/whatsapp/${hook()}`, {
        method: "POST",
        body: raw,
        headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", secret).update(raw).digest("hex") },
      }),
    );
  };
  const incoming = (from: string, message: Record<string, unknown>) => ({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1098765432" }, messages: [{ from, id: `wamid.${Math.random()}`, timestamp: "1", ...message }] } }] }],
  });
  let app: any;

  beforeAll(async () => {
    app = (await import("../src/app")).app;
    process.env.MOBILE_MONEY_MODE = "demo";
    await connections.save(lodgeId, "mtn_momo", { environment: "sandbox", apiUser: "u" }, { apiKey: "k", subscriptionKey: "s" });
    connections.setStatus(lodgeId, "mtn_momo", "ok");
  });
  afterAll(() => {
    delete process.env.MOBILE_MONEY_MODE;
  });

  test("a call link and QR code once connected, and SMS confirmations carry the link", async () => {
    const { whatsappCallLink } = await import("../src/channels/whatsapp");
    expect(whatsappCallLink(lodgeId)).toBe("https://wa.me/call/250788100200");
    const { qrSvg } = await import("../src/lib/qr");
    const svg = qrSvg("https://wa.me/call/250788100200");
    expect(svg).toStartWith("<svg");
    expect(svg).toContain('viewBox="0 0 37 37"'); // version 3 at level M + quiet zone
    const b = await book("+250788222333"); // never called on WhatsApp: SMS, with the link
    const m = dbm.db.query<{ channel: string; body: string }, [string]>("SELECT channel, body FROM messages WHERE to_phone = ? AND kind = 'guest-confirmation'").get(b.guest_phone)!;
    expect(m.channel).toBe("sms");
    expect(m.body).toContain("wa.me/call/250788100200");
  });

  test("the Connections page shows the link, poster and QR download", async () => {
    const { properties } = await import("../src/repo");
    const slug = properties.byId(lodgeId)!.slug;
    const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
    const html = await (await app.fetch(new Request(`http://localhost/dashboard/integrations?p=${slug}`, { headers: auth }))).text();
    expect(html).toContain("https://wa.me/call/250788100200");
    expect(html).toContain("Print a poster");
    expect(html).toContain("Payment buttons");
    const qr = await app.fetch(new Request(`http://localhost/dashboard/integrations/conn/whatsapp/qr.svg?p=${slug}`, { headers: auth }));
    expect(qr.headers.get("content-type")).toContain("image/svg+xml");
    const poster = await (await app.fetch(new Request(`http://localhost/dashboard/integrations/conn/whatsapp/poster?p=${slug}`, { headers: auth }))).text();
    expect(poster).toContain("Call us free on WhatsApp");
    expect(poster).toContain("+250 788 100 200");
  });

  test("webhook: Meta's verification needs the token; deliveries need the app secret's signature", async () => {
    const { ensureWebhookIds } = await import("../src/channels/whatsapp");
    await ensureWebhookIds(lodgeId);
    const token = (await connections.withSecrets(lodgeId, "whatsapp"))!.secrets.verifyToken!;
    const bad = await app.fetch(new Request(`http://localhost/webhooks/whatsapp/${hook()}?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42`));
    expect(bad.status).toBe(403);
    const ok = await app.fetch(new Request(`http://localhost/webhooks/whatsapp/${hook()}?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=42`));
    expect(await ok.text()).toBe("42");
    // No app secret saved yet: deliveries are refused.
    expect((await post(incoming("250788123456", { type: "text", text: { body: "hi" } }))).status).toBe(403);
    await connections.save(lodgeId, "whatsapp", {}, { appSecret: APP_SECRET });
    connections.setSetting(lodgeId, "whatsapp", "appSecretSet", "1");
    connections.setStatus(lodgeId, "whatsapp", "ok");
    expect((await post(incoming("250788123456", { type: "text", text: { body: "hi" } }), "wrong-secret")).status).toBe(403);
    expect((await post(incoming("250788123456", { type: "text", text: { body: "hi" } }))).status).toBe(200);
  });

  test("after a WhatsApp call: confirmation with buttons; 'Another number' → the guest types it → MoMo request to it", async () => {
    const { resetWhatsappInbound } = await import("../src/channels/whatsapp-inbound");
    resetWhatsappInbound();
    const b = await book("+250788123456"); // called on WhatsApp in the call test
    const conf = lastWa();
    expect(conf.body.type).toBe("interactive");
    const ids = conf.body.interactive.action.buttons.map((x: any) => x.reply.id);
    expect(ids).toEqual([`dep:resend:${b.id}`, `dep:other:${b.id}`]);
    expect(getBooking(b.id)!.payment_status).toBe("pending");

    // Someone else pressing the button (a forwarded message) gets nothing.
    const before = graphLog.length;
    await post(incoming("250788999111", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: `dep:other:${b.id}`, title: "Indi nimero" } } }));
    await Bun.sleep(50);
    expect(graphLog.length).toBe(before);

    await post(incoming("250788123456", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: `dep:other:${b.id}`, title: "Indi nimero" } } }));
    expect(await waitFor(() => graphLog.length > before)).toBe(true);
    expect(lastWa().body.text.body).toContain("0788 123 456"); // asks for the number (example)

    // A number that isn't on a connected network is refused politely.
    await post(incoming("250788123456", { type: "text", text: { body: "0722 111 222" } }));
    expect(await waitFor(() => /0722|Airtel|ntiri|isn't|haiko|n'est/.test(JSON.stringify(lastWa().body)))).toBe(true);

    const oldCheckout = getBooking(b.id)!.mpesa_checkout_id;
    await post(incoming("250788123456", { type: "text", text: { body: "0788 555 666" } }));
    expect(await waitFor(() => getBooking(b.id)!.mpesa_checkout_id !== oldCheckout)).toBe(true);
    expect(getBooking(b.id)!.mpesa_checkout_id).toStartWith("momo:demo-");
    expect(await waitFor(() => JSON.stringify(lastWa().body).includes("+250 788 555 666"))).toBe(true);

    // "Resend request" straight away: told to check the phone instead of sending a second one.
    const checkout = getBooking(b.id)!.mpesa_checkout_id;
    const sentText = JSON.stringify(lastWa().body);
    const n = graphLog.length;
    await post(incoming("250788123456", { type: "interactive", interactive: { type: "button_reply", button_reply: { id: `dep:resend:${b.id}`, title: "Ongera" } } }));
    expect(await waitFor(() => graphLog.length > n)).toBe(true);
    expect(JSON.stringify(lastWa().body)).not.toBe(sentText);
    expect(JSON.stringify(lastWa().body)).toContain("788 555 666");
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(checkout);
  });

  test("a guest whose own number can't pay (foreign WhatsApp) gets one button per connected network", async () => {
    calls.start("wa-foreign", lodgeId, "+447700900123", "whatsapp", "realtime-whatsapp");
    const b = await book("+447700900123");
    const conf = lastWa();
    expect(conf.body.interactive.action.buttons.map((x: any) => x.reply.id)).toEqual([`dep:net:mtn_momo:${b.id}`]);
    expect(conf.body.interactive.action.buttons[0].reply.title).toBe("MTN MoMo");
    expect(getBooking(b.id)!.payment_status).toBe("none");
  });
});

async function waitFor(fn: () => boolean, ms = 2000) {
  for (let i = 0; i < ms / 20 && !fn(); i++) await Bun.sleep(20);
  return fn();
}
