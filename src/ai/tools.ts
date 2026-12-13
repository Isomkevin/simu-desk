// Tools the receptionist agent can call. Each one is a thin, validated wrapper over the booking engine,
// so the model can only do what a careful front-desk clerk could do.
import { asTest, inTest } from "../lib/testscope";
import {
  setBookingLanguage,
  BookingError,
  bookingsForPhone,
  cancelBooking,
  changeBooking,
  checkAvailability,
  createHold,
  getBooking,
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
import { approvals, cancellationPolicy, directionsForText, fresh, needsOwner } from "../rules";
import { cancelNow, requestBooking, requestCallback, requestCancel, requestChange, type TaskSource } from "../tasks";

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
  /** Lodge staff are giving the instructions (Co-Pilot), not a caller: no identity checks on bookings. */
  staff?: boolean;
  /** Set by tools to tell the voice layer what to do after speaking. */
  action?: { type: "confirm"; bookingId: number } | { type: "transfer"; reason: string } | { type: "hangup" };
}

const S = (description: string) => ({ type: "STRING", description });
const NAME = {
  type: "STRING",
  description: "Only when the tool asked for it: the full name the booking is under, as the caller says it (a booking made from another number needs it)",
};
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
      parameters: { type: "OBJECT", properties: { reference: S("Booking reference if the guest has one"), name_on_booking: NAME } },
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
          name_on_booking: NAME,
        },
        required: ["reference"],
      },
    },
    {
      name: "cancel_booking",
      description:
        "Cancel an existing booking. First tell the guest the cancellation policy (from the lodge's FAQs) and ask them to confirm; call with confirmed=true only after they clearly say yes. Without it nothing is cancelled.",
      parameters: {
        type: "OBJECT",
        properties: {
          reference: S("Booking reference"),
          reason: S("Reason given by the guest"),
          confirmed: { type: "BOOLEAN", description: "true only once the guest has heard the policy and clearly said yes, cancel it" },
          name_on_booking: NAME,
        },
        required: ["reference"],
      },
    },
    {
      name: "resend_payment_request",
      description: "Send the mobile-money deposit request (M-Pesa, MTN MoMo or Airtel Money) again for a confirmed booking whose deposit is unpaid.",
      parameters: { type: "OBJECT", properties: { reference: S("Booking reference"), name_on_booking: NAME }, required: ["reference"] },
    },
    {
      name: "text_guest_details",
      description:
        "Text the guest something they asked to have in writing: directions to the lodge, or the details of their booking. Sent to the number they're calling from (or the booking's number).",
      parameters: {
        type: "OBJECT",
        properties: {
          what: { type: "STRING", enum: ["directions", "booking"], description: "directions, or booking (needs the reference or their only booking)" },
          reference: S("Booking reference, for what=booking"),
          name_on_booking: NAME,
        },
        required: ["what"],
      },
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

/** Same number, ignoring formatting */
const samePhone = (a: string, b: string) => !!a && !!b && normalizePhone(a).replace(/\D/g, "").slice(-9) === normalizePhone(b).replace(/\D/g, "").slice(-9);

/** Does what the caller said match the name on the booking? Lenient: one matching name, allowing a typo or a mishearing. */
export function namesMatch(said: string, onBooking: string): boolean {
  const words = (x: string) => x.toLowerCase().normalize("NFKD").replace(/[^\p{L}\s]/gu, " ").split(/\s+/).filter((w) => w.length >= 3);
  const a = words(said);
  const b = words(onBooking);
  const close = (x: string, y: string) => {
    if (x === y) return true;
    if (Math.abs(x.length - y.length) > 1) return false;
    // At most one letter different (an edit distance of 1)
    let i = 0;
    let j = 0;
    let edits = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) {
        i++;
        j++;
        continue;
      }
      if (++edits > 1) return false;
      if (x.length > y.length) i++;
      else if (y.length > x.length) j++;
      else {
        i++;
        j++;
      }
    }
    return edits + (x.length - i) + (y.length - j) <= 1;
  };
  return a.some((x) => b.some((y) => close(x, y)));
}

/**
 * The booking a caller means. By reference, a booking made from another number is only theirs if they can say the
 * name it's under: a reference alone (it's on texts, receipts, screenshots) doesn't let anyone read or change it.
 * Lodge staff (Co-Pilot) aren't asked.
 */
