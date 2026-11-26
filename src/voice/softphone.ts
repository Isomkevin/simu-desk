// The dashboard phone: Africa's Talking's browser (WebRTC) client, so the owner can call guests back from the lodge
// number without leaving Simu Desk. The browser gets a short-lived capability token from us (the API key never
// reaches the browser); when it dials, Africa's Talking calls our voice callback and we answer with a Dial.
import type { Property } from "../db";
import { config } from "../config";
import { log, normalizePhone } from "../lib/util";

const TOKEN_URL = process.env.AT_WEBRTC_TOKEN_URL || "https://webrtc.africastalking.com/capability-token/request";

/** Browser client name for a lodge: letters, digits and underscores only (AT allows no spaces). */
export const softphoneClientName = (p: Property) => `simudesk_${p.slug.replace(/[^a-zA-Z0-9]/g, "_")}`.slice(0, 40);

export interface SoftphoneToken {
  token: string;
  clientName: string;
  lifeTimeSec?: string;
}

export async function requestSoftphoneToken(p: Property): Promise<SoftphoneToken> {
  if (!config.at.apiKey || !config.at.username) throw new Error("Africa's Talking isn't connected (AT_USERNAME / AT_API_KEY).");
  if (!p.at_number) throw new Error("Add the lodge's Simu Desk number first (Receptionist page).");
  const clientName = softphoneClientName(p);
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { apiKey: config.at.apiKey, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ username: config.at.username, clientName, phoneNumber: p.at_number, incoming: true, outgoing: true, expire: "7200s" }),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  let j: any = {};
  try {
    j = JSON.parse(text);
  } catch {}
  if (!res.ok || !j.token) {
    log.warn(`softphone token: HTTP ${res.status} ${text.slice(0, 300)}`);
    throw new Error(j.errorMessage || j.message || `Africa's Talking refused the phone token (HTTP ${res.status}). Browser calling may need to be enabled on your AT account (voice@africastalking.com).`);
  }
  return { token: j.token, clientName: j.clientName ?? clientName, lifeTimeSec: j.lifeTimeSec };
}

/**
 * If this voice callback is the dashboard phone dialling out, returns the number it dialled.
 * AT identifies a browser client as "<username>.<clientName>"; the dialled number arrives as clientDialedNumber
 * (some setups put it in destinationNumber), so we check the candidates and never return the lodge's own number.
 */
export function softphoneDialledNumber(raw: Record<string, string>, lodgeNumbers: string[]): string | null {
  const caller = String(raw.callerNumber ?? raw.caller ?? "");
  if (!/simudesk_/i.test(caller) && !/simudesk_/i.test(String(raw.clientName ?? ""))) return null;
  const own = new Set(lodgeNumbers.filter(Boolean));
  for (const k of ["clientDialedNumber", "dialedNumber", "destinationNumber", "to", "calledNumber"]) {
    const v = normalizePhone(raw[k]);
    if (v && /^\+\d{9,15}$/.test(v) && !own.has(v)) return v;
  }
  log.warn(`dashboard phone call without a dialled number: ${JSON.stringify(raw).slice(0, 400)}`);
  return "";
}
