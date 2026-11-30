// Texts to guests: on WhatsApp when they rang the lodge on WhatsApp (and the lodge connected it), else SMS.
import type { MessageRecord } from "../db";
import { sendSms } from "./sms";
import { prefersWhatsapp, sendWhatsappText } from "./whatsapp";

export async function sendGuestText(to: string, body: string, propertyId: number, kind: string): Promise<MessageRecord> {
  if (prefersWhatsapp(propertyId, to)) {
    const sent = await sendWhatsappText(propertyId, to, body, kind);
    if (sent) return sent;
  }
  return sendSms(to, body, propertyId, kind);
}
