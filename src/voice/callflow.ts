// Turn-based phone conversation over Africa's Talking voice XML (also served to SautiKit, which accepts AT XML).
//
//   call in ─► greeting + <Record>  ─► guest speaks ─► recordingUrl ─► Gemini hears audio + calls booking tools
//        ◄── <Play reply> + <Record> ◄── Gemini TTS ◄──────────────────────┘
//   hold placed ─► <GetDigits> "press 1 to confirm, 2 to change" ─► M-Pesa STK push + SMS
//
// While Gemini thinks, the caller hears a short filler and AT follows a <Redirect> that waits for the answer,
// so there is no dead air.
import { hasGeminiKey } from "../ai/keys";
import { hasBrain } from "./brains";
import { config, webhookUrl } from "../config";
import { cancelBooking, getBooking } from "../booking";
import { calls, properties } from "../repo";
import { dropSession, getSession, openingLine, runTurn, summarizeCall, type TurnResult } from "../ai/agent";
import { synthesize } from "../ai/tts";
import { greeting } from "../ai/prompt";
import { phrase, type PhraseKey } from "../lang/phrases";
import type { Property } from "../db";
import { langSettings, orderedLanguages } from "../lang/settings";
import { depositNote } from "../ai/tools";
import { finalizeBooking, sendOwnerCallSummary } from "../flows";
import { needsOwner } from "../rules";
import { requestBooking, transferEnded } from "../tasks";
import { callContextForCallback, handleCallEnded, markCallbackAnswered, markCallbackEnded } from "../callbacks";
import { notifyOwner } from "../notify/owner";
import type { GreetingKind } from "../ai/prompt";
import { log } from "../lib/util";
import type { VoiceEvent, VoiceProvider } from "./inbound";
import { cancelSipHandoff, expectSipCall, sipAddress, sipReady } from "./sip/ua";
import { softphoneDialledNumber } from "./softphone";
import { Dial, GetDigits, Play, Record, Redirect, Reject, Say, Speak, response, type Action } from "./xml";
import { admitCall, enterUsage, limitsFor, meterTelco } from "../governance";

const MAX_SILENT_TURNS = 2;

interface CallState {
  silentTurns: number;
  turns: number;
  pending?: Promise<string>;
}
const state = new Map<string, CallState>();
const st = (id: string) => {
  let s = state.get(id);
  if (!s) state.set(id, (s = { silentTurns: 0, turns: 0 }));
  return s;
};

const mediaUrl = (id: string | null) => (id ? `${config.publicBaseUrl}/media/${id}` : null);

async function speak(text: string, lang = ""): Promise<Action> {
  return Speak(text, mediaUrl(await synthesize(text, lang)), config.voice.sayVoice);
}

type Session = ReturnType<typeof getSession>;

/**
 * A fixed line in the guest's language. Until the guest has spoken (language not yet known), say it in the
 * lodge's first two languages, like the greeting.
 */
function line(session: Session, key: PhraseKey, vars: Record<string, string | number> = {}): { text: string; lang: string } {
  const l = session.lang;
  if (l.heardLanguages.length || l.chosen || l.enabled.length < 2) return { text: phrase(l.current, key, vars), lang: l.current };
  return { text: `${phrase(l.enabled[0]!, key, vars)} ${phrase(l.enabled[1]!, key, vars)}`, lang: l.enabled[0]! };
}
const say = async (session: Session, key: PhraseKey, vars: Record<string, string | number> = {}) => {
  const l = line(session, key, vars);
  return speak(l.text, l.lang);
};

/** A line for a caller whose language we don't know yet: the lodge's first two languages. */
async function speakLodge(p: Property, key: PhraseKey) {
  const langs = orderedLanguages(langSettings(p)).slice(0, 2);
  return speak(langs.map((l) => phrase(l, key, { lodge: p.name })).join(" "), langs[0]);
}

/** "For Kinyarwanda press 1. For English press 2…", each line in its own language. */
async function languageMenu(provider: VoiceProvider, session: Session, intro: boolean): Promise<Action[]> {
  const langs = session.lang.enabled;
  const parts: Action[] = [];
  if (intro) parts.push(await speak(phrase(session.lang.current, "menu_intro"), session.lang.current));
  for (const [i, code] of langs.entries()) parts.push(await speak(phrase(code, "menu_item", { n: i + 1 }), code));
  return [
    GetDigits(parts, { numDigits: 1, timeout: 8, callbackUrl: route(provider, "lang", { session: session.ctx.sessionId }) }),
    ...listen(provider),
  ];
}

