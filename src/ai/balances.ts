// Balances we can read, and telling people when keys run low or out.
//
//  • Africa's Talking: the account's credit (calls and SMS stop when it reaches zero).
//  • ElevenLabs: characters used this billing period against the plan's limit.
//  • Gemini and OpenAI have no balance API for a key: Simu Desk learns from their answers ("quota exceeded") and,
//    when a daily limit is set for a key, from counting its requests.
//
// A lodge's own key that runs out or is refused texts the lodge owner (at most twice a day per key). The
// server's keys and the Africa's Talking balance show in the admin panel and the operator console.
import { config } from "../config";
import { db, nowIso } from "../db";
import { getSetting } from "../governance";
import { log } from "../lib/util";
import { properties } from "../repo";
import { sendSms } from "../channels/sms";
import { elevenApiBase } from "../voice/engines/elevenlabs";
import { resolveBrains, serverBrains, voiceConnections } from "../voice/brains";
import { describeState, keyHealth, onKeyProblem, PROVIDER_NAME, reportBalance, reportKeyFailure, type KeyRef } from "./keys";

export const AT_REF = "at:account";

/** Credit below which Africa's Talking counts as running low (in the account's currency). */
export const atLowBalance = () => Number(getSetting("at_low_balance") ?? process.env.AT_LOW_BALANCE ?? 200) || 200;

function atBase(): string {
  return (config.at.userApiBase || (config.at.sandbox ? "https://api.sandbox.africastalking.com" : "https://api.africastalking.com")).replace(/\/+$/, "");
}

export async function refreshAtBalance(): Promise<void> {
  if (!config.at.apiKey) return;
  const key: KeyRef = { ref: AT_REF, provider: "africastalking", label: `Africa's Talking account (${config.at.username})` };
  try {
    const res = await fetch(`${atBase()}/version1/user?username=${encodeURIComponent(config.at.username)}`, {
      headers: { apiKey: config.at.apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      reportKeyFailure(key, `HTTP ${res.status} ${(await res.text()).slice(0, 120)}`, res.status);
      return;
    }
    const j = (await res.json()) as { UserData?: { balance?: string } };
    const m = /([A-Z]{3})\s*(-?[\d.,]+)/.exec(j.UserData?.balance ?? "");
    if (!m) return;
    const amount = Number(m[2]!.replace(/,/g, ""));
    const low = atLowBalance();
    reportBalance(key, {
      balance: amount,
      unit: m[1]!,
      low: amount < low,
      empty: amount <= 0,
      detail: `${m[1]} ${amount.toLocaleString("en-KE", { maximumFractionDigits: 2 })} credit${amount < low ? ` (below ${m[1]} ${low})` : ""}`,
    });
  } catch (e) {
    log.warn(`balances: Africa's Talking balance check failed: ${(e as Error).message}`);
  }
}

/** ElevenLabs characters used this period, for each ElevenLabs brain (the lodges' and the server's). */
export async function refreshElevenLabs(): Promise<void> {
  const brains = [...serverBrains().filter((b) => b.kind === "elevenlabs")];
  for (const p of properties.all()) {
    if (!voiceConnections.forProperty(p.id).some((r) => r.kind === "elevenlabs" && r.enabled)) continue;
    brains.push(...(await resolveBrains(p.id)).filter((b) => b.kind === "elevenlabs" && b.source === "lodge"));
  }
  for (const b of brains) {
    const key: KeyRef = {
      ref: b.keyRef ?? b.id,
      provider: "elevenlabs",
      label: b.label,
      propertyId: b.connectionId ? (voiceConnections.byId(b.connectionId)?.property_id ?? null) : null,
    };
    try {
      const res = await fetch(`${elevenApiBase()}/v1/user/subscription`, { headers: { "xi-api-key": b.apiKey }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) {
        reportKeyFailure(key, `HTTP ${res.status} ${(await res.text()).slice(0, 120)}`, res.status);
        continue;
      }
      const j = (await res.json()) as { character_count?: number; character_limit?: number; next_character_count_reset_unix?: number };
      const used = j.character_count ?? 0;
      const limit = j.character_limit ?? 0;
      if (!limit) continue;
      const pct = used / limit;
      reportBalance(key, {
        balance: Math.max(0, limit - used),
        limit,
        unit: "characters",
        low: pct >= 0.8,
        empty: pct >= 1,
        until: j.next_character_count_reset_unix ? new Date(j.next_character_count_reset_unix * 1000) : null,
        detail: `${Math.round(pct * 100)}% of ${limit.toLocaleString("en-KE")} characters used this period`,
      });
    } catch (e) {
      log.warn(`balances: ElevenLabs check for ${b.label} failed: ${(e as Error).message}`);
    }
  }
}

export async function refreshBalances(): Promise<void> {
  await Promise.all([refreshAtBalance(), refreshElevenLabs()]);
}

let timer: ReturnType<typeof setInterval> | null = null;
export function startBalanceChecks(everyMs = 15 * 60_000) {
  if (timer) return;
  void refreshBalances();
  timer = setInterval(() => void refreshBalances(), everyMs);
  (timer as any).unref?.();
}

// ── Telling the lodge owner about their own keys ──
onKeyProblem(({ key, state, until }) => {
  if (!key.propertyId || state === "busy") return;
  const p = properties.byId(key.propertyId);
  if (!p?.owner_phone) return;
  const h = keyHealth.get(key.ref);
  if (h?.notified_at && Date.now() - Date.parse(h.notified_at) < 12 * 3600_000) return;
  db.query("UPDATE key_health SET notified_at = ? WHERE ref = ?").run(nowIso(), key.ref);
  const what = describeState({ state, until: until?.toISOString() ?? null, detail: h?.detail ?? "" }).toLowerCase();
  const next =
    state === "low"
      ? "Top it up or add another key under Connections."
      : "Open Simu Desk to see which key calls use meanwhile, or add another key under Connections.";
  void sendSms(p.owner_phone, `Simu Desk: your ${PROVIDER_NAME[key.provider]} key "${key.label}" is ${what}. ${next}`, p.id, "owner-alert");
});