function findBooking(ctx: AgentContext, reference?: string, nameOnBooking?: string): Booking {
  if (reference) {
    const b = getBookingByRef(reference);
    if (!b || b.property_id !== ctx.property.id) throw new BookingError("not_found", `No booking found with reference ${reference}.`);
    if (!ctx.staff && !samePhone(b.guest_phone, ctx.callerPhone)) {
      if (!nameOnBooking?.trim())
        throw new BookingError(
          "verify_name",
          "That booking was made from a different phone number. Before sharing or changing anything, ask the caller for the full name the booking is under, then call this again with name_on_booking.",
        );
      if (!namesMatch(nameOnBooking, b.guest_name))
        throw new BookingError(
          "name_mismatch",
          "That name doesn't match the booking. Don't share its details or change it. Offer to have the owner call them back.",
        );
    }
    return b;
  }
  const mine = bookingsForPhone(ctx.property.id, ctx.callerPhone);
  if (mine.length === 1) return mine[0]!;
  if (!mine.length) throw new BookingError("not_found", "No upcoming booking under this phone number. Ask for the reference.");
  throw new BookingError("ambiguous", "Several bookings found; ask which one (by date or reference).");
}

/** Where an owner to-do came from, for the dashboard (and so tests in "Try it out" are marked). */
function taskSource(ctx: AgentContext): TaskSource {
  if (ctx.staff) return "staff";
  if (ctx.sessionId.startsWith("web-")) return "test";
  return ctx.channel;
}

