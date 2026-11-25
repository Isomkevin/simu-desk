// Optional SautiKit adapter. Simu Desk is provider-agnostic: SautiKit accepts Africa's Talking-style voice XML,
// so by default its calls run through exactly the same turn-based flow as AT (SAUTIKIT_MODE=turn).
//
// SAUTIKIT_MODE=stream answers new calls with SautiKit's Stream action instead, which forks live audio to
// /realtime/sautikit for full-duplex Gemini Live conversation. Validate the action JSON with SautiKit's
// `validate_voice_actions` MCP tool before going live — field names follow their Node SDK example.
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config";
import { calls, properties } from "../repo";
import type { VoiceEvent } from "./inbound";

export function wantsStream(ev: VoiceEvent): boolean {
  return ev.provider === "sautikit" && config.sautikit.mode === "stream" && ev.isActive && !calls.bySession(ev.sessionId);
}

export function streamActions(ev: VoiceEvent): Record<string, unknown> {
  const property = properties.forNumber(ev.destination);
  const wsBase = config.publicBaseUrl.replace(/^http/, "ws");
  const url = new URL(`${wsBase}/realtime/sautikit`);
  url.searchParams.set("session", ev.sessionId);
  url.searchParams.set("caller", ev.caller);
  url.searchParams.set("to", ev.destination);
  if (property) url.searchParams.set("property", property.slug);
  if (config.webhookSecret) url.searchParams.set("key", config.webhookSecret);
  return {
    actions: [
      {
        stream: {
          url: url.toString(),
          connect: true,
          track: "both_tracks",
          bidirectionalSamplingRate: config.sautikit.streamSampleRate,
        },
      },
    ],
  };
}

/**
 * Verifies `X-Sautikit-Signature: t=<ts>,v1=<hex>` — HMAC-SHA256 over `body + "." + ts` (per SautiKit docs).
 * Returns true when no secret is configured.
 */
export function verifySautikitSignature(rawBody: string, header: string | null, secret = process.env.SAUTIKIT_WEBHOOK_SECRET ?? ""): boolean {
  if (!secret) return true;
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.trim().split("=") as [string, string]));
  if (!parts.t || !parts.v1) return false;
  const expected = createHmac("sha256", secret).update(`${rawBody}.${parts.t}`).digest("hex");
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(parts.v1, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
