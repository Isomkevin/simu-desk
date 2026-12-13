// The receptionist "brain": one conversation per call session, Gemini function calling over the booking tools.
// Turn-based voice sends the caller's recorded audio straight in (the model listens and answers in one step);
// the web console sends text. Realtime calls use the same tools through ./live.ts.
import { withLiveRules } from "../rules";
import { hasGeminiKey } from "./keys";
import { config } from "../config";
import type { Property } from "../db";
import { calls } from "../repo";
import { log } from "../lib/util";
import { firstContent, generateWithFallback, quickText, textOf, type GeminiContent, type GenerateRequest, type GenerateResponse } from "./gemini";
import { greeting, systemPrompt, type GreetingKind } from "./prompt";
import { executeTool, toolDeclarations, type AgentContext, type Channel } from "./tools";
import { CallLanguage, type Observation } from "../lang/state";
import { langSettings } from "../lang/settings";
import { languageName } from "../lang/languages";
import { phrase } from "../lang/phrases";
import { routeFor } from "../lang/routing";
import { transcribeAudio, type SttResult } from "./stt";
import { translateOrKeep } from "./translate";
import { anyLanguageName } from "../lang/anylang";
import { properties, roomTypes } from "../repo";
import { ownerLang } from "../i18n/owner";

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
  /** What language the guest speaks and the receptionist answers in. */
  lang: CallLanguage;
}

const sessions = new Map<string, Session>();
const MAX_TOOL_ROUNDS = 6;

