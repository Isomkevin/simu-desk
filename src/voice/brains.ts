// Voice brains: which realtime AI answers a lodge's calls, in what order, with whose keys.
//
//  • Each lodge can connect its own brains in the dashboard (Connections → Voice brain). Keys are encrypted at rest.
//  • A lodge with no brains of its own uses the server's defaults from the environment (VOICE_BRAINS, default "gemini").
//  • Calls try brains in order; if one can't start (bad key, outage), the next one takes the call.
//
// Two kinds of brain:
//  • "brain"   — Simu Desk keeps the call and streams audio to the provider (Gemini, OpenAI, ElevenLabs, self-hosted).
//  • "handoff" — the provider takes the whole call over SIP and calls Simu Desk's booking tools over HTTPS (Vapi).
import { config } from "../config";
import { db, nowIso } from "../db";
import { decryptSecret, encryptSecret, maskSecret } from "../lib/secrets";
import { log } from "../lib/util";
import { ElevenLabsEngine, elevenApiBase } from "./engines/elevenlabs";
import { GeminiLiveEngine } from "./engines/gemini";
import { OpenAIRealtimeEngine } from "./engines/openai";
import type { EngineSetup, VoiceEngine } from "./engines/types";
import { toJsonSchema } from "./engines/types";
import { toolDeclarations } from "../ai/tools";
import { hasGeminiKey, pickKeys, serverGeminiKeys, type KeyProvider, type KeyRef } from "../ai/keys";
import { setAiKeysCheck } from "../governance";

export type BrainKind = "gemini" | "openai" | "elevenlabs" | "local" | "vapi";
export const BRAIN_KINDS: BrainKind[] = ["gemini", "openai", "elevenlabs", "local", "vapi"];

export interface FieldSpec {
  key: string;
  label: string;
  help?: string;
  placeholder?: string;
  secret?: boolean;
  required?: boolean;
}

export interface KindSpec {
  kind: BrainKind;
  name: string;
  way: "brain" | "handoff";
  blurb: string;
  keyHelp: string;
  fields: FieldSpec[];
}

