// Tools the receptionist agent can call. Each one is a thin, validated wrapper over the booking engine,
// so the model can only do what a careful front-desk clerk could do.
import {
  setBookingLanguage,
  BookingError,
  bookingsForPhone,
  cancelBooking,
  changeBooking,
  checkAvailability,
  createHold,
  getBookingByRef,
  type RoomAvailability,
} from "../booking";
import type { Booking, Property } from "../db";
import { calls, roomTypes } from "../repo";
import { prefersWhatsapp, whatsappButtonsReady } from "../channels/whatsapp";
import { connectedMoney, MONEY_NAME, operatorOf } from "../payments/mobilemoney";
import { depositAppName, depositMethod, isAutoDeposit, describeBooking, finalizeBooking, notifyCancel, notifyChange, requestDeposit, smsLanguage } from "../flows";
import { sendGuestText } from "../channels/guest";
import { phrase } from "../lang/phrases";
import { lodgeMarket } from "../lang/settings";

/** What to tell the guest about the deposit after confirming (tools and the keypad flow). */
export function depositNote(b: Booking, p: Property): string {
  const m = depositMethod(b, p);
  const onWhatsapp = prefersWhatsapp(p.id, b.guest_phone);
  const buttons = onWhatsapp && whatsappButtonsReady(p.id);
  if ((m === "irembopay" && !operatorOf(b.guest_phone, p.country)) || (b.pay_link && b.mpesa_checkout_id?.startsWith("irembolink:")))
    return `A payment link for the ${money(b.deposit, p.currency)} deposit is on its way to ${b.guest_phone}${onWhatsapp ? " on WhatsApp" : " by SMS"}: they can pay by card, mobile money or bank transfer.`;
  if (isAutoDeposit(m))
    return (
      `A ${depositAppName(m, p, b.guest_phone)} payment request for ${money(b.deposit, p.currency)} has been sent to ${b.guest_phone}; they approve it with their PIN. ` +
      (onWhatsapp
        ? `The confirmation is on its way to their WhatsApp${buttons ? ", with buttons to resend the request or pay from another number" : ""}.`
        : "An SMS confirmation is on its way.")
    );
  if (m === "manual" && buttons && connectedMoney(p).length)
    return `A WhatsApp message is on its way with buttons to pay the ${money(b.deposit, p.currency)} deposit by ${connectedMoney(p).map((k) => MONEY_NAME[k]).join(" or ")} from any number on that network.`;
  const by = onWhatsapp ? "A WhatsApp confirmation" : "An SMS confirmation";
  if (m === "manual") return `${by} is on its way with how to pay the ${money(b.deposit, p.currency)} deposit by ${lodgeMarket(p).mobileMoney}. There is no automatic payment prompt.`;
  return `${by} is on its way.`;
}
import { money, normalizePhone, prettyDate } from "../lib/util";
import type { FunctionDeclaration } from "./gemini";

export type Channel = "phone" | "realtime" | "web" | "whatsapp";

export interface AgentContext {
  property: Property;
  sessionId: string;
  callerPhone: string;
  channel: Channel;
  /** Extra situation for the prompt, e.g. "you are returning a missed call". */
  callContext?: string;
  /** Set when a hold is waiting for the guest's confirmation. */
  pendingBookingId?: number;
  /** Language the guest is speaking right now (ISO code), for their booking texts. */
  lang?: string;
  /** Set by tools to tell the voice layer what to do after speaking. */
  action?: { type: "confirm"; bookingId: number } | { type: "transfer"; reason: string } | { type: "hangup" };
}

const S = (description: string) => ({ type: "STRING", description });
const I = (description: string) => ({ type: "INTEGER", description });

