// Vapi hand-off ("Way B"): Vapi takes the whole call and books through Simu Desk.
//
//   guest ─PSTN─► AT ─SIP─► Simu Desk UA ══ RTP relay ══► Vapi SIP number (sip:<user>@sip.vapi.ai)
//                                                        │
//              Simu Desk ◄─HTTPS webhooks── Vapi ────────┘  assistant-request → today's prompt + tools
//                                                          tool-calls        → executeTool (same booking engine)
//                                                          end-of-call-report → transcript + summary + ring-back
//
// Setup is one click: provisionVapi() creates a SIP phone number in the owner's Vapi account whose server URL
// points back here with a per-lodge key. No assistant is stored in Vapi: every call gets a fresh one from us.
import { config } from "../../config";
import { executeTool, toolDeclarations, type AgentContext } from "../../ai/tools";
import { greeting, systemPrompt, type GreetingKind } from "../../ai/prompt";
import { calls, properties } from "../../repo";
import { sendSms } from "../../channels/sms";
import { handleCallEnded } from "../../callbacks";
import { sendOwnerCallSummary } from "../../flows";
import { summarizeCall } from "../../ai/agent";
import { log } from "../../lib/util";
import { toJsonSchema } from "../engines/types";
import { meter, meterVoiceMinutes, prices } from "../../governance";
import { voiceConnections, type Brain } from "../brains";
import type { Property } from "../../db";

// ── API ───────────────────────────────────────────────────────────────────────────
export function vapiApiBase(region = ""): string {
  const o = (process.env.VAPI_API_BASE ?? "").trim();
  if (o) return o.replace(/\/+$/, "");
  return region.trim().toLowerCase() === "eu" ? "https://api.eu.vapi.ai" : "https://api.vapi.ai";
}
export function vapiSipDomain(region = ""): string {
  return region.trim().toLowerCase() === "eu" ? "sip.eu.vapi.ai" : "sip.vapi.ai";
}

async function vapiFetch(apiKey: string, region: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${vapiApiBase(region)}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {}
  if (!res.ok) {
    const why = res.status === 401 || res.status === 403 ? "Vapi rejected the API key (use the private key, not the public one)" : `Vapi answered ${res.status}`;
    throw new Error(`${why}: ${(body?.message ?? text).toString().slice(0, 200)}`);
  }
  return body;
}

/** Health check for the Connections page: key works, and the SIP number we made still exists. */
export async function vapiCheck(b: Brain): Promise<{ ok: boolean; detail: string }> {
  const region = b.settings.region ?? "";
  if (b.settings.phoneNumberId) {
    const n = await vapiFetch(b.apiKey, region, `/phone-number/${encodeURIComponent(b.settings.phoneNumberId)}`);
    const url = n?.server?.url ?? n?.serverUrl ?? "";
    if (url && !url.startsWith(`${config.publicBaseUrl}/hooks/vapi`))
      return { ok: false, detail: `Vapi sends this number's webhooks to ${url.split("?")[0]}, not this server. Click Set up again.` };
    return { ok: true, detail: `Key works; calls are handed to ${n?.sipUri ?? b.settings.sipUri}` };
  }
  await vapiFetch(b.apiKey, region, "/phone-number?limit=1");
  return { ok: true, detail: "Key works. Click Set up to create the SIP number calls are handed to." };
}

/** One-click setup: a Vapi SIP number whose webhooks come back to this lodge. */
export async function provisionVapi(apiKey: string, property: Property, region = ""): Promise<{ phoneNumberId: string; sipUri: string; hookKey: string }> {
  const hookKey = crypto.randomUUID().replace(/-/g, "");
  const user = `simudesk-${property.slug}-${hookKey.slice(0, 6)}`.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40);
  const sipUri = `sip:${user}@${vapiSipDomain(region)}`;
  const n = await vapiFetch(apiKey, region, "/phone-number", {
    method: "POST",
    body: JSON.stringify({
      provider: "vapi",
      sipUri,
      name: `Simu Desk – ${property.name}`.slice(0, 40),
      server: { url: hookUrl(property.slug, hookKey), timeoutSeconds: 20 },
    }),
  });
  log.info(`Vapi: created SIP number ${sipUri} for ${property.name}`);
  return { phoneNumberId: String(n?.id ?? ""), sipUri: n?.sipUri ?? sipUri, hookKey };
}

export function hookUrl(slug: string, hookKey: string): string {
  const u = new URL("/hooks/vapi", config.publicBaseUrl + "/");
  u.searchParams.set("p", slug);
  u.searchParams.set("key", hookKey);
  return u.toString();
}

// ── Calls being handed to Vapi right now ─────────────────────────────────────────
export interface Bridge {
  sessionId: string;
  propertyId: number;
  callerPhone: string;
  callContext?: string;
  greeting?: GreetingKind;
  vapiCallId?: string;
  ctx: AgentContext;
  toolCalls: number;
  toolErrors: number;
  startedAt: number;
  ended: boolean;
  reported: boolean;
  /** Hang up both legs (set by the SIP bridge). */
  hangup: () => void;
}
const bridges = new Map<string, Bridge>();

