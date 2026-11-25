// The receptionist "brain": one conversation per call session, Gemini function calling over the booking tools.
// Turn-based voice sends the caller's recorded audio straight in (the model listens and answers in one step);
// the web console sends text. Realtime calls use the same tools through ./live.ts.
import { config } from "../config";
import type { Property } from "../db";
import { calls } from "../repo";
import { log } from "../lib/util";
import { firstContent, generateWithFallback, quickText, textOf, type GeminiContent, type GenerateRequest, type GenerateResponse } from "./gemini";
import { greeting, systemPrompt, type GreetingKind } from "./prompt";
import { executeTool, toolDeclarations, type AgentContext, type Channel } from "./tools";

type ModelCaller = (model: string, body: GenerateRequest) => Promise<GenerateResponse>;
const defaultCaller: ModelCaller = (_model, body) => generateWithFallback("agent", body, { timeoutMs: 25_000 });
let callModel: ModelCaller = defaultCaller;

/** Tests swap in a scripted model. */
export function setModelCaller(fn: ModelCaller | null) {
  callModel = fn ?? defaultCaller;
}

interface Session {
  ctx: AgentContext;
  history: GeminiContent[];
  lastActive: number;
}

const sessions = new Map<string, Session>();
const MAX_TOOL_ROUNDS = 6;

export function getSession(sessionId: string, property: Property, callerPhone: string, channel: Channel, callContext?: string): Session {
  let s = sessions.get(sessionId);
  if (!s) {
    s = { ctx: { property, sessionId, callerPhone, channel, callContext }, history: [], lastActive: Date.now() };
    sessions.set(sessionId, s);
  }
  s.lastActive = Date.now();
  return s;
}

export function dropSession(sessionId: string) {
  sessions.delete(sessionId);
}

// Forget idle sessions after an hour.
setInterval(() => {
  const cutoff = Date.now() - 60 * 60_000;
  for (const [id, s] of sessions) if (s.lastActive < cutoff) sessions.delete(id);
}, 10 * 60_000).unref?.();

/** Seeds the conversation with the greeting the caller already heard, so the model has context. */
export function openingLine(session: Session, kind?: GreetingKind): string {
  const line = greeting(session.ctx.property, kind);
  if (!session.history.length) session.history.push({ role: "model", parts: [{ text: line }] });
  return line;
}

export interface TurnInput {
  text?: string;
  audio?: { mimeType: string; data: string };
  /** A note from the system, e.g. "The guest pressed 2 to change the booking." */
  systemNote?: string;
}

export interface TurnResult {
  reply: string;
  action?: AgentContext["action"];
}

export async function runTurn(session: Session, input: TurnInput): Promise<TurnResult> {
  const { ctx } = session;
  ctx.action = undefined;
  const parts: GeminiContent["parts"] = [];
  if (input.systemNote) parts.push({ text: `[System note: ${input.systemNote}]` });
  if (input.audio) {
    parts.push({ inlineData: input.audio });
    parts.push({ text: "[The guest's spoken turn is the audio above. Respond to what they said.]" });
  }
  if (input.text) parts.push({ text: input.text });
  const userIndex = session.history.push({ role: "user", parts }) - 1;

  // Transcribe the audio in parallel (for the owner's transcript) and swap it into history so later turns stay light.
  const transcription = input.audio ? transcribe(input.audio).catch(() => "") : Promise.resolve(input.text ?? "");

  const request = (): GenerateRequest => ({
    systemInstruction: { parts: [{ text: systemPrompt(ctx.property, ctx.channel, ctx.callerPhone, ctx.callContext) }] },
    contents: session.history,
    tools: [{ functionDeclarations: toolDeclarations(ctx.channel) }],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 600,
      // Phone turns need speed: switch thinking off on 2.5 models (3.x models manage thinking themselves).
      // (dropped automatically for non-2.5 fallback models).
      thinkingConfig: { thinkingBudget: 0 },
    },
  });

  let reply = "";
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const content = firstContent(await callModel(config.ai.agentModel, request()));
      if (!content.parts?.length) break;
      session.history.push({ role: "model", parts: content.parts });
      const fnCalls = content.parts.filter((p) => p.functionCall).map((p) => p.functionCall!);
      const text = textOf(content);
      if (text) reply = reply ? `${reply} ${text}` : text;
      if (!fnCalls.length) break;
      const responses = [];
      for (const fc of fnCalls) {
        const result = await executeTool(fc.name, (fc.args ?? {}) as Record<string, any>, ctx);
        log.info(`tool ${fc.name}`, { args: fc.args, result });
        calls.appendLine(ctx.sessionId, "system", `${fc.name}: ${JSON.stringify(result).slice(0, 300)}`);
        responses.push({ functionResponse: { name: fc.name, response: result, ...(fc.id ? { id: fc.id } : {}) } });
      }
      session.history.push({ role: "user", parts: responses });
    }
  } catch (err) {
    log.error("agent turn failed", err);
    reply =
      reply ||
      "Samahani, I'm having trouble on my side. Please hold on, or I can ask the owner to call you back.";
  }

  const heard = await transcription;
  if (input.audio) {
    session.history[userIndex] = {
      role: "user",
      parts: [
        ...(input.systemNote ? [{ text: `[System note: ${input.systemNote}]` }] : []),
        { text: heard ? `[Guest said]: ${heard}` : "[Guest audio was unclear]" },
      ],
    };
  }
  if (heard) calls.appendLine(ctx.sessionId, "guest", heard);
  else if (input.audio) calls.appendLine(ctx.sessionId, "guest", "(spoke — transcript unavailable)");
  const action = ctx.action as AgentContext["action"]; // set by tools during the turn
  if (!reply && action?.type === "hangup") reply = "Asante sana. Thank you for calling, goodbye!";
  if (!reply) reply = "Sorry, could you say that again?";
  calls.appendLine(ctx.sessionId, "agent", reply);
  return { reply, action };
}

async function transcribe(audio: { mimeType: string; data: string }): Promise<string> {
  if (!config.ai.geminiApiKey) return "";
  const text = await quickText(
    "Transcribe this phone audio exactly as spoken (Swahili, English or mixed). Output only the transcript. If there is no speech, output nothing.",
    [{ inlineData: audio }],
  );
  return text.replace(/^"|"$/g, "").trim();
}

/** Short owner-facing summary of a finished call. */
export async function summarizeCall(sessionId: string): Promise<string> {
  const call = calls.bySession(sessionId);
  if (!call) return "";
  const lines = calls.transcript(call).filter((l) => l.role !== "system");
  if (!lines.length) return "Caller hung up before speaking.";
  const convo = lines.map((l) => `${l.role === "guest" ? "Guest" : "Desk"}: ${l.text}`).join("\n");
  try {
    if (!config.ai.geminiApiKey) throw new Error("no key");
    return await quickText(
      `Summarise this lodge phone call for the owner in English, max 240 characters, as one SMS-ready line. Include what the guest wanted, outcome (booked / changed / cancelled / question answered / needs callback) and any follow-up the owner must do.\n\n${convo}`,
    );
  } catch {
    const last = lines.filter((l) => l.role === "guest").map((l) => l.text).join(" ");
    return `Call from ${call.caller}: ${last.slice(0, 180) || "no speech captured"}`;
  }
}
