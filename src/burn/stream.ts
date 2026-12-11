// Streaming Gemini text, for OpenUI screens: the browser draws the screen while the model is still writing it.
// Uses the same server keys and switching rules as the rest of Simu Desk (src/ai/gemini.ts).
import { config } from "../config";
import { meterTextTokens } from "../governance";
import { pickKeys, rateLimitedKeys, reportKeyFailure, reportKeyOk, serverGeminiKeys } from "../ai/keys";
import { GeminiError, isModelRateLimited } from "../ai/gemini";

export const burnModel = () => process.env.BURN_MODEL || config.ai.agentModel;

export interface StreamOpts {
  system: string;
  user: string;
  signal: AbortSignal;
  onText: (delta: string) => void;
}

/** Streams the reply; resolves with the full text. Throws on abort or when every key fails. */
export async function streamText(o: StreamOpts): Promise<string> {
  const all = serverGeminiKeys();
  if (!all.length) throw new GeminiError("GEMINI_API_KEY is not set: OpenUI screens need a Gemini key.");
  const tried = new Set<string>();
  let lastErr: unknown;
  const models = [...new Set([burnModel(), ...(process.env.BURN_MODEL_FALLBACKS?.split(",").map((m) => m.trim()).filter(Boolean) ?? config.ai.fallbacks.agent)])];
  let modelIdx = 0;
  for (;;) {
    const key = [...pickKeys("server", null, all), ...rateLimitedKeys(all)].find((k) => !tried.has(k.ref));
    if (!key) throw lastErr ?? new GeminiError("Every Gemini key is used up.", 429);
    tried.add(key.ref);
    let started = false;
    try {
      const model = models[Math.min(modelIdx, models.length - 1)]!;
      const gen: Record<string, unknown> = { temperature: 0.4, maxOutputTokens: 4096 };
      if (model.startsWith("gemini-2.5")) gen.thinkingConfig = { thinkingBudget: 0 };
      const res = await fetch(`${config.ai.apiBase}/models/${model}:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key.key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: o.system }] },
          contents: [{ role: "user", parts: [{ text: o.user }] }],
          generationConfig: gen,
        }),
        signal: o.signal,
      });
      if (!res.ok || !res.body) {
        const body = await res.text().catch(() => "");
        let msg = `HTTP ${res.status}`;
        try {
          msg = JSON.parse(body)?.error?.message ?? msg;
        } catch {}
        throw new GeminiError(msg, res.status);
      }
      let full = "";
      let usage: any = null;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          let j: any;
          try {
            j = JSON.parse(line.slice(5));
          } catch {
            continue;
          }
          if (j.usageMetadata) usage = j.usageMetadata;
          const parts: any[] = j.candidates?.[0]?.content?.parts ?? [];
          const delta = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("");
          if (delta) {
            started = true;
            full += delta;
            o.onText(delta);
          }
        }
      }
      reportKeyOk(key, 1, key.dailyLimit);
      if (usage) meterTextTokens(model, usage.promptTokenCount ?? 0, (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0));
      return full;
    } catch (err) {
      if (o.signal.aborted) throw err;
      lastErr = err;
      // Once text has reached the screen, switching keys would draw it twice: give up on this screen instead.
      if (started || !(err instanceof GeminiError)) throw err;
      // One model's per-minute limit: same key, next model (each has its own allowance)
      if (isModelRateLimited(err) && modelIdx < models.length - 1) {
        modelIdx++;
        tried.delete(key.ref);
        continue;
      }
      const kind = reportKeyFailure(key, err.message, err.status);
      if (kind === "other") throw err;
    }
  }
}