export const toolDeclarations = (channel: Channel): FunctionDeclaration[] => {
  const tools: FunctionDeclaration[] = [
    {
      name: "check_availability",
      description:
        "Check which room types are free for a stay and their prices. Always call this before quoting availability or prices for specific dates.",
      parameters: {
        type: "OBJECT",
        properties: {
          check_in: S("Arrival date, YYYY-MM-DD"),
          check_out: S("Departure date, YYYY-MM-DD (the morning they leave)"),
          guests: I("Number of guests, default 2"),
        },
        required: ["check_in", "check_out"],
      },
    },
    {
      name: "hold_booking",
      description:
        "Place a temporary hold on a room once the guest has chosen a room type and dates and given their name. " +
        (channel === "phone"
          ? "After this succeeds, read back the summary; the phone system will then ask the guest to press 1 to confirm."
          : "After this succeeds, read back the summary and ask the guest to confirm; only then call confirm_booking."),
      parameters: {
        type: "OBJECT",
        properties: {
          room_type_id: I("room_type_id from check_availability"),
          check_in: S("YYYY-MM-DD"),
          check_out: S("YYYY-MM-DD"),
          guests: I("Number of guests"),
          rooms: I("Number of rooms of this type, default 1"),
          guest_name: S("Guest's full name as they said it"),
          guest_phone: S("Only if the guest wants a different number than the one they are calling from"),
          notes: S("Special requests, e.g. late arrival, dietary needs"),
        },
        required: ["room_type_id", "check_in", "check_out", "guest_name"],
      },
    },
    {
      name: "find_my_booking",
      description: "Look up the caller's existing bookings, by reference (e.g. SD-7K3Q) or by the number they are calling from.",
      parameters: { type: "OBJECT", properties: { reference: S("Booking reference if the guest has one") } },
    },
    {
      name: "change_booking",
      description: "Change dates, room type or guest count of an existing booking after the guest has agreed to the new details.",
      parameters: {
        type: "OBJECT",
        properties: {
          reference: S("Booking reference"),
          new_check_in: S("YYYY-MM-DD"),
          new_check_out: S("YYYY-MM-DD"),
          new_room_type_id: I("room_type_id"),
          guests: I("New number of guests"),
        },
        required: ["reference"],
      },
    },
    {
      name: "cancel_booking",
      description: "Cancel an existing booking after the guest has clearly asked to cancel it. Mention the cancellation policy first.",
      parameters: {
        type: "OBJECT",
        properties: { reference: S("Booking reference"), reason: S("Reason given by the guest") },
        required: ["reference"],
      },
    },
    {
      name: "resend_payment_request",
      description: "Send the mobile-money deposit request (M-Pesa, MTN MoMo or Airtel Money) again for a confirmed booking whose deposit is unpaid.",
      parameters: { type: "OBJECT", properties: { reference: S("Booking reference") }, required: ["reference"] },
    },
    {
      name: "transfer_to_owner",
      description:
        "Hand the guest to the lodge owner. Use for complaints, group or event bookings, discounts, emergencies, or anything you cannot handle.",
      parameters: { type: "OBJECT", properties: { reason: S("Short reason for the owner") }, required: ["reason"] },
    },
    {
      name: "end_call",
      description: "Use when the conversation is finished and you have said goodbye.",
      parameters: { type: "OBJECT", properties: {} },
    },
  ];
  tools.splice(2, 0, {
    name: "confirm_booking",
    description:
      channel === "phone"
        ? "Confirm a held booking. The phone system normally asks the guest to press 1; call this only if the guest instead clearly SAYS yes to the summary."
        : "Confirm a held booking ONLY after the guest has clearly said yes to the summary you read back.",
    parameters: { type: "OBJECT", properties: { booking_id: I("booking_id returned by hold_booking") }, required: ["booking_id"] },
  });
  return tools;
};

const roomLine = (r: RoomAvailability, currency: string) => ({
  room_type_id: r.room_type_id,
  name: r.name,
  sleeps: r.capacity,
  rooms_free: r.available_units,
  price_per_night: money(r.price_per_night, currency),
  total_for_stay_one_room: money(r.total_for_one_unit, currency),
  description: r.description,
});

function bookingView(b: Booking, property: Property) {
  return {
    booking_id: b.id,
    reference: b.ref,
    status: b.status,
    room: roomTypes.byId(b.room_type_id)?.name,
    check_in: `${b.check_in} (${prettyDate(b.check_in)})`,
    check_out: `${b.check_out} (${prettyDate(b.check_out)})`,
    nights: b.nights,
    guests: b.guests,
    total: money(b.total, property.currency),
    deposit: money(b.deposit, property.currency),
    deposit_status: b.payment_status,
    guest_name: b.guest_name,
  };
}

function findBooking(ctx: AgentContext, reference?: string): Booking {
  if (reference) {
    const b = getBookingByRef(reference);
    if (b && b.property_id === ctx.property.id) return b;
    throw new BookingError("not_found", `No booking found with reference ${reference}.`);
  }
  const mine = bookingsForPhone(ctx.property.id, ctx.callerPhone);
  if (mine.length === 1) return mine[0]!;
  if (!mine.length) throw new BookingError("not_found", "No upcoming booking under this phone number. Ask for the reference.");
  throw new BookingError("ambiguous", "Several bookings found; ask which one (by date or reference).");
}