export const KIND_SPECS: Record<BrainKind, KindSpec> = {
  gemini: {
    kind: "gemini",
    name: "Google Gemini Live",
    way: "brain",
    blurb: "Google's native-audio model. The default brain.",
    keyHelp: "Create a key at aistudio.google.com/apikey.",
    fields: [
      { key: "apiKey", label: "Gemini API key", secret: true, required: true, placeholder: "AIza…" },
      { key: "model", label: "Model", placeholder: config.ai.liveModel, help: "Leave empty for the default." },
      { key: "voice", label: "Voice", placeholder: config.ai.liveVoice, help: "A Gemini prebuilt voice, e.g. Kore, Puck, Aoede." },
    ],
  },
  openai: {
    kind: "openai",
    name: "OpenAI Realtime",
    way: "brain",
    blurb: "OpenAI's speech-to-speech model with strong tool calling.",
    keyHelp: "Create a key at platform.openai.com/api-keys.",
    fields: [
      { key: "apiKey", label: "OpenAI API key", secret: true, required: true, placeholder: "sk-…" },
      { key: "model", label: "Model", placeholder: "gpt-realtime", help: "Leave empty for gpt-realtime." },
      { key: "voice", label: "Voice", placeholder: "marin", help: "e.g. marin, cedar, alloy." },
    ],
  },
  elevenlabs: {
    kind: "elevenlabs",
    name: "ElevenLabs Agents",
    way: "brain",
    blurb: "ElevenLabs voices and turn-taking. Simu Desk creates the agent in your ElevenLabs account for you.",
    keyHelp: "Create a key at elevenlabs.io/app/settings/api-keys with Agents (Conversational AI) access.",
    fields: [
      { key: "apiKey", label: "ElevenLabs API key", secret: true, required: true, placeholder: "sk_…" },
      { key: "voiceId", label: "Voice ID", placeholder: "Leave empty for the agent's default", help: "From the ElevenLabs voice library." },
      { key: "language", label: "Language", placeholder: "en", help: "Main language code for listening, e.g. en or sw." },
      { key: "agentId", label: "Existing agent ID", placeholder: "Leave empty: Simu Desk creates one", help: "Only to reuse an agent you made yourself (enable its prompt and first-message overrides)." },
    ],
  },
  local: {
    kind: "local",
    name: "Self-hosted",
    way: "brain",
    blurb: "Your own speech-to-text, language model and voice, e.g. the Simu Desk voice sidecar on a GPU server.",
    keyHelp: "Any server that speaks the OpenAI Realtime protocol. See docs/13-voice-brains.md.",
    fields: [
      { key: "url", label: "WebSocket address", required: true, placeholder: "ws://voice-local:8765/v1/realtime" },
      { key: "apiKey", label: "Access token", secret: true, placeholder: "Optional" },
      { key: "voice", label: "Voice", placeholder: "Server default" },
    ],
  },
  vapi: {
    kind: "vapi",
    name: "Vapi",
    way: "handoff",
    blurb: "Vapi takes the whole call over SIP and books through Simu Desk. Needs the built-in SIP phone.",
    keyHelp: "Use your private API key from dashboard.vapi.ai → Organization → API Keys.",
    fields: [
      { key: "apiKey", label: "Vapi private API key", secret: true, required: true },
      { key: "region", label: "Region", placeholder: "us", help: "us or eu (must match your Vapi organization)." },
      { key: "model", label: "Language model", placeholder: "openai/gpt-4o", help: "provider/model, e.g. openai/gpt-4o or google/gemini-2.5-flash." },
      { key: "voice", label: "Voice", placeholder: "Vapi default", help: "provider/voiceId, e.g. 11labs/21m00Tcm4TlvDq8ikWAM." },
    ],
  },
};

// ── Storage ────────────────────────────────────────────────────────────────────
export interface VoiceConnectionRow {
  id: number;
  property_id: number;
  kind: BrainKind;
  label: string;
  settings: string;
  secret: string;
  priority: number;
  enabled: number;
  status: string;
  status_detail: string;
  checked_at: string | null;
  created_at: string;
}

export const voiceConnections = {
  forProperty: (propertyId: number) =>
    db.query<VoiceConnectionRow, [number]>("SELECT * FROM voice_connections WHERE property_id = ? ORDER BY priority, id").all(propertyId),
  byId: (id: number) => db.query<VoiceConnectionRow, [number]>("SELECT * FROM voice_connections WHERE id = ?").get(id) ?? null,
  settings(row: VoiceConnectionRow): Record<string, string> {
    try {
      return JSON.parse(row.settings) as Record<string, string>;
    } catch {
      return {};
    }
  },
  async add(propertyId: number, kind: BrainKind, settings: Record<string, string>, apiKey: string, label = ""): Promise<VoiceConnectionRow> {
    const next = (db.query<{ p: number | null }, [number]>("SELECT MAX(priority) AS p FROM voice_connections WHERE property_id = ?").get(propertyId)?.p ?? -1) + 1;
    const r = db
      .query<{ id: number }, [number, string, string, string, string, number]>(
        "INSERT INTO voice_connections (property_id, kind, label, settings, secret, priority) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
      )
      .get(propertyId, kind, label || KIND_SPECS[kind].name, JSON.stringify(settings), await encryptSecret(apiKey), next)!;
    return voiceConnections.byId(r.id)!;
  },
  updateSettings: (id: number, settings: Record<string, string>) =>
    db.query("UPDATE voice_connections SET settings = ? WHERE id = ?").run(JSON.stringify(settings), id),
  async setSecret(id: number, apiKey: string) {
    db.query("UPDATE voice_connections SET secret = ? WHERE id = ?").run(await encryptSecret(apiKey), id);
  },
  setStatus: (id: number, status: "ok" | "error" | "untested", detail = "") =>
    db.query("UPDATE voice_connections SET status = ?, status_detail = ?, checked_at = ? WHERE id = ?").run(status, detail.slice(0, 500), nowIso(), id),
  setEnabled: (id: number, on: boolean) => db.query("UPDATE voice_connections SET enabled = ? WHERE id = ?").run(on ? 1 : 0, id),
  remove: (id: number) => db.query("DELETE FROM voice_connections WHERE id = ?").run(id),
  /** Move one place up (towards primary) or down. */
  move(id: number, dir: -1 | 1) {
    const row = voiceConnections.byId(id);
    if (!row) return;
    const list = voiceConnections.forProperty(row.property_id);
    const i = list.findIndex((r) => r.id === id);
    const j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    list.forEach((r, k) => db.query("UPDATE voice_connections SET priority = ? WHERE id = ?").run(k, r.id));
  },
};

