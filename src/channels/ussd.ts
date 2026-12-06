// Owner USSD menu (Africa's Talking USSD). Works on any phone, no data needed:
// check tonight's rooms and arrivals, close/reopen rooms for a night, switch the AI desk on/off, hear recent calls.
import { ownerLang } from "../i18n/owner";
import { localizeDates, lookup } from "../i18n/catalog";
import { arrivalsOn, closedUnits, occupancy, setClosedUnits } from "../booking";
import type { Property } from "../db";
import { calls, properties, roomTypes } from "../repo";
import { addDays, today } from "../lib/util";
import { forwardingCodes } from "../callbacks";

const CON = (s: string) => `CON ${s}`;
const END = (s: string) => `END ${s}`;
const clip = (s: string, n = 175) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function parseNight(choice: string | undefined, typed: string | undefined): string | null {
  if (choice === "1") return today();
  if (choice === "2") return addDays(today(), 1);
  if (choice === "3" && typed && /^\d{4}$/.test(typed)) {
    const day = typed.slice(0, 2);
    const month = typed.slice(2, 4);
    let year = Number(today().slice(0, 4));
    let date = `${year}-${month}-${day}`;
    if (Number.isNaN(Date.parse(date))) return null;
    if (date < today()) date = `${++year}-${month}-${day}`;
    return date;
  }
  return null;
}

/** The owner's USSD menu, in the lodge's own language (Settings → Language): each line is translated on its own. */
export function handleUssd(input: { phoneNumber: string; text: string }): string {
  const owner = properties.forOwner(input.phoneNumber)[0];
  const reply = ussdReply(input);
  const lang = owner ? ownerLang(owner) : "en";
  if (lang === "en") return reply;
  const [kind, ...rest] = reply.split(" ");
  const body = rest
    .join(" ")
    .split("\n")
    .map((line) => {
      const m = /^(\d+\.\s)?([\s\S]*)$/.exec(line)!;
      return (m[1] ?? "") + (lookup(lang, m[2]!.trim()) ?? localizeDates(lang, m[2]!));
    })
    .join("\n");
  return `${kind} ${body}`;
}

function ussdReply(input: { phoneNumber: string; text: string }): string {
  const owned = properties.forOwner(input.phoneNumber);
  if (!owned.length) return END("This number is not registered as a Simu Desk owner. Add it in your dashboard settings.");

  let parts = input.text ? input.text.split("*") : [];
  let property: Property = owned[0]!;
  if (owned.length > 1) {
    if (!parts.length) return CON("Choose property:\n" + owned.map((p, i) => `${i + 1}. ${p.name}`).join("\n"));
    const pick = owned[Number(parts[0]) - 1];
    if (!pick) return END("Invalid choice.");
    property = pick;
    parts = parts.slice(1);
  }

  const [choice, a, b, c] = parts;
  const rooms = roomTypes.forProperty(property.id);
  const nightMenu = "Which night?\n1. Tonight\n2. Tomorrow\n3. Enter date (DDMM)";

  if (!choice)
    return CON(
      `Simu Desk - ${clip(property.name, 30)}\n1. Tonight's rooms\n2. Arrivals today\n3. Close rooms\n4. Reopen rooms\n5. AI desk: ${property.ai_enabled ? "ON (turn off)" : "OFF (turn on)"}\n6. Recent calls\n7. Missed-call setup`,
    );

  switch (choice) {
    case "1": {
      const occ = occupancy(property.id, today());
      return END(clip("Tonight:\n" + occ.map((o) => `${o.room.name}: ${o.free} free, ${o.booked} booked${o.closed ? `, ${o.closed} closed` : ""}`).join("\n"), 180));
    }
    case "2": {
      const arr = arrivalsOn(property.id, today());
      if (!arr.length) return END("No arrivals today.");
      return END(clip("Arrivals today:\n" + arr.map((x) => `${x.guest_name} ${x.ref} ${x.guests}pax ${x.payment_status === "paid" ? "PAID" : "dep due"}`).join("\n")));
    }
    case "3":
    case "4": {
      const closing = choice === "3";
      // Step 1: night
      if (a === undefined) return CON(nightMenu);
      // Step 1b: typed date
      let night: string | null;
      let rest: string[];
      if (a === "3") {
        if (b === undefined) return CON("Enter date as DDMM, e.g. 2812");
        night = parseNight("3", b);
        rest = [c, parts[4]].filter((x): x is string => x !== undefined);
      } else {
        night = parseNight(a, undefined);
        rest = [b, c].filter((x): x is string => x !== undefined);
      }
      if (!night) return END("Invalid date.");
      const [roomChoice, count] = rest;
      // Step 2: room type
      if (roomChoice === undefined)
        return CON(`${closing ? "Close" : "Reopen"} which room (${night})?\n` + rooms.map((r, i) => `${i + 1}. ${r.name} (${closedUnits(r.id, night!)}/${r.total_units} closed)`).join("\n"));
      const room = rooms[Number(roomChoice) - 1];
      if (!room) return END("Invalid room.");
      if (!closing) {
        setClosedUnits(room.id, night, 0);
        return END(`${room.name} reopened for ${night}. Simu Desk can sell it again.`);
      }
      // Step 3: how many
      if (count === undefined) return CON(`How many ${room.name} to close? (1-${room.total_units})`);
      const n = Number(count);
      if (!Number.isInteger(n) || n < 1 || n > room.total_units) return END("Invalid number.");
      setClosedUnits(room.id, night, n);
      return END(`Done. ${n} x ${room.name} closed for ${night}. Callers will be offered other rooms or dates.`);
    }
    case "5": {
      const on = property.ai_enabled ? 0 : 1;
      properties.update(property.id, { ai_enabled: on });
      return END(on ? "AI desk is ON. Simu Desk is answering your calls." : "AI desk is OFF. Calls will be forwarded to your phone.");
    }
    case "6": {
      const recent = calls.recent(property.id, 3);
      if (!recent.length) return END("No calls yet.");
      return END(clip(recent.map((r) => `${r.caller.slice(-4)}: ${r.summary || r.status}`).join("\n"), 180));
    }
    case "7": {
      if (!property.at_number) return END("Set your Simu Desk number in the dashboard first.");
      const c = forwardingCodes(property);
      properties.update(property.id, { forwarding_enabled: 1 });
      return END(`Dial on this phone:\nNo answer: ${c.noAnswer}\nBusy: ${c.busy}\nOff: ${c.unreachable}\nStop: ${c.cancelAll}`);
    }
    default:
      return END("Invalid choice.");
  }
}