const route = (provider: VoiceProvider, kind: string, params: Record<string, string> = {}) =>
  webhookUrl(`/voice/${provider}/${kind}`, params);

/** Listen for the guest's next turn. Whatever we say is nested inside <Record> as its prompt (AT style). */
function listen(provider: VoiceProvider, before: Action[] = []): Action[] {
  return [
    Record(before, {
      finishOnKey: "#",
      maxLength: config.voice.maxTurnSeconds,
      timeout: config.voice.turnSilenceSeconds,
      trimSilence: true,
      playBeep: false,
      callbackUrl: route(provider, "turn"),
    }),
  ];
}

/** Warm the TTS cache for fixed phrases so the first call is snappy. */
export async function prewarmVoice() {
  const jobs: Promise<unknown>[] = [];
  for (const p of properties.all()) {
    const langs = orderedLanguages(langSettings(p));
    jobs.push(synthesize(greeting(p), langs[0]), synthesize(greeting(p, "callback"), langs[0]), synthesize(greeting(p, "outreach"), langs[0]));
    for (const l of langs) for (const k of ["filler.1", "filler.2", "filler.3", "confirm_keys", "confirm_say"] as PhraseKey[]) jobs.push(synthesize(phrase(l, k), l));
  }
  await Promise.allSettled(jobs);
}

