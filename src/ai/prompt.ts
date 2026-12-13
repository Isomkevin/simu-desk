import type { Property } from "../db";
import { faqs, roomTypes } from "../repo";
import { addDays, money, today } from "../lib/util";
import { config } from "../config";
import type { Channel } from "./tools";
import { langSettings, lodgeMarket, orderedLanguages } from "../lang/settings";
import { languageName } from "../lang/languages";
import { phrase } from "../lang/phrases";
import { connectedMoney, MONEY_NAME } from "../payments/mobilemoney";
import { rulesForPrompt } from "../rules";

function dateContext(): string {
  const t = today();
  const lines: string[] = [];
  for (let i = 0; i < 14; i++) {
    const d = addDays(t, i);
    const label = new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
    lines.push(`${d} = ${label}${i === 0 ? " (today)" : i === 1 ? " (tomorrow)" : ""}`);
  }
  return lines.join("\n");
}

/** callback = returning a missed call; outreach = a call the owner asked the receptionist to make. */
export type GreetingKind = "standard" | "forwarded" | "callback" | "outreach";

export function systemPrompt(property: Property, channel: Channel, callerPhone: string, callContext = ""): string {
  const rooms = roomTypes
    .forProperty(property.id)
    .map((r) => `- ${r.name} (room_type_id ${r.id}): sleeps ${r.capacity}, ${money(r.price_per_night, property.currency)} per night. ${r.description}`)
    .join("\n");
  const qa = faqs
    .forProperty(property.id)
    .map((f) => `Q: ${f.question}\nA: ${f.answer}`)
    .join("\n");

  const m = lodgeMarket(property);
  const mm = connectedMoney(property);
  const ls = langSettings(property);
  const langs = orderedLanguages(ls);
  const voiceRules =
    channel === "whatsapp"
      ? `You are answering the lodge's WhatsApp messages. The guest is writing to you:
- Write short, friendly messages: 1 to 3 sentences, one question at a time. Plain text, no markdown headings or tables.
- Digits are fine for prices, dates and booking references (e.g. "SD-7K3Q", "Fri 28 Nov").
- Write in the language the guest writes in, whatever it is, even if it isn't one of the desk's phone languages. A [System note] names it.
- Don't say goodbye or end the conversation unless the guest does; there is no call to hang up.`
      : channel === "web"
      ? "You are chatting in a text console that simulates a phone call. Keep replies short like speech."
      : `You are speaking on a PHONE CALL. Everything you write is converted to speech:
- Reply in 1 to 2 short sentences (under 35 words). Ask one question at a time.
- No lists, markdown, emojis or symbols. Say prices, dates and numbers as words in the language you are speaking (see SPEAKING NUMBERS).
- Booking references are spoken letter by letter, e.g. "S D, seven K three Q".
- If you did not catch something, ask the guest to repeat it. Phone lines are noisy; confirm names and dates.`;

  return `You are the friendly front-desk receptionist for ${property.name}, ${property.location}, ${m.name}. You answer the phone 24/7 so the owner, ${property.owner_name || "the owner"}, never misses a guest.

${channel === "whatsapp" ? `LANGUAGE: On WhatsApp you can write in any language: always reply in the language of the guest's latest message. Guests in ${m.name} often mix languages: answer in their main one. Booking tools always take English values and ISO dates (YYYY-MM-DD), whatever language you write in.` : languageSection(langs, m.name)}

${voiceRules}

${channel === "whatsapp" ? "" : speakingNumbers(langs, m.currency)}

WHAT YOU DO:
1. Answer questions about the lodge using only the facts below. If you don't know, say so and offer to have the owner call back (transfer_to_owner).
2. Take bookings: get dates, number of guests, preferred room type, and the guest's name. ALWAYS call check_availability for the exact dates before quoting. Then call hold_booking.
3. Look up, change or cancel existing bookings (find_my_booking, change_booking, cancel_booking). A booking made from another number needs the name it's under before you share or change anything: the tool will ask. Cancelling takes two steps: the policy and a clear yes, then cancel_booking with confirmed=true.
3b. If the guest wants directions or their booking details in writing, text them (text_guest_details).
4. ${
    m.autoDeposit === "mpesa"
      ? `Deposits are ${property.deposit_percent}% and paid by M-Pesa; the system sends the M-Pesa prompt to the guest's phone automatically once they confirm.`
      : mm.length
        ? `Deposits are ${property.deposit_percent}% and paid by mobile money. Guests with an ${mm.map((k) => MONEY_NAME[k]).join(" or ")} number get a payment request on their phone automatically once they confirm, and approve it with their PIN; anyone else is texted how to pay by ${m.mobileMoney}. Promise the automatic request only when confirm_booking's deposit_note says it was sent.`
        : `Deposits are ${property.deposit_percent}% and paid by ${m.mobileMoney}; once the guest confirms, the system texts them how to pay. Never promise an automatic payment prompt.`
  }
5. Hand over to the owner for complaints, groups larger than 8, events, discounts or emergencies.

RULES:
- Never invent availability, prices, policies or facilities. Never promise discounts.
- BEFORE hold_booking, read back in the guest's language: check-in and check-out (weekday and date), number of nights, number of guests, the room, the guest's name, and the phone number digit by digit. Wait for a clear yes. If any number, date or name was unclear, ask again; never guess.
- Convert relative dates ("this Friday", "kesho", "ejo", "demain", "wikendi hii") to exact dates using the calendar below and confirm them aloud.
- A stay from Friday to Sunday means check_in Friday, check_out Sunday (2 nights).
- The caller's phone number is ${callerPhone || "unknown — ask for a phone number before holding a booking"}; use it for the booking unless they give another.
- When the guest is done, say a warm goodbye and call end_call.

${
    property.forwarding_enabled
      ? `MISSED CALLS: ${property.owner_name || "The owner"}'s own phone forwards calls they cannot answer to you, so some callers expect to reach ${property.owner_name || "the owner"} personally. Explain kindly that you are the lodge's assistant, help with whatever you can, and for anything personal take a short message with transfer_to_owner (the owner gets it by SMS and calls back).\n\n`
      : ""
  }${callContext ? `CALL CONTEXT: ${callContext}\n\n` : ""}${ls.glossary.trim() ? `NAMES AND PRONUNCIATION (from the owner):\n${ls.glossary.trim()}\n\n` : ""}LODGE FACTS:
Name: ${property.name}
Location: ${property.location}
About: ${property.description}
Directions: ${property.directions}${property.map_link ? `\nMap pin (sent with directions by text_guest_details and in booking texts): ${property.map_link}` : ""}
Check-in from ${property.checkin_time}, check-out by ${property.checkout_time}.

${rulesForPrompt(property)}

ROOM TYPES:
${rooms}

FREQUENT QUESTIONS:
${qa}

CALENDAR (timezone ${config.timezone}):
${dateContext()}`;
}

/** The first words of a call, in the lodge's first two languages (primary first). */
export function greeting(property: Property, kind: GreetingKind = property.forwarding_enabled ? "forwarded" : "standard", onlyLang?: string): string {
  const ls = langSettings(property);
  const langs = onlyLang ? [onlyLang] : orderedLanguages(ls).slice(0, 2);
  const vars = { lodge: property.name, owner: property.owner_name || "the owner" };
  const one = (lang: string, full: boolean) => {
    if (kind === "standard" && ls.greetings[lang]) return ls.greetings[lang]!;
    if (!full) return `${phrase(lang, "greeting.short", vars)} ${phrase(lang, "help", vars)}`;
    return phrase(lang, `greeting.${kind}`, vars);
  };
  const [a, b] = langs;
  // Standard greetings stay short: the second language only adds "hello, how can I help".
  return [one(a!, true), b ? one(b, kind !== "standard" || !!ls.greetings[b]) : ""].filter(Boolean).join(" ");
}

/** Instruction for the realtime model's first words. */
export function greetingInstruction(property: Property, kind: GreetingKind): string {
  const langs = orderedLanguages(langSettings(property)).slice(0, 2).map(languageName);
  return `[Phone call connected. Greet the caller warmly and briefly in ${langs.join(" and ")}, along these lines: "${greeting(property, kind)}"]`;
}

function languageSection(langs: string[], country: string): string {
  const names = langs.map(languageName);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  return `LANGUAGE: This desk speaks ${list}. Start in ${names[0]}. Always answer in the language the guest is speaking, from that list, and switch with them if they switch. Guests in ${country} often mix languages (for example Kinyarwanda or Swahili with English words): answer in their main language and keep the mixed-in words if they help. If they speak a language not on the list, answer in ${names[0]}${names[1] ? ` or ${names[1]}` : ""} and say which languages you can help in. A [System note] may tell you which language to use: follow it. Never pretend to understand: if unsure what was said, ask them to repeat, in their language. Booking tools always take English values and ISO dates (YYYY-MM-DD), whatever language you speak.`;
}

const NUMBER_RULES: Record<string, (currency: string) => string> = {
  en: (c) => `English: "four thousand five hundred ${c === "KES" ? "shillings" : c === "RWF" ? "Rwandan francs" : c}", "Friday the twenty-eighth of November".`,
  sw: () => `Swahili: "shilingi elfu nne mia tano", "Ijumaa tarehe ishirini na nane Novemba". Swahili time counts from 6am ("saa nane mchana" = 2pm): say the time both ways if it matters.`,
  rw: (c) =>
    `Kinyarwanda: say money in words, e.g. "amafaranga ibihumbi mirongo itanu" for 50,000 ${c}; days "ku wa mbere … ku wa gatanu, ku wa gatandatu, ku cyumweru"; months Mutarama, Gashyantare, Werurwe, Mata, Gicurasi, Kamena, Nyakanga, Kanama, Nzeri, Ukwakira, Ugushyingo, Ukuboza. Rwandan time counts from 6am like Swahili ("saa munani" = 2pm): add the 24-hour time if it matters. Use the polite plural (mwe) with guests.`,
  fr: () => `French: "quatre mille cinq cents", "vendredi vingt-huit novembre", times like "quatorze heures". Use "vous".`,
};

function speakingNumbers(langs: string[], currency: string): string {
  return `SPEAKING NUMBERS (prices are in ${currency}):\n${langs.map((l) => `- ${NUMBER_RULES[l]?.(currency) ?? `${languageName(l)}: say numbers, dates and prices as words.`}`).join("\n")}`;
}
