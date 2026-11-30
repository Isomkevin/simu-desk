// Texts to guests: on WhatsApp when they rang the lodge on WhatsApp (and the lodge's WhatsApp is connected),
// else SMS. A WhatsApp text can carry reply buttons; `smsBody` is what to send instead if it has to go by SMS.
import type { MessageRecord } from "../db";
import { sendSms } from "./sms";
import { prefersWhatsapp, sendWhatsappText, type ReplyButton } from "./whatsapp";

export async function sendGuestText(
  to: string,
  body: string,
  propertyId: number,
  kind: string,
  opts: { buttons?: ReplyButton[]; smsBody?: string } = {},
): Promise<MessageRecord> {
  if (prefersWhatsapp(propertyId, to)) {
    const sent = await sendWhatsappText(propertyId, to, body, kind, opts.buttons ?? []);
    if (sent) return sent;
  }
  return sendSms(to, opts.smsBody ?? body, propertyId, kind);
}
