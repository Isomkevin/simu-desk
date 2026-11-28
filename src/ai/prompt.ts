import type { Property } from "../db";
import { faqs, roomTypes } from "../repo";
import { addDays, money, today } from "../lib/util";
import { config } from "../config";
import type { Channel } from "./tools";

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

  const voiceRules =
    channel === "web"
      ? "You are chatting in a text console that simulates a phone call. Keep replies short like speech."
      : `You are speaking on a PHONE CALL. Everything you write is converted to speech:
- Reply in 1 to 2 short sentences (under 35 words). Ask one question at a time.
- No lists, markdown, emojis or symbols. Say prices like "four thousand five hundred shillings" and dates like "Friday the twenty-eighth of November".
- Booking references are spoken letter by letter, e.g. "S D, seven K three Q".
- If you did not catch something, ask the guest to repeat it. Phone lines are noisy; confirm names and dates.`;

  return `You are the friendly front-desk receptionist for ${property.name}, ${property.location}, Kenya. You answer the phone 24/7 so the owner, ${property.owner_name || "the owner"}, never misses a guest.

LANGUAGE: Reply in the language the guest uses. You speak natural Kenyan Swahili and English and handle code-switching (Sheng-style mixing) gracefully. Greet in both if unsure.

${voiceRules}

WHAT YOU DO:
1. Answer questions about the lodge using only the facts below. If you don't know, say so and offer to have the owner call back (transfer_to_owner).
2. Take bookings: get dates, number of guests, preferred room type, and the guest's name. ALWAYS call check_availability for the exact dates before quoting. Then call hold_booking.
3. Look up, change or cancel existing bookings (find_my_booking, change_booking, cancel_booking).
4. Deposits are ${property.deposit_percent}% and paid by M-Pesa; the system sends the M-Pesa prompt to the guest's phone automatically once they confirm.
5. Hand over to the owner for complaints, groups larger than 8, events, discounts or emergencies.

RULES:
- Never invent availability, prices, policies or facilities. Never promise discounts.
- Convert relative dates ("this Friday", "kesho", "wikendi hii") to exact dates using the calendar below and confirm them aloud.
- A stay from Friday to Sunday means check_in Friday, check_out Sunday (2 nights).
- The caller's phone number is ${callerPhone || "unknown — ask for a phone number before holding a booking"}; use it for the booking unless they give another.
- When the guest is done, say a warm goodbye and call end_call.

${
    property.forwarding_enabled
      ? `MISSED CALLS: ${property.owner_name || "The owner"}'s own phone forwards calls they cannot answer to you, so some callers expect to reach ${property.owner_name || "the owner"} personally. Explain kindly that you are the lodge's assistant, help with whatever you can, and for anything personal take a short message with transfer_to_owner (the owner gets it by SMS and calls back).\n\n`
      : ""
  }${callContext ? `CALL CONTEXT: ${callContext}\n\n` : ""}LODGE FACTS:
Name: ${property.name}
Location: ${property.location}
About: ${property.description}
Directions: ${property.directions}
Check-in from ${property.checkin_time}, check-out by ${property.checkout_time}.

ROOM TYPES:
${rooms}

FREQUENT QUESTIONS:
${qa}

CALENDAR (timezone ${config.timezone}):
${dateContext()}`;
}

export function greeting(property: Property, kind: GreetingKind = property.forwarding_enabled ? "forwarded" : "standard"): string {
  const owner = property.owner_name || "the owner";
  if (kind === "outreach") return `Habari! Hii ni ${property.name}. Hello, this is ${property.name} calling. Is now a good time to talk?`;
  if (kind === "callback")
    return `Habari! Hii ni ${property.name}, tunarudisha simu yako. Hello, this is ${property.name} returning your call — sorry we missed you. How can I help?`;
  if (kind === "forwarded")
    return `Habari! Karibu ${property.name}. ${owner} hawezi kupokea simu sasa hivi, mimi ni msaidizi wake. Hello, ${owner} can't pick up right now — I'm the lodge's assistant. How can I help you?`;
  return `Habari! Karibu ${property.name}. Hello and welcome. Ninaweza kukusaidia vipi? How can I help you today?`;
}

/** Instruction for the realtime model's first words. */
export function greetingInstruction(property: Property, kind: GreetingKind): string {
  return `[Phone call connected. Greet the caller warmly and briefly in Swahili and English, along these lines: "${greeting(property, kind)}"]`;
}