export async function handleVoice(kind: string, ev: VoiceEvent, query: Record<string, string>): Promise<string> {
  const sessionId = ev.sessionId || query.session || "";
  if (!sessionId) return response(Say("Sorry, something went wrong. Please call again."));

  // ── Call finished ──────────────────────────────────────────────
  if (!ev.isActive) {
    if (calls.bySession(sessionId)) {
      cancelSipHandoff(sessionId);
      calls.end(sessionId, { duration: ev.durationSeconds, cost: ev.cost });
      const ended = calls.bySession(sessionId)!;
      enterUsage({ propertyId: ended.property_id, sessionId });
      meterTelco(ended.property_id, sessionId, ev.cost, ev.durationSeconds, ended.origin === "callback" ? "ring-back" : "voice");
      state.delete(sessionId);
      // Guest hung up before speaking / call never reached the agent → ring them back.
      handleCallEnded(sessionId, { durationSeconds: ev.durationSeconds });
      // A call put through to the owner: Africa's Talking reports how long the owner's leg lasted (0 = not answered).
      if (ev.raw.dialDestinationNumber)
        void transferEnded(sessionId, ev.raw.dialDestinationNumber, Number(ev.raw.dialDurationInSeconds) || 0).catch((e) => log.error("transfer ended", e));
      sendOwnerCallSummary(sessionId, summarizeCall)
        .catch((e) => log.error("owner summary", e))
        .finally(() => dropSession(sessionId));
    } else if (ev.raw.clientRequestId) {
      // One of our ring-backs ended without ever being answered.
      await markCallbackEnded(ev.raw.clientRequestId);
    }
    return response();
  }

  // ── The owner calling out from the dashboard phone (AT browser client) → connect, no AI ──
  if (!calls.bySession(sessionId)) {
    const lodges = properties.all();
    const dialled = softphoneDialledNumber(ev.raw, lodges.map((p) => p.at_number));
    if (dialled !== null) {
      const slug = /simudesk_([\w]+)/i.exec(String(ev.raw.callerNumber ?? ""))?.[1] ?? "";
      const lodge = lodges.find((p) => p.slug.replace(/[^a-zA-Z0-9]/g, "_") === slug) ?? lodges.find((p) => p.at_number) ?? lodges[0];
      log.info(`☎️  dashboard phone → ${dialled || "(no number)"} from ${lodge?.at_number || "?"}`);
      if (!dialled) return response(Say("Sorry, that number could not be dialled from the dashboard."));
      return response(Dial(dialled, { callerId: lodge?.at_number || undefined }));
    }
  }

  let call = calls.bySession(sessionId);
  // Inbound: guest → lodge number. Outbound (ring-backs, `bun run doctor --call`): lodge number → guest.
  const property = call
    ? properties.byId(call.property_id)
    : properties.byNumber(ev.destination) ?? properties.byNumber(ev.caller) ?? properties.forNumber(ev.destination);
  if (!property) return response(Say("This number is not set up yet. Please try again later."));
  let guestPhone = property.at_number && property.at_number === ev.caller ? ev.destination : ev.caller;
  // AI requests and voice clips made while handling this request are billed to this lodge and call.
  enterUsage({ propertyId: property.id, sessionId });

  // ── New call ───────────────────────────────────────────────────
  if (!call) {
    const callback = ev.raw.clientRequestId ? markCallbackAnswered(ev.raw.clientRequestId, sessionId) : null;
    if (callback) guestPhone = callback.guest_phone;
    // Forwarded from the owner's phone without the guest's caller ID: we only see the owner's number.
    else if (property.forwarding_enabled && property.owner_phone && guestPhone === property.owner_phone) guestPhone = "";
    const greetingKind: GreetingKind = callback ? (callback.kind === "agent" ? "outreach" : "callback") : property.forwarding_enabled ? "forwarded" : "standard";
    const callContext = callback ? callContextForCallback(callback) : undefined;

    // Cost guardrails: blocklist, calls per caller, simultaneous calls, budgets, kill switch.
    const admission = admitCall(property, guestPhone, { ringBack: !!callback });
    if (admission.decision !== "ai" && admission.decision !== "basic") {
      call = calls.start(sessionId, property.id, guestPhone, ev.provider, "limited", callback ? "callback" : "inbound");
      calls.appendLine(sessionId, "system", `Not answered by the AI: ${admission.reason}.`);
      log.info(`🛑 ${sessionId}: ${admission.decision} (${admission.reason})`);
      if (admission.decision === "reject") {
        calls.setMode(sessionId, "blocked");
        return response(Reject());
      }
      if (admission.decision === "forward") {
        calls.setMode(sessionId, "forwarded");
        return response(Dial(property.owner_phone, { callerId: property.at_number || undefined }));
      }
      calls.setMode(sessionId, "message");
      // Tell the owner once per caller per day, so a repeat caller can't run up SMS charges either.
      if (property.owner_phone && !/calls from this number today/.test(admission.reason))
        await notifyOwner(property, `Simu Desk: call from ${guestPhone || "unknown number"} not answered by the AI (${admission.reason}). Please call back.`, "owner-alert");
      return response(await speakLodge(property, "busy"));
    }

    call = calls.start(sessionId, property.id, guestPhone, ev.provider, "turn", callback ? "callback" : "inbound");
    log.info(`📞 ${ev.provider} ${callback ? "ring-back" : ev.direction.toLowerCase()} call ${sessionId}: guest ${guestPhone || "unknown"} ↔ ${property.name}`);
    if (!property.ai_enabled) {
      calls.appendLine(sessionId, "system", "AI desk is off.");
      if (property.forwarding_enabled || !property.owner_phone) {
        // The owner's phone forwards missed calls here — dialling it back would loop. Take a message instead.
        calls.setMode(sessionId, "message");
        if (property.owner_phone)
          await notifyOwner(property, `Simu Desk: missed call from ${guestPhone || "unknown number"} (AI desk is off). Please call back.`, "owner-alert");
        return response(await speakLodge(property, "ai_off"));
      }
      calls.setMode(sessionId, "forwarded");
      return response(Dial(property.owner_phone, { callerId: property.at_number || undefined }));
    }
    if (admission.decision === "basic") calls.appendLine(sessionId, "system", `Basic voice flow: ${admission.reason}.`);
    if (admission.decision === "ai" && ev.provider === "africastalking" && sipReady() && hasBrain(property.id)) {
      // Full-duplex path: hand the call to Simu Desk's built-in SIP phone (the lodge's voice brain over RTP).
      calls.setMode(sessionId, "realtime-sip");
      expectSipCall({ sessionId, caller: guestPhone, propertyId: property.id, greeting: greetingKind, callContext });
      return response(Dial(sipAddress(), { callerId: property.at_number || undefined }));
    }
    if (admission.decision === "ai" && config.voice.sipAgent && ev.provider === "africastalking") {
      // Full-duplex path: hand the call to the realtime SIP agent (FreeSWITCH/Asterisk → /realtime).
      calls.setMode(sessionId, "realtime-sip");
      return response(Dial(config.voice.sipAgent, { callerId: property.at_number || undefined }));
    }
    const session = getSession(sessionId, property, guestPhone, "phone", callContext);
    // Lodges that ask every caller to choose a language first (Languages page → "Ask callers to choose").
    if (session.lang.settings.menu === "always" && session.lang.enabled.length > 1 && (greetingKind === "standard" || greetingKind === "forwarded")) {
      calls.appendLine(sessionId, "system", "Language menu offered.");
      return response(...(await languageMenu(ev.provider, session, false)));
    }
    const hello = openingLine(session, greetingKind);
    calls.appendLine(sessionId, "agent", hello);
    return response(...listen(ev.provider, [await speak(hello, session.lang.current)]));
  }

  const session = getSession(sessionId, property, call.caller, "phone");
  const s = st(sessionId);

  // ── Waiting on a turn that is still being processed (after filler + Redirect) ──
  if (kind === "next") {
    if (!s.pending) return response(...listen(ev.provider));
    try {
      return await s.pending;
    } finally {
      s.pending = undefined;
    }
  }

  // ── Keypad language menu ───────────────────────────────────────
  if (kind === "lang") {
    const chosen = session.lang.enabled[Number(ev.dtmfDigits?.[0] ?? 0) - 1];
    const first = !session.history.length;
    if (chosen && session.lang.select(chosen, "menu")) {
      session.ctx.lang = chosen;
      calls.appendLine(sessionId, "system", `Guest chose ${chosen} on the keypad.`);
      if (first) {
        const hello = greeting(property, "standard", chosen);
        session.history.push({ role: "model", parts: [{ text: hello }] });
        calls.appendLine(sessionId, "agent", hello);
        return response(...listen(ev.provider, [await speak(hello, chosen)]));
      }
      return respondWithTurn(ev.provider, session, { systemNote: `The guest chose ${chosen} on the keypad. Continue the conversation in that language from where you left off.` });
    }
    if (first) {
      const hello = openingLine(session);
      calls.appendLine(sessionId, "agent", hello);
      return response(...listen(ev.provider, [await speak(hello, session.lang.current)]));
    }
    return response(...listen(ev.provider));
  }

  // ── Keypad confirmation of a held booking ──────────────────────
  if (kind === "confirm" && ev.dtmfDigits) {
    const bookingId = Number(query.booking);
    const digit = ev.dtmfDigits[0];
    if (digit === "1") {
      try {
        if (needsOwner(property, "book")) {
          const { booking } = await requestBooking(bookingId, "phone", sessionId);
          session.ctx.pendingBookingId = undefined;
          return respondWithTurn(ev.provider, session, {
            systemNote: `Guest pressed 1. ${property.owner_name || "The owner"} confirms new bookings personally: booking ${booking.ref} is RESERVED, not confirmed yet. Tell them the reference (spell it), that ${property.owner_name || "the owner"} will confirm by text shortly and that no payment is needed until then. Ask if there is anything else.`,
          });
        }
        const b = await finalizeBooking(bookingId);
        session.ctx.pendingBookingId = undefined;
        const deposit = depositNote(b, property);
        return respondWithTurn(ev.provider, session, {
          systemNote: `Guest pressed 1. Booking ${b.ref} is CONFIRMED. ${deposit} Tell them the reference (spell it)${deposit.includes("payment request") ? ", ask them to approve the payment request with their PIN" : ""}, and ask if there is anything else.`,
        });
      } catch (err) {
        return respondWithTurn(ev.provider, session, {
          systemNote: `Guest pressed 1 but confirmation failed: ${(err as Error).message}. Apologise and offer to check availability again.`,
        });
      }
    }
    if (digit === "2") {
      const b = getBooking(bookingId);
      if (b?.status === "held") cancelBooking(b.id, "guest chose to change before confirming");
      session.ctx.pendingBookingId = undefined;
      return respondWithTurn(ev.provider, session, {
        systemNote: "Guest pressed 2: they want to change something. The hold was released. Ask what they would like to change.",
      });
    }
  }

  // ── Guest spoke (recording ready) ──────────────────────────────
  if (ev.recordingUrl || kind === "turn") {
    const audio = ev.recordingUrl ? await fetchRecording(ev.recordingUrl) : null;
    if (!audio) {
      s.silentTurns++;
      if (s.silentTurns > MAX_SILENT_TURNS) {
        calls.appendLine(sessionId, "agent", "(ended after silence)");
        return response(await say(session, "silence_bye"));
      }
      return response(...listen(ev.provider, [await say(session, "still_there")]));
    }
    s.silentTurns = 0;
    s.turns++;
    const maxMs = limitsFor(property).maxCallMinutes * 60000;
    if (s.turns > 40 || Date.now() - Date.parse(call.started_at) > maxMs) {
      calls.appendLine(sessionId, "system", "Call length limit reached.");
      if (property.owner_phone) await notifyOwner(property, `Simu Desk: a call from ${call.caller || "unknown number"} reached its length limit. Please follow up.`, "owner-alert");
      return response(await say(session, "length_limit"));
    }

    const work = buildTurnResponse(ev.provider, session, { audio });
    if (config.voice.tts === "gemini" && hasGeminiKey()) {
      // Filler now, real answer on the redirect — hides model latency from the caller.
      s.pending = work;
      work.catch(() => {});
      const lf = session.lang.current;
      const fillerUrl = mediaUrl(await synthesize(phrase(lf, (["filler.1", "filler.2", "filler.3"] as PhraseKey[])[s.turns % 3]!), lf));
      return response(...(fillerUrl ? [Play(fillerUrl)] : []), Redirect(route(ev.provider, "next", { session: sessionId })));
    }
    return work;
  }

  // Anything else (e.g. GetDigits timed out with no key): keep listening.
  return response(...listen(ev.provider));
}

