// Normalises voice webhooks from different providers into one shape.
// Africa's Talking posts form fields; SautiKit posts AT-compatible fields (form or JSON) with a few aliases.
import { normalizePhone } from "../lib/util";

export type VoiceProvider = "africastalking" | "sautikit";

export interface VoiceEvent {
  provider: VoiceProvider;
  sessionId: string;
  isActive: boolean;
  direction: string;
  caller: string;
  destination: string;
  dtmfDigits: string;
  recordingUrl: string;
  durationSeconds?: number;
  cost?: string;
  raw: Record<string, string>;
}

const pick = (o: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) if (o[k] !== undefined && o[k] !== "") return o[k]!;
  return "";
};

export async function readBody(req: Request): Promise<Record<string, string>> {
  const type = req.headers.get("content-type") ?? "";
  const out: Record<string, string> = {};
  try {
    if (type.includes("application/json")) {
      const json = (await req.json()) as Record<string, unknown>;
      const flat = (obj: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(obj)) {
          if (v && typeof v === "object" && !Array.isArray(v)) flat(v as Record<string, unknown>);
          else if (v !== null && v !== undefined) out[k] = String(v);
        }
      };
      flat(json);
    } else {
      const form = await req.formData();
      for (const [k, v] of form.entries()) out[k] = String(v);
    }
  } catch {
    /* empty or malformed body */
  }
  const url = new URL(req.url);
  for (const [k, v] of url.searchParams) if (!(k in out)) out[k] = v;
  return out;
}

export function normalizeVoiceEvent(provider: VoiceProvider, raw: Record<string, string>): VoiceEvent {
  const active = pick(raw, "isActive", "is_active", "active");
  const status = pick(raw, "callSessionState", "status", "event").toLowerCase();
  const ended = active === "0" || active === "false" || /completed|ended|hangup|call\.completed/.test(status);
  const duration = Number(pick(raw, "durationInSeconds", "duration", "duration_seconds"));
  const amount = pick(raw, "amount", "cost");
  const currency = pick(raw, "currencyCode", "currency");
  return {
    provider,
    sessionId: pick(raw, "sessionId", "session_id", "callSessionId", "call_id", "callId", "id"),
    isActive: !ended,
    direction: pick(raw, "direction") || "Inbound",
    caller: normalizePhone(pick(raw, "callerNumber", "caller_number", "from", "caller", "clientDialedNumber")),
    destination: normalizePhone(pick(raw, "destinationNumber", "destination_number", "to", "calledNumber", "called_number")),
    dtmfDigits: pick(raw, "dtmfDigits", "digits", "dtmf_digits").replace(/[^0-9*#]/g, ""),
    recordingUrl: pick(raw, "recordingUrl", "recording_url", "RecordingUrl"),
    durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : undefined,
    cost: amount ? `${currency} ${amount}`.trim() : undefined,
    raw,
  };
}