export async function executeTool(name: string, args: Record<string, any>, ctx: AgentContext): Promise<Record<string, unknown>> {
  const p = ctx.property;
  try {
    switch (name) {
      case "check_availability": {
        const rooms = checkAvailability(p.id, args.check_in, args.check_out, Number(args.guests ?? 2));
        return rooms.length
          ? { available: true, check_in: prettyDate(args.check_in), check_out: prettyDate(args.check_out), rooms: rooms.map((r) => roomLine(r, p.currency)) }
          : { available: false, message: "Fully booked for those dates. Offer to check other dates." };
      }
      case "hold_booking": {
        const phone = normalizePhone(args.guest_phone, lodgeMarket(p).dial) || ctx.callerPhone;
        const call = calls.bySession(ctx.sessionId);
        const b = createHold({
          propertyId: p.id,
          roomTypeId: Number(args.room_type_id),
          guestName: String(args.guest_name ?? ""),
          guestPhone: phone,
          checkIn: args.check_in,
          checkOut: args.check_out,
          guests: Number(args.guests ?? 1),
          units: Number(args.rooms ?? 1),
          notes: args.notes ? String(args.notes) : "",
          source: ctx.channel === "web" ? "web-console" : ctx.channel === "whatsapp" ? "whatsapp" : "phone",
          callId: call?.id ?? null,
          depositPercent: p.deposit_percent,
        });
        ctx.pendingBookingId = b.id;
        if (ctx.lang) setBookingLanguage(b.id, ctx.lang);
        if (call) calls.linkBooking(ctx.sessionId, b.id);
        if (ctx.channel === "phone") ctx.action = { type: "confirm", bookingId: b.id };
        return {
          held: true,
          ...bookingView(b, p),
          summary_to_read_back: describeBooking(b, p),
          next_step:
            ctx.channel === "phone"
              ? "Read the summary back briefly. Then say they will be asked to press 1 to confirm or 2 to change."
              : "Read the summary back and ask the guest to confirm.",
        };
      }
      case "confirm_booking": {
        const id = Number(args.booking_id ?? ctx.pendingBookingId);
        const b = await finalizeBooking(id);
        ctx.pendingBookingId = undefined;
        return {
          confirmed: true,
          ...bookingView(b, p),
          deposit_note: depositNote(b, p),
        };
      }
      case "find_my_booking": {
        if (args.reference) return { bookings: [bookingView(findBooking(ctx, args.reference), p)] };
        const mine = bookingsForPhone(p.id, ctx.callerPhone);
        return mine.length ? { bookings: mine.map((b) => bookingView(b, p)) } : { bookings: [], message: "No upcoming bookings for this number." };
      }
      case "change_booking": {
        const b = findBooking(ctx, args.reference);
        const changed = changeBooking(b.id, {
          checkIn: args.new_check_in || undefined,
          checkOut: args.new_check_out || undefined,
          roomTypeId: args.new_room_type_id ? Number(args.new_room_type_id) : undefined,
          guests: args.guests ? Number(args.guests) : undefined,
        });
        await notifyChange(changed, b);
        return { changed: true, ...bookingView(changed, p) };
      }
      case "cancel_booking": {
        const b = findBooking(ctx, args.reference);
        const cancelled = cancelBooking(b.id, String(args.reason ?? ""));
        await notifyCancel(cancelled);
        return { cancelled: true, reference: cancelled.ref };
      }
      case "resend_payment_request": {
        const b = findBooking(ctx, args.reference);
        if (b.payment_status === "paid" || b.payment_status === "demo_paid") return { already_paid: true };
        const how = depositMethod(b, p);
        if (!isAutoDeposit(how))
          return { sent: false, note: `This lodge can't send a payment request to ${b.guest_phone}. Tell the guest the owner will text them how to pay by ${depositAppName(how, p)}.` };
        const asked = await requestDeposit(b);
        if (asked.link) {
          const lang = smsLanguage(b, p);
          await sendGuestText(b.guest_phone, phrase(lang, "sms.deposit_link", { deposit: money(b.deposit, p.currency), pay_link: asked.link }), p.id, "payment");
        }
        return asked.linkOnly
          ? { sent: true, amount: money(b.deposit, p.currency), phone: b.guest_phone, note: "A payment link was texted to the guest: card, mobile money or bank." }
          : { sent: true, amount: money(b.deposit, p.currency), phone: b.guest_phone, app: depositAppName(how, p, b.guest_phone) };
      }
      case "transfer_to_owner": {
        ctx.action = { type: "transfer", reason: String(args.reason ?? "") };
        return p.forwarding_enabled || ctx.channel !== "phone"
          ? { message_sent: true, note: "Tell the guest the owner has their message and will call back shortly." }
          : { transferring: true, note: "Tell the guest you are connecting them to the owner now." };
      }
      case "end_call": {
        ctx.action = { type: "hangup" };
        return { ok: true };
      }
      default:
        return { error: `Unknown tool ${name}` };
    }
  } catch (err) {
    if (err instanceof BookingError) return { error: err.message, code: err.code };
    console.error("tool error", name, err);
    return { error: "Something went wrong on our side. Apologise and offer to have the owner call back." };
  }
}
