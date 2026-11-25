// Minimal Gemini REST client (no SDK, so the Docker image stays small).
import { config } from "../config";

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
  promptFeedback?: unknown;
  error?: { message: string };
}

const BASE = "https://generativelanguage.googleapis.com/v1beta";

export class GeminiError extends Error {}

export async function generateContent(model: string, body: GenerateRequest, opts: { timeoutMs?: number; retries?: number } = {}) {
  if (!config.ai.geminiApiKey) throw new GeminiError("GEMINI_API_KEY is not set.");
  const retries = opts.retries ?? 1;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(`${BASE}/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": config.ai.geminiApiKey },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 20_000),
      });
      const json = (await res.json()) as GenerateResponse;
      if (!res.ok) {
        const msg = json.error?.message ?? `HTTP ${res.status}`;
        // Retry only on overload / transient errors.
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          lastErr = new GeminiError(msg);
          await Bun.sleep(400 * (attempt + 1));
          continue;
        }
        throw new GeminiError(msg);
      }
      return json;
    } catch (err) {
      lastErr = err;
      if (err instanceof GeminiError) throw err;
      if (attempt < retries) await Bun.sleep(300);
    }
  }
  throw lastErr instanceof Error ? lastErr : new GeminiError(String(lastErr));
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
export async function quickText(prompt: string, parts: GeminiPart[] = [], model = config.ai.utilityModel): Promise<string> {
  const res = await generateContent(model, {
    contents: [{ role: "user", parts: [...parts, { text: prompt }] }],
    generationConfig: { temperature: 0.2 },
  });
  return textOf(firstContent(res));
}