// ── Resolution ─────────────────────────────────────────────────────────────────
export interface Brain {
  /** "conn:12" or "env:gemini" */
  id: string;
  connectionId?: number;
  kind: BrainKind;
  label: string;
  settings: Record<string, string>;
  apiKey: string;
  source: "lodge" | "server";
  /** Which key this brain uses, for tracking used-up keys ("conn:12", "env:gemini:0", "srv:3", "env:openai"). */
  keyRef?: string;
}

/** The brain as a key for the key-health tracker and the switching policy. */
export function brainKey(b: Brain): KeyRef & { brain: Brain } {
  return { ref: b.keyRef ?? b.id, provider: b.kind, label: b.label, propertyId: b.source === "lodge" ? (voiceConnections.byId(b.connectionId ?? 0)?.property_id ?? null) : null, brain: b };
}

/** Brains configured by environment variables (the server's defaults). */
export function serverBrains(): Brain[] {
  const order = (process.env.VOICE_BRAINS ?? "gemini")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is BrainKind => (BRAIN_KINDS as string[]).includes(s));
  const out: Brain[] = [];
  for (const kind of order) {
    // Every server Gemini key is its own brain, so a used-up key hands over to the next one.
    if (kind === "gemini") {
      serverGeminiKeys().forEach((k, i) =>
        out.push({
          id: i === 0 ? "env:gemini" : `env:gemini:${k.ref}`,
          kind: "gemini",
          label: serverGeminiKeys().length > 1 ? `${KIND_SPECS.gemini.name} (${k.label})` : KIND_SPECS.gemini.name,
          settings: { model: config.ai.liveModel, voice: config.ai.liveVoice },
          apiKey: k.key,
          source: "server",
          keyRef: k.ref,
        }),
      );
      continue;
    }
    const b = envBrain(kind);
    if (b) out.push(b);
  }
  return out;
}

function envBrain(kind: BrainKind): Brain | null {
  const e = (k: string) => (process.env[k] ?? "").trim();
  const mk = (settings: Record<string, string>, apiKey: string): Brain => ({ id: `env:${kind}`, kind, label: KIND_SPECS[kind].name, settings, apiKey, source: "server" });
  switch (kind) {
    case "gemini":
      return hasGeminiKey() ? mk({ model: config.ai.liveModel, voice: config.ai.liveVoice }, serverGeminiKeys()[0]!.key) : null;
    case "openai":
      return e("OPENAI_API_KEY") ? mk({ model: e("OPENAI_REALTIME_MODEL"), voice: e("OPENAI_REALTIME_VOICE") }, e("OPENAI_API_KEY")) : null;
    case "elevenlabs":
      return e("ELEVENLABS_API_KEY") && e("ELEVENLABS_AGENT_ID")
        ? mk({ agentId: e("ELEVENLABS_AGENT_ID"), voiceId: e("ELEVENLABS_VOICE_ID"), language: e("ELEVENLABS_LANGUAGE") }, e("ELEVENLABS_API_KEY"))
        : null;
    case "local":
      return e("LOCAL_VOICE_URL") ? mk({ url: e("LOCAL_VOICE_URL"), voice: e("LOCAL_VOICE_VOICE") }, e("LOCAL_VOICE_TOKEN")) : null;
    case "vapi":
      return null; // needs per-lodge setup in the dashboard
  }
}