export function getSession(sessionId: string, property: Property, callerPhone: string, channel: Channel, callContext?: string): Session {
  let s = sessions.get(sessionId);
  if (!s) {
    const lang = new CallLanguage(langSettings(property));
    s = { ctx: { property, sessionId, callerPhone, channel, callContext, lang: lang.current }, history: [], lastActive: Date.now(), lang };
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
  /**
   * Text channels (WhatsApp): the language the guest wrote in, any ISO code. The reply is written in it even when
   * the lodge's phone line doesn't offer that language.
   */
  writtenIn?: string;
}

export interface TurnResult {
  reply: string;
  /** The model call failed (the reply is the stock "having trouble" line) */
  failed?: boolean;
  action?: AgentContext["action"];
  /** Language the reply is in (and fixed phrases should use). */
  lang: string;
  /** The guest's language isn't clear: offer the keypad language menu. */
  offerMenu?: boolean;
  /** What the guest said, as heard. */
  heard?: string;
  stt?: SttResult | null;
}

/** Words speech-to-text must get right for this lodge: its name, rooms, owner, places. */
export function vocabulary(ctx: AgentContext): string[] {
  const p = ctx.property;
  return [p.name, p.owner_name, ...p.location.split(/[,;]/), ...roomTypes.forProperty(p.id).map((r) => r.name)].map((x) => x.trim()).filter(Boolean);
}

export async function runTurn(session: Session, input: TurnInput): Promise<TurnResult> {
  const { ctx, lang } = session;
  ctx.action = undefined;
  const written = input.writtenIn && input.writtenIn !== "und" ? input.writtenIn : null;
  const route = routeFor(lang.current);
  // Direct listening (Gemini hears the audio and answers in one step) is the fast path for languages Gemini
  // documents. A dedicated speech server, or reasoning in English ("pivot"), needs the words first.
  const direct = !!input.audio && route.stt === "gemini" && route.llm === "native";
  let stt: SttResult | null = null;
  let observation: Observation | undefined;
  let guestText = input.text ?? "";

  if (input.audio && !direct) {
    stt = await transcribeAudio(input.audio, { propertyId: ctx.property.id, lang: lang.current, candidates: lang.enabled, vocabulary: vocabulary(ctx) });
    guestText = stt?.text ?? "";
    observation = lang.observeGuest(guestText, stt?.lang ? { lang: stt.lang, confidence: stt.confidence ?? 0.6 } : undefined);
  } else if (!input.audio && input.text && !written) {
    observation = lang.observeGuest(input.text);
  }
  // A written language the desk also speaks goes through the usual route (translation for Kinyarwanda); any other
  // is answered directly by the model.
  const freeLang = written && !lang.enabled.includes(written) ? written : null;
  if (written && !freeLang && lang.current !== written) lang.select(written, "requested");
  ctx.lang = freeLang ?? lang.current;
  const turnRoute = routeFor(lang.current);
  const pivot = !freeLang && turnRoute.llm === "pivot" && lang.current !== "en";

  const notes: string[] = [];
  if (input.systemNote) notes.push(input.systemNote);
  if (written) notes.push(`The guest is writing in ${anyLanguageName(written)}. Write your reply in ${anyLanguageName(written)}.`);
  else if (lang.enabled.length > 1 || lang.current !== "en") notes.push(direct ? `Answer in ${languageName(lang.current)} unless the guest has switched to another language the desk offers.` : lang.note(observation));
  if (pivot) notes.push(`Translated mode: the guest speaks ${languageName(lang.current)}; their words below were machine-translated to English. Write your reply in plain, simple English; it will be translated into ${languageName(lang.current)} for them. Keep names, numbers and dates explicit.`);

  const parts: GeminiContent["parts"] = [];
  if (notes.length) parts.push({ text: `[System note: ${notes.join(" ")}]` });
  if (direct) {
    parts.push({ inlineData: input.audio! });
    parts.push({ text: "[The guest's spoken turn is the audio above. Respond to what they said.]" });
  } else if (input.audio) {
    if (guestText) parts.push({ text: pivot ? `[Guest said, translated from ${languageName(lang.current)}]: ${(await translateOrKeep(guestText, lang.current, "en")).text}` : `[Guest said]: ${guestText}` });
    else parts.push({ text: "[The guest spoke but the audio was unclear. Ask them, in their language, to repeat.]" });
  } else if (input.text) {
    parts.push({ text: pivot ? (await translateOrKeep(input.text, lang.current, "en")).text : input.text });
  }
  const userIndex = session.history.push({ role: "user", parts }) - 1;

  // Direct path: transcribe in parallel (for the owner's transcript and the language manager) and swap it into history.
  const transcription = direct
    ? transcribeAudio(input.audio!, { lang: lang.current, candidates: lang.enabled, vocabulary: vocabulary(ctx), provider: "gemini" }).catch(() => null)
    : Promise.resolve(stt);

  const request = (): GenerateRequest => ({
    systemInstruction: { parts: [{ text: systemPrompt(withLiveRules(ctx.property), ctx.channel, ctx.callerPhone, ctx.callContext) }] },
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
  let failed = false;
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
    failed = true;
  }

  if (direct) {
    const heard = await transcription;
    guestText = heard?.text ?? "";
    observation = lang.observeGuest(guestText, heard?.lang ? { lang: heard.lang, confidence: heard.confidence ?? 0.6 } : undefined);
    ctx.lang = lang.current;
    session.history[userIndex] = {
      role: "user",
      parts: [
        ...(notes.length ? [{ text: `[System note: ${notes.join(" ")}]` }] : []),
        { text: guestText ? `[Guest said]: ${guestText}` : "[Guest audio was unclear]" },
      ],
    };
  }
  if (input.audio) {
    if (guestText) calls.appendLine(ctx.sessionId, "guest", guestText);
    else calls.appendLine(ctx.sessionId, "guest", "(spoke — transcript unavailable)");
  }
  if (observation?.switchedFrom) calls.appendLine(ctx.sessionId, "system", `Language: ${languageName(observation.switchedFrom)} → ${languageName(lang.current)}.`);
  if (freeLang) calls.setLanguages(ctx.sessionId, [freeLang]);
  else if (lang.heardLanguages.length) calls.setLanguages(ctx.sessionId, lang.heardLanguages);

  if (pivot && reply) {
    const back = await translateOrKeep(reply, "en", lang.current);
    if (back.ok) reply = back.text;
  }
  if (failed) reply = reply || phrase(lang.current, "trouble");
  const action = ctx.action as AgentContext["action"]; // set by tools during the turn
  if (!reply && action?.type === "hangup") reply = phrase(lang.current, "goodbye");
  if (!reply) reply = phrase(lang.current, "say_again");
  calls.appendLine(ctx.sessionId, "agent", reply);
  return { reply, failed, action, lang: freeLang ?? lang.current, offerMenu: observation?.offerMenu, heard: guestText, stt };
}

/** Short owner-facing summary of a finished call. */
export async function summarizeCall(sessionId: string): Promise<string> {
  const call = calls.bySession(sessionId);
  if (!call) return "";
  const lines = calls.transcript(call).filter((l) => l.role !== "system");
  if (!lines.length) return "Caller hung up before speaking.";
  const convo = lines.map((l) => `${l.role === "guest" ? "Guest" : "Desk"}: ${l.text}`).join("\n");
  try {
    if (!hasGeminiKey()) throw new Error("no key");
    // In the owner's own language (Settings → Language).
    const p = properties.byId(call.property_id);
    const owner = anyLanguageName(p ? ownerLang(p) : "en");
    return await quickText(
      `Summarise this lodge phone call for the owner in ${owner}, max 240 characters, as one SMS-ready line. Include what the guest wanted, outcome (booked / changed / cancelled / question answered / needs callback) and any follow-up the owner must do. If the guest did not speak ${owner}, say which language they used (e.g. "(in Kinyarwanda)", written in ${owner}).\n\n${convo}`,
    );
  } catch {
    const last = lines.filter((l) => l.role === "guest").map((l) => l.text).join(" ");
    return `Call from ${call.caller}: ${last.slice(0, 180) || "no speech captured"}`;
  }
}