export async function executeTool(name: string, args: Record<string, any>, ctx: AgentContext): Promise<Record<string, unknown>> {
  // On a Simulator test call, everything the tool makes is a test (src/lib/testscope.ts).
  if (!inTest() && calls.isTest(ctx.sessionId)) return asTest(true, () => executeTool(name, args, ctx));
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
        // Only a hold placed on this call (or this conversation) can be confirmed here
        const held = getBooking(id);
        const call = calls.bySession(ctx.sessionId);
        if (!held || held.property_id !== p.id || (id !== ctx.pendingBookingId && (!call || held.call_id !== call.id)))
          return { error: "There's no hold with that booking_id on this call. Check availability and hold the room first.", code: "not_this_call" };
        if (held.status === "confirmed") return { already_confirmed: true, ...bookingView(held, p) };
        if (!ctx.staff && needsOwner(p, "book")) {
          const { booking } = await requestBooking(id, taskSource(ctx), ctx.sessionId);
          ctx.pendingBookingId = undefined;
          return {
            confirmed: false,
            awaiting_owner_approval: true,
            ...bookingView(booking, p),
            note: `The room is reserved for them. ${p.owner_name || "The owner"} confirms new bookings personally and will text the guest shortly; no payment is needed until then. Tell the guest exactly that, and the reference.`,
          };
        }
        const b = await finalizeBooking(id);
        ctx.pendingBookingId = undefined;
        return {
          confirmed: true,
          ...bookingView(b, p),
          deposit_note: depositNote(b, p),
        };
      }
      case "find_my_booking": {
        if (args.reference) return { bookings: [bookingView(findBooking(ctx, args.reference, args.name_on_booking), p)] };
        const mine = bookingsForPhone(p.id, ctx.callerPhone);
        return mine.length ? { bookings: mine.map((b) => bookingView(b, p)) } : { bookings: [], message: "No upcoming bookings for this number." };
      }
      case "change_booking": {
        const b = findBooking(ctx, args.reference, args.name_on_booking);
        const change = {
          checkIn: args.new_check_in || undefined,
          checkOut: args.new_check_out || undefined,
          roomTypeId: args.new_room_type_id ? Number(args.new_room_type_id) : undefined,
          guests: args.guests ? Number(args.guests) : undefined,
        };
        if (!ctx.staff && needsOwner(p, "change")) {
          const { preview } = await requestChange(b, change, taskSource(ctx), ctx.sessionId);
          return {
            changed: false,
            change_requested: true,
            requested: bookingView(preview, p),
            note: `The new dates are free, but ${p.owner_name || "the owner"} approves changes personally and will text the guest. The booking stays as it was until then, and the new dates aren't held. Tell the guest exactly that.`,
          };
        }
        const changed = changeBooking(b.id, change);
        await notifyChange(changed, b);
        return { changed: true, ...bookingView(changed, p) };
      }
      case "cancel_booking": {
        const b = findBooking(ctx, args.reference, args.name_on_booking);
        if (b.status === "cancelled") return { already_cancelled: true, reference: b.ref };
        const now = fresh(p);
        const rules = approvals(now);
        const policy = cancellationPolicy(now);
        const paid = b.payment_status === "paid" || b.payment_status === "demo_paid";
        if (args.confirmed !== true && args.confirmed !== "true")
          return {
            cancelled: false,
            needs_confirmation: true,
            booking: bookingView(b, p),
            cancellation_policy: policy || "No written policy. Don't make one up.",
            deposit_paid: paid ? money(b.deposit, p.currency) : "none",
            refunds:
              rules.refund === "policy"
                ? "Tell the guest what the policy says they get back. The owner sends any refund; never say it has been sent."
                : "Promise no refund. Say the owner decides refunds and will be in touch.",
            next_step: `Tell the guest the cancellation policy and ask them to confirm. Only if they clearly say yes, call cancel_booking again with confirmed=true.${!ctx.staff && rules.cancel === "owner" ? " Cancellations need the owner's OK, so it will be a request, not done on the spot." : ""}`,
          };
        if (!ctx.staff && rules.cancel === "owner") {
          await requestCancel(b, String(args.reason ?? ""), taskSource(ctx), ctx.sessionId);
          return {
            cancelled: false,
            cancel_requested: true,
            reference: b.ref,
            note: `${p.owner_name || "The owner"} approves cancellations personally and will text the guest. The booking stands until then. Tell the guest exactly that.`,
          };
        }
        const cancelled = await cancelNow(b, String(args.reason ?? ""), taskSource(ctx), ctx.sessionId);
        return { cancelled: true, reference: cancelled.ref, ...(paid ? { refund: "The deposit refund is on the owner's list. Don't say it has been sent." } : {}) };
      }
      case "resend_payment_request": {
        const b = findBooking(ctx, args.reference, args.name_on_booking);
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
      case "text_guest_details": {
        const lang = ctx.lang || "en";
        if (args.what === "booking") {
          const b = findBooking(ctx, args.reference, args.name_on_booking);
          const v = {
            lodge: p.name,
            ref: b.ref,
            room: roomTypes.byId(b.room_type_id)?.name ?? "Room",
            in: prettyDate(b.check_in),
            out: prettyDate(b.check_out),
            n: b.nights,
            guests: b.guests,
            total: money(b.total, p.currency),
            checkin: p.checkin_time,
            directions: directionsForText(fresh(p), 300),
          };
          const text = [phrase(lang, "sms.confirmed", v), v.directions ? phrase(lang, "sms.checkin", v) : ""].filter(Boolean).join(" ");
          await sendGuestText(b.guest_phone, text, p.id, "guest-details");
          return { sent: true, to: b.guest_phone, what: "booking details" };
        }
        const directions = directionsForText(fresh(p), 300);
        if (!directions) return { sent: false, note: "The lodge hasn't added directions or a map pin yet. Describe the way from the FAQs if you can, or offer to have the owner text them." };
        if (!ctx.callerPhone) return { sent: false, note: "There's no number to text. Ask which number to send it to." };
        const text = `${p.name}: ${phrase(lang, "sms.checkin", { checkin: p.checkin_time, directions })}`;
        await sendGuestText(ctx.callerPhone, text, p.id, "guest-details");
        return { sent: true, to: ctx.callerPhone, what: "directions", map_pin: fresh(p).map_link ? "included" : "none" };
      }
      case "transfer_to_owner": {
        const reason = String(args.reason ?? "");
        const now = fresh(p);
        ctx.action = { type: "transfer", reason };
        // Only a call on the lodge's number (step-by-step line) can be put straight through. The owner's phone must
        // not forward back here, or the call would loop.
        const putThrough = !!now.owner_phone && !now.forwarding_enabled && ctx.channel === "phone" && !ctx.staff;
        const mine = bookingsForPhone(p.id, ctx.callerPhone)[0];
        // Every ask lands on the owner's to-do list; the text goes out unless the call is being put through (the
        // owner then gets a text only if they miss it) or WhatsApp sends its own translated alert.
        await requestCallback(now, {
          phone: ctx.callerPhone,
          name: mine?.guest_name,
          reason: reason || "asked to speak to the owner",
          source: taskSource(ctx),
          sessionId: ctx.sessionId,
          bookingId: mine?.id ?? null,
          quiet: putThrough || ctx.channel === "whatsapp",
        });
        if (!now.owner_phone)
          return { message_taken: true, note: "The owner can't be reached by phone right now. Tell the guest you've noted their request and the lodge will get back to them." };
        return putThrough
          ? { transferring: true, note: "Tell the guest you are connecting them to the owner now." }
          : { message_sent: true, note: "Tell the guest the owner has their message and will call back shortly." };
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
