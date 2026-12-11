// Minimal Gemini REST client (no SDK, so the Docker image stays small).
import { meterTextTokens } from "../governance";
import { config } from "../config";
import { classifyFailure, pickKeys, rateLimitedKeys, reportKeyFailure, reportKeyOk, serverGeminiKeys, type ServerKey } from "./keys";

export interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  thoughtSignature?: string;
  thought?: boolean;
}

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface FunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface GenerateRequest {
  contents: GeminiContent[];
  systemInstruction?: { parts: { text: string }[] };
  tools?: { functionDeclarations: FunctionDeclaration[] }[];
  generationConfig?: Record<string, unknown>;
}

export interface GenerateResponse {
  candidates?: { content?: GeminiContent; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  promptFeedback?: unknown;
  error?: { message: string };
}

export class GeminiError extends Error {
  constructor(message: string, public status = 0) {
    super(message);
  }
}

/** A per-minute limit on one model (free tier): another model has its own allowance, and the key is fine. */
export const isModelRateLimited = (err: unknown) =>
  err instanceof GeminiError && err.status === 429 && classifyFailure("gemini", err.message, 429).kind === "busy";

/** True when the error means "this model doesn't exist / was retired", so another model should be tried. */
export const isModelUnavailable = (err: unknown) =>
  err instanceof GeminiError &&
  (err.status === 404 || /not found|not supported|is not available|deprecated|shut ?down|retired|unknown model/i.test(err.message));

export async function generateContent(model: string, body: GenerateRequest, opts: { timeoutMs?: number; retries?: number } = {}) {
  const all = serverGeminiKeys();
  if (!all.length) throw new GeminiError("GEMINI_API_KEY is not set.");
  const tried = new Set<string>();
  let lastErr: unknown;
  // Use the keys in order; when one is used up or refused, move to the next one the switching policy allows.
  for (;;) {
    const key = [...pickKeys("server", null, all), ...rateLimitedKeys(all)].find((k) => !tried.has(k.ref));
    if (!key) {
      if (lastErr) throw lastErr;
      throw new GeminiError("Every Gemini key is used up or waiting for approval to switch.", 429);
    }
    tried.add(key.ref);
    try {
      return await generateWithKey(key, model, body, opts);
    } catch (err) {
      lastErr = err;
      if (!(err instanceof GeminiError)) throw err;
      // One model's per-minute limit: another key (another project) has its own allowance; when none is left,
      // the caller tries another model. The key itself is fine, so its health isn't touched.
      if (isModelRateLimited(err)) {
        reportKeyFailure(key, err.message, err.status);
        continue;
      }
      const kind = reportKeyFailure(key, err.message, err.status);
      if (kind === "other") throw err;
    }
  }
}

async function generateWithKey(key: ServerKey, model: string, body: GenerateRequest, opts: { timeoutMs?: number; retries?: number }) {
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${config.ai.apiBase}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key.key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
      const json = (await res.json()) as GenerateResponse;
      if (!res.ok) {
        const msg = json.error?.message ?? `HTTP ${res.status}`;
        // A daily quota or a refused key won't come back in a second: hand it to the caller to switch keys.
        const kind = classifyFailure("gemini", msg, res.status).kind;
        // Retry only on overload / transient errors.
        if ((res.status === 429 || res.status >= 500) && attempt < retries && kind !== "exhausted" && kind !== "invalid") {
          lastErr = new GeminiError(msg, res.status);
          await Bun.sleep(400 * (attempt + 1));
          continue;
        }
        throw new GeminiError(msg, res.status);
      }
      reportKeyOk(key, 1, key.dailyLimit);
      // Text requests are metered by tokens; speech (TTS) by characters, in tts.ts.
      const u = json.usageMetadata;
      if (u && !(body as any).generationConfig?.responseModalities?.includes("AUDIO"))
        meterTextTokens(model, u.promptTokenCount ?? 0, (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0));
      return json;
    } catch (err) {
      lastErr = err;
      if (err instanceof GeminiError) throw err;
      if (attempt < retries) await Bun.sleep(300);
    }
  }
  throw lastErr instanceof Error ? lastErr : new GeminiError(String(lastErr));
}

export type ModelKind = "agent" | "utility" | "tts";
const primary = (kind: ModelKind) =>
  kind === "agent" ? config.ai.agentModel : kind === "utility" ? config.ai.utilityModel : config.ai.ttsModel;
/** The model that last worked for each kind, so a retired default is skipped after the first failure. */
const working: Partial<Record<ModelKind, string>> = {};

export function modelChain(kind: ModelKind): string[] {
  const chain = [working[kind], primary(kind), ...config.ai.fallbacks[kind]].filter((m): m is string => !!m);
  return [...new Set(chain)];
}

/** generateContent with automatic fallback to the next configured model if one is unavailable. */
export async function generateWithFallback(kind: ModelKind, body: GenerateRequest, opts: { timeoutMs?: number; retries?: number } = {}) {
  let lastErr: unknown;
  for (const model of modelChain(kind)) {
    try {
      const res = await generateContent(model, adaptForModel(model, body), opts);
      if (working[kind] !== model) {
        if (working[kind] || model !== primary(kind)) console.warn(`[gemini] using ${model} for ${kind}`);
        working[kind] = model;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (isModelRateLimited(err)) {
        console.warn(`[gemini] ${model} is rate limited for ${kind}; trying the next model`);
        continue;
      }
      if (!isModelUnavailable(err)) throw err;
      console.warn(`[gemini] ${model} unavailable for ${kind}: ${(err as Error).message}`);
      if (working[kind] === model) delete working[kind];
    }
  }
  throw lastErr;
}

/** thinkingBudget is a Gemini 2.5 setting; drop it for other model families. */
function adaptForModel(model: string, body: GenerateRequest): GenerateRequest {
  const gc = body.generationConfig as Record<string, unknown> | undefined;
  if (!gc?.thinkingConfig || model.startsWith("gemini-2.5")) return body;
  const { thinkingConfig: _drop, ...rest } = gc;
  return { ...body, generationConfig: rest };
}

export function firstContent(res: GenerateResponse): GeminiContent {
  return res.candidates?.[0]?.content ?? { role: "model", parts: [] };
}

export function textOf(content: GeminiContent): string {
  return content.parts
    .filter((p) => p.text && !p.thought)
    .map((p) => p.text)
    .join("")
    .trim();
}

/** One-shot text helper for summaries and transcripts. */
export async function quickText(prompt: string, parts: GeminiPart[] = []): Promise<string> {
  const res = await generateWithFallback("utility", {
    contents: [{ role: "user", parts: [...parts, { text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  });
  return textOf(firstContent(res));
}