export function registerBridge(b: Omit<Bridge, "ctx" | "toolCalls" | "toolErrors" | "startedAt" | "ended" | "reported" | "hangup"> & { hangup?: () => void }): Bridge {
  const property = properties.byId(b.propertyId)!;
  const bridge: Bridge = {
    ...b,
    ctx: { property, sessionId: b.sessionId, callerPhone: b.callerPhone, channel: "realtime", callContext: b.callContext },
    toolCalls: 0,
    toolErrors: 0,
    startedAt: Date.now(),
    ended: false,
    reported: false,
    hangup: b.hangup ?? (() => {}),
  };
  bridges.set(b.sessionId, bridge);
  return bridge;
}

/** The SIP legs are gone. Wait a little for Vapi's end-of-call report, then settle the call anyway. */
export function endBridge(sessionId: string, durationSeconds?: number) {
  const b = bridges.get(sessionId);
  if (!b || b.ended) return;
  b.ended = true;
  calls.end(sessionId, { duration: durationSeconds ?? Math.round((Date.now() - b.startedAt) / 1000) });
  calls.setEngineStats(sessionId, { engine: "vapi", firstAudioMs: null, toolCalls: b.toolCalls, toolErrors: b.toolErrors });
  setTimeout(() => settle(b), Number(process.env.VAPI_REPORT_WAIT_MS ?? 90_000)).unref?.();
}

function settle(b: Bridge) {
  if (b.reported) return;
  b.reported = true;
  bridges.delete(b.sessionId);
  meterVoiceMinutes(b.propertyId, b.sessionId, "vapi", (Date.now() - b.startedAt) / 1000); // no report from Vapi: estimate
  handleCallEnded(b.sessionId, { afterHandoff: true });
  sendOwnerCallSummary(b.sessionId, summarizeCall).catch((e) => log.error("owner summary", e));
}

/** Find the bridge a Vapi webhook is about: by Vapi call id, our session id in the SIP headers, or the newest open one. */
function bridgeFor(propertyId: number, call: any): Bridge | undefined {
  const vapiId = String(call?.id ?? "");
  const open = [...bridges.values()].filter((b) => b.propertyId === propertyId && !b.reported);
  if (vapiId) {
    const known = open.find((b) => b.vapiCallId === vapiId);
    if (known) return known;
  }
  const blob = JSON.stringify(call ?? {});
  const byHeader = open.find((b) => blob.includes(b.sessionId));
  const pick = byHeader ?? open.filter((b) => !b.vapiCallId).sort((a, b) => b.startedAt - a.startedAt)[0];
  if (pick && vapiId) pick.vapiCallId = vapiId;
  return pick;
}

export const _bridges = bridges; // tests

// ── Webhooks ──────────────────────────────────────────────────────────────────────
function vapiConnection(property: Property) {
  return voiceConnections.forProperty(property.id).find((r) => r.kind === "vapi");
}

export function verifyHook(slug: string, key: string, headerSecret = ""): Property | null {
  const property = properties.bySlug(slug);
  if (!property) return null;
  const row = vapiConnection(property);
  const want = row ? voiceConnections.settings(row).hookKey : "";
  if (!want) return null;
  return key === want || headerSecret === want ? property : null;
}

function toolList(property: Property) {
  return toolDeclarations("realtime").map((t) => ({
    type: "function",
    async: false,
    function: { name: t.name, description: t.description, parameters: toJsonSchema(t.parameters as any) },
  }));
}

function splitModel(s = "") {
  const [provider, ...rest] = s.split("/");
  return rest.length ? { provider: provider!, model: rest.join("/") } : { provider: "openai", model: s || "gpt-4o" };
}

export function assistantFor(property: Property, bridge?: Bridge) {
  const row = vapiConnection(property);
  const s = row ? voiceConnections.settings(row) : {};
  const caller = bridge?.callerPhone ?? "";
  const { provider, model } = splitModel(s.model);
  const kind = bridge?.greeting ?? (property.forwarding_enabled ? "forwarded" : "standard");
  const assistant: Record<string, unknown> = {
    name: `Simu Desk – ${property.name}`.slice(0, 40),
    firstMessage: greeting(property, kind),
    firstMessageMode: "assistant-speaks-first",
    model: {
      provider,
      model,
      messages: [{ role: "system", content: systemPrompt(property, "realtime", caller, bridge?.callContext ?? "") }],
      tools: toolList(property),
    },
    server: { url: hookUrl(property.slug, s.hookKey ?? "") },
    serverMessages: ["tool-calls", "end-of-call-report", "status-update"],
    endCallFunctionEnabled: false,
    maxDurationSeconds: 900,
  };
  if (s.voice) {
    const [vp, ...vid] = s.voice.split("/");
    if (vid.length) assistant.voice = { provider: vp, voiceId: vid.join("/") };
  }
  return assistant;
}

