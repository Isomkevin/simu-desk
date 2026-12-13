// Texts to guests: on WhatsApp when they rang or wrote to the lodge on WhatsApp (and the lodge's WhatsApp is
// connected), else SMS. A WhatsApp text can carry reply buttons; `smsBody` is what to send instead if it has to go by
// SMS. A guest chatting on WhatsApp in a language Simu Desk has no fixed texts for (German, Mandarin…) gets their
// texts translated into it.
import { inTest } from "../lib/testscope";
import type { MessageRecord } from "../db";
import { hasPack } from "../lang/phrases";
import { translateInto } from "../lang/anylang";
import { sendSms } from "./sms";
import { burnBus } from "../burn/bus";
import { normalizePhone } from "../lib/util";
import { prefersWhatsapp, sendWhatsappText, type ReplyButton } from "./whatsapp";
import { chatLanguage } from "./whatsapp-chat";

export async function sendGuestText(
  to: string,
  body: string,
  propertyId: number,
  kind: string,
  opts: { buttons?: ReplyButton[]; smsBody?: string } = {},
): Promise<MessageRecord> {
  if (!inTest() && !burnBus.isEmulator(normalizePhone(to)) && prefersWhatsapp(propertyId, to)) {
    const lang = chatLanguage(propertyId, to);
    const text = lang && !hasPack(lang) ? await translateInto(body, lang, "und") : body;
    const sent = await sendWhatsappText(propertyId, to, text, kind, opts.buttons ?? []);
    if (sent) {
      const phone = normalizePhone(to);
      if (phone) burnBus.emit({ type: "sms", to: phone, body: text, kind, network: true });
      return sent;
    }
  }
  return sendSms(to, opts.smsBody ?? body, propertyId, kind);
}