/** Brains for this lodge, in the order calls should try them. */
export async function resolveBrains(propertyId: number): Promise<Brain[]> {
  const rows = voiceConnections.forProperty(propertyId).filter((r) => r.enabled);
  if (!rows.length) return serverBrains();
  const out: Brain[] = [];
  for (const r of rows)
    out.push({ id: `conn:${r.id}`, connectionId: r.id, kind: r.kind, label: r.label || KIND_SPECS[r.kind].name, settings: voiceConnections.settings(r), apiKey: await decryptSecret(r.secret), source: "lodge", keyRef: `conn:${r.id}` });
  return out;
}

/**
 * The brains calls may use right now, best first: used-up keys are skipped, and moving off the lodge's (or
 * server's) main key follows the switching policy (automatic with a notice, or only once approved).
 */
export async function routedBrains(propertyId: number): Promise<Brain[]> {
  const all = await resolveBrains(propertyId);
  const lodge = all.some((b) => b.source === "lodge");
  return pickKeys(lodge ? "lodge" : "server", lodge ? propertyId : null, all.map(brainKey)).map((k) => k.brain);
}

// Before a call is taken: is any key left? A voice brain, or the server's Gemini keys for the turn-by-turn flow.
// Only a lodge with something configured can run out; one with nothing set up keeps today's behaviour.
setAiKeysCheck((propertyId) => {
  const configured = voiceConnections.forProperty(propertyId).some((r) => r.enabled) || serverBrains().length > 0 || hasGeminiKey();
  if (!configured) return true;
  return hasUsableBrain(propertyId) || pickKeys("server", null, serverGeminiKeys(), { record: false }).length > 0;
});

/** Synchronous check used before taking a call: is there a brain whose key isn't used up (or waiting for approval)? */
export function hasUsableBrain(propertyId: number): boolean {
  const rows = voiceConnections.forProperty(propertyId).filter((r) => r.enabled);
  if (rows.length) {
    const keys = rows.map((r) => ({ ref: `conn:${r.id}`, provider: r.kind as KeyProvider, label: r.label || KIND_SPECS[r.kind].name, propertyId }));
    return pickKeys("lodge", propertyId, keys).length > 0;
  }
  const server = serverBrains();
  if (!server.length) return false;
  return pickKeys("server", null, server.map(brainKey)).length > 0;
}

/** Cheap synchronous check: can this lodge take realtime calls at all? */
export function hasBrain(propertyId?: number): boolean {
  if (propertyId !== undefined) {
    const rows = voiceConnections.forProperty(propertyId).filter((r) => r.enabled);
    if (rows.length) return true;
  }
  return serverBrains().length > 0;
}

/** True when any lodge on this server has a brain (for the SIP phone, which serves every lodge). */
export function anyBrain(): boolean {
  if (serverBrains().length) return true;
  return !!db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM voice_connections WHERE enabled = 1").get()?.n;
}

/** A streaming engine for this brain, or null for hand-off brains (Vapi). */
export function createEngine(b: Brain): VoiceEngine | null {
  switch (b.kind) {
    case "gemini":
      return new GeminiLiveEngine({ apiKey: b.apiKey, model: b.settings.model, voice: b.settings.voice });
    case "openai":
      return new OpenAIRealtimeEngine({ apiKey: b.apiKey, model: b.settings.model, voice: b.settings.voice, kind: "openai" });
    case "local":
      return new OpenAIRealtimeEngine({ apiKey: b.apiKey, url: b.settings.url, voice: b.settings.voice, model: b.settings.model, kind: "local", vad: "server_vad" });
    case "elevenlabs":
      return new ElevenLabsEngine({ apiKey: b.apiKey, agentId: b.settings.agentId ?? "", voiceId: b.settings.voiceId, language: b.settings.language });
    case "vapi":
      return null;
  }
}

