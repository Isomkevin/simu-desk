// WhatsApp messages, answered by the receptionist in whatever language the guest writes in.
//
// A guest who writes to the lodge's WhatsApp number (in Kinyarwanda, French, German, Mandarin…) gets an answer in
// that language from the same receptionist that answers the phone: questions, availability, bookings, changes,
// deposits. Each conversation is kept under Calls as "WhatsApp chat", with a translation of every message into
// English for the owner. Lodges can switch it off (Connections → WhatsApp); then messages are only logged and the
// owner is told about them.
//
// Messages arrive through the lodge's WhatsApp webhook (the same one the payment buttons use), so this needs the
// webhook set up. Replies go out inside WhatsApp's 24-hour customer-service window, which the guest's own message
// opens, so no message templates are needed.
import { getSession, runTurn } from "../ai/agent";
import type { Property } from "../db";
import { admitCall, getSetting, setSetting } from "../governance";
import { anyLanguageName, languageNameIn, translateInto, writtenLanguage } from "../lang/anylang";
import { tr } from "../i18n/catalog";
import { ownerLang } from "../i18n/owner";
import { log } from "../lib/util";
import { notifyOwner } from "../notify/owner";
import { calls } from "../repo";
import { sendWhatsappText, type InboundWhatsapp } from "./whatsapp";

/** On unless the lodge switched it off. */
export const whatsappChatOn = (propertyId: number) => getSetting(`wa_chat:${propertyId}`) !== "0";
export const setWhatsappChat = (propertyId: number, on: boolean) => setSetting(`wa_chat:${propertyId}`, on ? null : "0");

/** A conversation is one session until the guest has been quiet this long. */
const IDLE_MS = 6 * 3600_000;
interface Chat {
  sessionId: string;
  last: number;
  /** The language the guest last wrote in. */
  lang: string;
  /** The owner was already told the receptionist couldn't answer. */
  ownerTold?: boolean;
}
const chats = new Map<string, Chat>();
const key = (propertyId: number, phone: string) => `${propertyId}:${phone}`;

/** The language a guest is chatting in on WhatsApp, if they wrote recently: texts to them are translated into it. */
export function chatLanguage(propertyId: number, phone: string): string | null {
  const c = chats.get(key(propertyId, phone));
  return c && Date.now() - c.last < 24 * 3600_000 && c.lang !== "und" ? c.lang : null;
}

function chatFor(p: Property, phone: string): Chat {
  const k = key(p.id, phone);
  const now = Date.now();
  let c = chats.get(k);
  if (c && now - c.last > IDLE_MS) {
    calls.end(c.sessionId, { status: "completed" });
    c = undefined;
  }
  if (!c) {
    c = { sessionId: `wa-chat-${p.id}-${phone.replace(/\D/g, "")}-${now.toString(36)}`, last: now, lang: "und" };
    chats.set(k, c);
    calls.start(c.sessionId, p.id, phone, "whatsapp", "chat", "whatsapp");
  }
  c.last = now;
  return c;
}

/**
 * Add a translation under a line for the owner, into the lodge's own language (Settings → Language). Skipped when
 * the guest already writes in it; never holds up the reply.
 */
function noteTranslation(p: Property, sessionId: string, who: "Guest" | "Reply", text: string, lang: string) {
  const to = ownerLang(p);
  if (lang === to || lang === "und" || !text.trim()) return;
  translateInto(text, to, lang)
    .then((t) => {
      if (t.trim() && t.trim() !== text.trim()) calls.appendLine(sessionId, "system", `${who}, in ${anyLanguageName(to)}: ${t}`);
    })
    .catch(() => {});
}

/** "in German", in the owner's language. */
const inLanguage = (p: Property, code: string) => tr(ownerLang(p), "in {language}", { language: languageNameIn(ownerLang(p), code) });

export async function handleWhatsappChat(p: Property, m: InboundWhatsapp): Promise<void> {
  const text = (m.text ?? "").trim();
  if (!text) return;
  const chat = chatFor(p, m.from);
  calls.appendLine(chat.sessionId, "guest", text);
  const lang = await writtenLanguage(text);
  if (lang !== "und") chat.lang = lang;
  noteTranslation(p, chat.sessionId, "Guest", text, chat.lang);

  const admit = whatsappChatOn(p.id) ? admitCall(p, m.from, { ringBack: true }) : { decision: "off" as const, reason: "WhatsApp replies are switched off" };
  if (admit.decision === "reject") return;
  if (admit.decision !== "ai") {
    calls.appendLine(chat.sessionId, "system", `Not answered: ${admit.reason}.`);
    if (!chat.ownerTold && p.owner_phone) {
      chat.ownerTold = true;
      const own = ownerLang(p);
      const foreign = chat.lang !== own && chat.lang !== "und";
      const shown = foreign ? await translateInto(text, own, chat.lang) : text;
      await notifyOwner(
        p,
        tr(own, "Simu Desk: WhatsApp message from {phone}{language}: \"{text}\". Please reply on WhatsApp.", {
          phone: m.from,
          language: foreign ? ` (${inLanguage(p, chat.lang)})` : "",
          text: shown.slice(0, 200),
        }),
        "owner-alert",
      );
    }
    return;
  }

  const session = getSession(chat.sessionId, p, m.from, "whatsapp");
  const res = await runTurn(session, { text, writtenIn: chat.lang });
  if (res.reply) {
    await sendWhatsappText(p.id, m.from, res.reply, "whatsapp-chat");
    noteTranslation(p, chat.sessionId, "Reply", res.reply, chat.lang);
  }
  if (res.action?.type === "transfer" && p.owner_phone) {
    const own = ownerLang(p);
    const foreign = chat.lang !== own && chat.lang !== "und";
    const why = res.action.reason ? await translateInto(res.action.reason, own, "en") : foreign ? await translateInto(text, own, chat.lang) : text;
    await notifyOwner(
      p,
      tr(own, "Simu Desk: a WhatsApp guest ({phone}{language}) asked for you: {reason}. Their messages are under Calls.", {
        phone: m.from,
        language: foreign ? `, ${inLanguage(p, chat.lang)}` : "",
        reason: why.slice(0, 160),
      }),
      "owner-alert",
    );
  }
  log.info(`WhatsApp chat ${chat.sessionId}: replied in ${anyLanguageName(res.lang)}`);
}

/** Tests. */
export function resetWhatsappChats() {
  chats.clear();
}