/** Handles one Vapi server message. Returns the JSON to answer with. */
export async function handleVapiMessage(property: Property, body: any): Promise<Record<string, unknown>> {
  const msg = body?.message ?? body ?? {};
  const type = String(msg.type ?? "");
  const bridge = bridgeFor(property.id, msg.call);
  switch (type) {
    case "assistant-request":
      if (!bridge) log.warn(`Vapi: assistant-request for ${property.slug} with no bridged call (direct dial?)`);
      return { assistant: assistantFor(property, bridge) };

    case "tool-calls": {
      const list: any[] = msg.toolCallList ?? msg.toolWithToolCallList?.map((t: any) => t.toolCall) ?? [];
      const ctx: AgentContext = bridge?.ctx ?? { property, sessionId: `vapi-${msg.call?.id ?? "unknown"}`, callerPhone: "", channel: "realtime" };
      const results = [];
      for (const tc of list) {
        const name = String(tc?.function?.name ?? tc?.name ?? "");
        let args = tc?.function?.arguments ?? tc?.arguments ?? {};
        if (typeof args === "string") {
          try {
            args = JSON.parse(args);
          } catch {
            args = {};
          }
        }
        ctx.action = undefined;
        let result = await executeTool(name, args, ctx);
        if (bridge) {
          bridge.toolCalls++;
          if (typeof result.error === "string") bridge.toolErrors++;
        }
        const action = ctx.action as AgentContext["action"];
        if (action?.type === "transfer") {
          if (property.owner_phone) await sendSms(property.owner_phone, `Simu Desk: please call back ${ctx.callerPhone} - ${action.reason}`, property.id, "owner-alert");
          result = { ...result, transferring: false, note: "Tell the guest the owner will call them back within a few minutes." };
        }
        if (action?.type === "hangup" && bridge) setTimeout(() => bridge.hangup(), 6000);
        calls.appendLine(ctx.sessionId, "system", `${name}: ${JSON.stringify(result).slice(0, 300)}`);
        results.push({ name, toolCallId: String(tc?.id ?? ""), result: JSON.stringify(result) });
      }
      return { results };
    }

    case "end-of-call-report": {
      const sessionId = bridge?.sessionId;
      if (!sessionId) return { ok: true };
      for (const line of reportLines(msg)) calls.appendLine(sessionId, line.role, line.text);
      // Vapi reports what the call cost (USD); otherwise estimate from the length.
      const usdCost = Number(msg.cost ?? msg.call?.cost);
      const secs = Number(msg.durationSeconds ?? msg.call?.durationSeconds ?? (bridge ? (Date.now() - bridge.startedAt) / 1000 : 0));
      if (Number.isFinite(usdCost) && usdCost > 0)
        meter({ propertyId: property.id, sessionId, category: "ai_voice", item: "vapi", quantity: Math.round(secs), unit: "seconds", costKes: usdCost * prices().usdToKes, actual: true });
      else meterVoiceMinutes(property.id, sessionId, "vapi", secs);
      const summary = String(msg.summary ?? msg.analysis?.summary ?? "").trim();
      if (bridge && !bridge.reported) {
        bridge.reported = true;
        bridges.delete(sessionId);
        if (!bridge.ended) endBridge(sessionId);
        handleCallEnded(sessionId, { afterHandoff: true });
        sendOwnerCallSummary(sessionId, async (id) => summary || summarizeCall(id)).catch((e) => log.error("owner summary", e));
      }
      return { ok: true };
    }

    case "status-update":
      if (msg.status === "ended" && bridge) log.info(`Vapi: call ${msg.call?.id ?? ""} ended (${msg.endedReason ?? "?"})`);
      return { ok: true };

    default:
      return { ok: true };
  }
}

/** Turns Vapi's report into our transcript lines (guest/agent), skipping system and tool messages. */
export function reportLines(msg: any): { role: "guest" | "agent"; text: string }[] {
  const out: { role: "guest" | "agent"; text: string }[] = [];
  const messages: any[] = msg.artifact?.messages ?? msg.messages ?? [];
  for (const m of messages) {
    const text = String(m?.message ?? m?.content ?? "").trim();
    if (!text) continue;
    if (m.role === "user") out.push({ role: "guest", text });
    else if (m.role === "bot" || m.role === "assistant") out.push({ role: "agent", text });
  }
  if (out.length) return out;
  const transcript = String(msg.artifact?.transcript ?? msg.transcript ?? "");
  for (const raw of transcript.split(/\r?\n/)) {
    const m = /^\s*(AI|Assistant|Bot|User|Customer)\s*:\s*(.+)$/i.exec(raw);
    if (m) out.push({ role: /^(user|customer)$/i.test(m[1]!) ? "guest" : "agent", text: m[2]!.trim() });
  }
  return out;
}