/** Public, key-free description for the dashboard. */
export async function describeConnection(row: VoiceConnectionRow) {
  const s = voiceConnections.settings(row);
  return { ...row, settingsObj: s, keyHint: maskSecret(await decryptSecret(row.secret)) };
}

// ── Health check: open a real session and wait for the provider to accept it ──────
export async function testBrain(b: Brain, timeoutMs = 10_000): Promise<{ ok: boolean; detail: string; ms: number }> {
  const t0 = Date.now();
  if (b.kind === "vapi") {
    const { vapiCheck } = await import("./handoff/vapi");
    const r = await vapiCheck(b).catch((e) => ({ ok: false, detail: String((e as Error).message ?? e) }));
    return { ...r, ms: Date.now() - t0 };
  }
  const engine = createEngine(b);
  if (!engine) return { ok: false, detail: "Not a streaming brain", ms: 0 };
  const setup: EngineSetup = {
    prompt: "You are a connection test for a hotel phone receptionist. Say only: OK.",
    firstMessage: "OK",
    greetingInstruction: "[Connection test. Say: OK]",
    tools: toolDeclarations("realtime").slice(0, 1),
  };
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean, detail: string) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      engine.close();
      resolve({ ok, detail, ms: Date.now() - t0 });
    };
    const timer = setTimeout(() => finish(false, `No answer from ${engine.label} within ${Math.round(timeoutMs / 1000)} s`), timeoutMs);
    engine.start(setup, {
      onReady: () => finish(true, `${engine.label} answered in ${Date.now() - t0} ms`),
      onAudio() {},
      onInterrupted() {},
      onTranscript() {},
      onTurnEnd() {},
      onToolCalls() {},
      onClosed: (reason) => finish(false, reason),
    });
  });
}

// ── ElevenLabs: create the agent (booking tools as client tools, overrides on) in the owner's account ──
export async function provisionElevenLabs(apiKey: string, lodgeName: string, opts: { language?: string; voiceId?: string } = {}): Promise<{ agentId: string; toolIds: string[] }> {
  const base = elevenApiBase();
  const headers = { "xi-api-key": apiKey, "Content-Type": "application/json" };
  const toolIds: string[] = [];
  for (const t of toolDeclarations("realtime")) {
    const res = await fetch(`${base}/v1/convai/tools`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        tool_config: {
          type: "client",
          name: t.name,
          description: t.description,
          parameters: toJsonSchema(t.parameters as any),
          expects_response: true,
          response_timeout_secs: 20,
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`ElevenLabs refused tool ${t.name}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    toolIds.push(((await res.json()) as { id: string }).id);
  }
  const agent: Record<string, unknown> = {
    first_message: `Habari! Karibu ${lodgeName}. Hello and welcome. How can I help you today?`,
    language: opts.language || "en",
    prompt: { prompt: `You are the phone receptionist for ${lodgeName}. (Simu Desk replaces this prompt on every call.)`, tool_ids: toolIds },
  };
  const body = {
    name: `Simu Desk – ${lodgeName}`.slice(0, 60),
    conversation_config: { agent, ...(opts.voiceId ? { tts: { voice_id: opts.voiceId } } : {}) },
    platform_settings: {
      overrides: { conversation_config_override: { agent: { prompt: { prompt: true }, first_message: true, language: true }, tts: { voice_id: true } } },
    },
  };
  const res = await fetch(`${base}/v1/convai/agents/create`, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`ElevenLabs refused the agent: ${res.status} ${(await res.text()).slice(0, 200)}`);
  const agentId = ((await res.json()) as { agent_id: string }).agent_id;
  log.info(`ElevenLabs: created agent ${agentId} for ${lodgeName}`);
  return { agentId, toolIds };
}