async function respondWithTurn(provider: VoiceProvider, session: ReturnType<typeof getSession>, input: Parameters<typeof runTurn>[1]) {
  return buildTurnResponse(provider, session, input);
}

async function buildTurnResponse(provider: VoiceProvider, session: ReturnType<typeof getSession>, input: Parameters<typeof runTurn>[1]): Promise<string> {
  const result: TurnResult = await runTurn(session, input);
  const said = await speak(result.reply, result.lang);
  const p = session.ctx.property;
  if (result.offerMenu && !result.action) {
    calls.appendLine(session.ctx.sessionId, "system", "Language unclear: keypad language menu offered.");
    return response(said, ...(await languageMenu(provider, session, false)));
  }
  switch (result.action?.type) {
    case "confirm": {
      const prompt = await say(session, "confirm_keys");
      return response(
        said,
        GetDigits([prompt], { numDigits: 1, timeout: 12, callbackUrl: route(provider, "confirm", { booking: String(result.action.bookingId) }) }),
        // No key pressed: fall back to listening — the guest can also just say "yes".
        ...listen(provider, [await say(session, "confirm_say")]),
      );
    }
    case "transfer":
      if (p.owner_phone && !p.forwarding_enabled) {
        calls.appendLine(session.ctx.sessionId, "system", `Transferred to owner: ${result.action.reason}`);
        return response(said, Dial(p.owner_phone, { callerId: p.at_number || undefined }));
      }
      // Owner's phone forwards missed calls here, so dialling it could loop: the tool put the guest on the owner's
      // to-do list and texted them instead.
      calls.appendLine(session.ctx.sessionId, "system", `Message for owner: ${result.action.reason}`);
      return response(...listen(provider, [said]));
    case "hangup":
      return response(said);
    default:
      return response(...listen(provider, [said]));
  }
}

async function fetchRecording(url: string): Promise<{ mimeType: string; data: string } | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
      if (res.ok) {
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength < 1800) return null; // effectively silence
        const type = res.headers.get("content-type") ?? "";
        const mimeType = type.startsWith("audio/") ? type.split(";")[0]! : url.endsWith(".wav") ? "audio/wav" : "audio/mp3";
        return { mimeType: mimeType === "audio/mpeg" ? "audio/mp3" : mimeType, data: Buffer.from(buf).toString("base64") };
      }
    } catch {
      /* retry */
    }
    await Bun.sleep(350 * (attempt + 1));
  }
  log.warn(`could not fetch recording ${url}`);
  return null;
}
