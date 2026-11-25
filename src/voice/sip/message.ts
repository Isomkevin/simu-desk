// Minimal SIP (RFC 3261) message parsing and building for a UDP user agent.

export interface SipMessage {
  isRequest: boolean;
  method: string; // request method, or the CSeq method for responses
  uri: string;
  status: number;
  reason: string;
  headers: [string, string][]; // canonical lower-case names, in order
  body: string;
}

const COMPACT: Record<string, string> = {
  v: "via",
  f: "from",
  t: "to",
  i: "call-id",
  m: "contact",
  l: "content-length",
  c: "content-type",
  k: "supported",
  e: "content-encoding",
  s: "subject",
  o: "event",
  r: "refer-to",
};

export function parseSip(raw: string): SipMessage | null {
  const sep = raw.indexOf("\r\n\r\n");
  const head = sep >= 0 ? raw.slice(0, sep) : raw;
  let body = sep >= 0 ? raw.slice(sep + 4) : "";
  // Unfold continuation lines.
  const lines = head.replace(/\r\n[ \t]+/g, " ").split("\r\n");
  const start = lines.shift();
  if (!start) return null;
  const headers: [string, string][] = [];
  for (const line of lines) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    let name = line.slice(0, i).trim().toLowerCase();
    name = COMPACT[name] ?? name;
    const value = line.slice(i + 1).trim();
    // Split comma-joined Via / Route / Record-Route values into separate entries.
    if (name === "via" || name === "route" || name === "record-route") {
      for (const part of splitCommas(value)) headers.push([name, part]);
    } else headers.push([name, value]);
  }
  const len = Number(headers.find(([n]) => n === "content-length")?.[1]);
  if (Number.isFinite(len) && len >= 0) body = Buffer.from(body).subarray(0, len).toString();

  const resp = /^SIP\/2\.0\s+(\d{3})\s*(.*)$/i.exec(start);
  if (resp) {
    const cseq = headers.find(([n]) => n === "cseq")?.[1] ?? "";
    return { isRequest: false, method: cseq.split(/\s+/)[1]?.toUpperCase() ?? "", uri: "", status: Number(resp[1]), reason: resp[2] ?? "", headers, body };
  }
  const req = /^([A-Z]+)\s+(\S+)\s+SIP\/2\.0$/i.exec(start);
  if (!req) return null;
  return { isRequest: true, method: req[1]!.toUpperCase(), uri: req[2]!, status: 0, reason: "", headers, body };
}

function splitCommas(v: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of v) {
    if (ch === '"') quote = !quote;
    if (!quote && ch === "<") depth++;
    if (!quote && ch === ">") depth--;
    if (ch === "," && depth === 0 && !quote) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export const header = (m: SipMessage, name: string) => m.headers.find(([n]) => n === name)?.[1] ?? "";
export const headersAll = (m: SipMessage, name: string) => m.headers.filter(([n]) => n === name).map(([, v]) => v);

const CANON: Record<string, string> = {
  via: "Via",
  from: "From",
  to: "To",
  "call-id": "Call-ID",
  cseq: "CSeq",
  contact: "Contact",
  "content-length": "Content-Length",
  "content-type": "Content-Type",
  "record-route": "Record-Route",
  route: "Route",
  "max-forwards": "Max-Forwards",
  "www-authenticate": "WWW-Authenticate",
  "proxy-authenticate": "Proxy-Authenticate",
  authorization: "Authorization",
  "proxy-authorization": "Proxy-Authorization",
  "user-agent": "User-Agent",
  allow: "Allow",
  supported: "Supported",
  expires: "Expires",
};
const canon = (n: string) => CANON[n.toLowerCase()] ?? n.replace(/(^|-)([a-z])/g, (_, d, c) => d + c.toUpperCase());

export function buildSip(startLine: string, headers: [string, string][], body = ""): string {
  const hs = headers.filter(([n]) => n.toLowerCase() !== "content-length").map(([n, v]) => `${canon(n)}: ${v}`);
  hs.push(`Content-Length: ${Buffer.byteLength(body)}`);
  return `${startLine}\r\n${hs.join("\r\n")}\r\n\r\n${body}`;
}

/** URI inside a name-addr (`"Name" <sip:x@y>;tag=1` → `sip:x@y`). */
export function uriOf(nameAddr: string): string {
  const m = /<([^>]+)>/.exec(nameAddr);
  return (m ? m[1]! : nameAddr.split(";")[0]!).trim();
}

/** User part of a SIP URI (`sip:+2547…@host` → `+2547…`). */
export function userOf(nameAddr: string): string {
  const uri = uriOf(nameAddr);
  return /^sips?:([^@;>]+)@/.exec(uri)?.[1] ?? "";
}

export function paramOf(value: string, name: string): string | undefined {
  // Only header params (after the URI's closing '>' if any).
  const tail = value.includes(">") ? value.slice(value.lastIndexOf(">")) : value;
  const m = new RegExp(`;\\s*${name}(?:=([^;,\\s]*))?`, "i").exec(tail);
  if (!m) return undefined;
  return m[1] ?? "";
}

export const tagOf = (v: string) => paramOf(v, "tag");

export const randomToken = (n = 10) => crypto.randomUUID().replace(/-/g, "").slice(0, n);
export const newBranch = () => `z9hG4bK${randomToken(16)}`;
