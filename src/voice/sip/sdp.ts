// SDP offer parsing and answer building for a single audio stream (G.711 + RFC 4733 telephone-event).

export interface SdpOffer {
  ip: string;
  port: number;
  payloadTypes: number[];
  rtpmap: Record<number, string>; // pt → "PCMU/8000"
  telephoneEvent?: number;
}

export function parseSdp(body: string): SdpOffer | null {
  let sessionIp = "";
  let mediaIp = "";
  let port = 0;
  let pts: number[] = [];
  const rtpmap: Record<number, string> = {};
  let inAudio = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("c=")) {
      const ip = line.split(/\s+/)[2] ?? "";
      if (inAudio) mediaIp = ip;
      else sessionIp = ip;
    } else if (line.startsWith("m=")) {
      inAudio = line.startsWith("m=audio");
      if (inAudio) {
        const parts = line.slice(2).split(/\s+/);
        port = Number(parts[1]);
        pts = parts.slice(3).map(Number).filter((n) => Number.isFinite(n));
      }
    } else if (inAudio && line.startsWith("a=rtpmap:")) {
      const m = /^a=rtpmap:(\d+)\s+(\S+)/.exec(line);
      if (m) rtpmap[Number(m[1])] = m[2]!;
    }
  }
  if (!port) return null;
  // Static payload types may omit rtpmap.
  if (pts.includes(0) && !rtpmap[0]) rtpmap[0] = "PCMU/8000";
  if (pts.includes(8) && !rtpmap[8]) rtpmap[8] = "PCMA/8000";
  const te = pts.find((pt) => /^telephone-event\/8000/i.test(rtpmap[pt] ?? ""));
  return { ip: mediaIp || sessionIp, port, payloadTypes: pts, rtpmap, telephoneEvent: te };
}

export type Codec = "PCMU" | "PCMA";

export function chooseCodec(offer: SdpOffer): { pt: number; codec: Codec } | null {
  for (const pt of offer.payloadTypes) {
    const name = (offer.rtpmap[pt] ?? "").split("/")[0]!.toUpperCase();
    if (name === "PCMU" || name === "PCMA") return { pt, codec: name };
  }
  return null;
}

export function buildAnswer(opts: {
  ip: string;
  port: number;
  pt: number;
  codec: Codec;
  telephoneEvent?: number;
  /** SDES-SRTP (WhatsApp): answer RTP/SAVP with our key under the tag of the offer line we accepted. */
  crypto?: { tag: number; suite: string; inline: string };
  rtcpMux?: boolean;
}): string {
  const sessId = Date.now();
  const pts = [opts.pt, ...(opts.telephoneEvent !== undefined ? [opts.telephoneEvent] : [])];
  const lines = [
    "v=0",
    `o=SimuDesk ${sessId} ${sessId} IN IP4 ${opts.ip}`,
    "s=Simu Desk",
    `c=IN IP4 ${opts.ip}`,
    "t=0 0",
    `m=audio ${opts.port} ${opts.crypto ? "RTP/SAVP" : "RTP/AVP"} ${pts.join(" ")}`,
    `a=rtpmap:${opts.pt} ${opts.codec}/8000`,
    ...(opts.telephoneEvent !== undefined ? [`a=rtpmap:${opts.telephoneEvent} telephone-event/8000`, `a=fmtp:${opts.telephoneEvent} 0-16`] : []),
    ...(opts.crypto ? [`a=crypto:${opts.crypto.tag} ${opts.crypto.suite} ${opts.crypto.inline}`] : []),
    ...(opts.rtcpMux ? ["a=rtcp-mux"] : []),
    "a=ptime:20",
    "a=sendrecv",
  ];
  return lines.join("\r\n") + "\r\n";
}

/** Our offer when we place a call (the Vapi bridge leg): G.711 μ-law and A-law, plus DTMF events. */
export function buildOffer(opts: { ip: string; port: number }): string {
  const sessId = Date.now();
  return (
    [
      "v=0",
      `o=SimuDesk ${sessId} ${sessId} IN IP4 ${opts.ip}`,
      "s=Simu Desk",
      `c=IN IP4 ${opts.ip}`,
      "t=0 0",
      `m=audio ${opts.port} RTP/AVP 0 8 101`,
      "a=rtpmap:0 PCMU/8000",
      "a=rtpmap:8 PCMA/8000",
      "a=rtpmap:101 telephone-event/8000",
      "a=fmtp:101 0-16",
      "a=ptime:20",
      "a=sendrecv",
    ].join("\r\n") + "\r\n"
  );
}
