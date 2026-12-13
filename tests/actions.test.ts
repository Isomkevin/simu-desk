// Words into actions: the receptionist's booking tools (who may see, change, confirm or cancel a booking; texting
// details), taps on the Live call screens after the call ends, and Co-Pilot acting for staff.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { calls, properties, roomTypes } from "../src/repo";
import { addDays, today } from "../src/lib/util";
import { executeTool, namesMatch, type AgentContext } from "../src/ai/tools";
import { createBurnCall } from "../src/burn/hub";
import { startCopilot } from "../src/burn/copilot";
import { setModelCaller } from "../src/ai/agent";
import { ownerTasks } from "../src/tasks";
import { app } from "../src/app";

let pid: number;
let n = 0;
beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterEach(() => setModelCaller(null));

/** A caller's conversation: its own session and call record */
const ctx = (callerPhone: string, extra: Partial<AgentContext> = {}): AgentContext => {
  const sessionId = `t-${++n}`;
  calls.start(sessionId, pid, callerPhone, "africastalking", "agent");
  return { property: properties.byId(pid)!, sessionId, callerPhone, channel: "realtime", lang: "en", ...extra };
};
const room = () => roomTypes.forProperty(pid)[0]!.id;
const hold = (c: AgentContext, name = "Peter Kamau") =>
  executeTool("hold_booking", { room_type_id: room(), check_in: addDays(today(), 5), check_out: addDays(today(), 7), guests: 1, guest_name: name }, c) as Promise<any>;
const texts = () => (db.query("SELECT COUNT(*) AS n FROM messages").get() as { n: number }).n;

describe("confirming", () => {
  test("only a hold placed on this call; a second confirm sends nothing again", async () => {
    const peter = ctx("+254711000864");
    const h = await hold(peter);
    // Another caller (or a stray booking_id) can't confirm Peter's hold
    const other = ctx("+254799111222");
    expect(await executeTool("confirm_booking", { booking_id: h.booking_id }, other)).toMatchObject({ code: "not_this_call" });
    expect((db.query("SELECT status FROM bookings WHERE id = ?").get(h.booking_id) as any).status).toBe("held");
    expect(await executeTool("confirm_booking", { booking_id: h.booking_id }, peter)).toMatchObject({ confirmed: true });
    const sent = texts();
    expect(await executeTool("confirm_booking", { booking_id: h.booking_id }, peter)).toMatchObject({ already_confirmed: true });
    expect(texts()).toBe(sent);
  });
});

describe("a booking from another number", () => {
  const booked = async () => {
    const peter = ctx("+254711000864");
    const h = await hold(peter);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, peter);
    return h.reference as string;
  };

  test("needs the name it's under: none, wrong, then right (a mishearing allowed)", async () => {
    const ref = await booked();
    const stranger = ctx("+254799111222");
    expect(await executeTool("find_my_booking", { reference: ref }, stranger)).toMatchObject({ code: "verify_name" });
    expect(await executeTool("cancel_booking", { reference: ref, confirmed: true, name_on_booking: "Mary Wanjiru" }, stranger)).toMatchObject({ code: "name_mismatch" });
    expect((db.query("SELECT status FROM bookings WHERE ref = ?").get(ref) as any).status).toBe("confirmed");
    const found = (await executeTool("find_my_booking", { reference: ref, name_on_booking: "Peter Kamao" }, stranger)) as any;
    expect(found.bookings[0].reference).toBe(ref);
  });

  test("the guest's own number, and lodge staff, aren't asked", async () => {
    const ref = await booked();
    expect(((await executeTool("find_my_booking", { reference: ref }, ctx("0711 000 864"))) as any).bookings[0].reference).toBe(ref);
    expect(((await executeTool("find_my_booking", { reference: ref }, ctx("+254799111222", { staff: true }))) as any).bookings[0].reference).toBe(ref);
  });

  test("names: one matching name is enough, allowing one letter off", () => {
    expect(namesMatch("Achieng", "Achieng Odhiambo")).toBe(true);
    expect(namesMatch("Ochieng Odhiambo", "Achieng Odiambo")).toBe(true);
    expect(namesMatch("Mary Wanjiru", "Achieng Odhiambo")).toBe(false);
    expect(namesMatch("Al", "Al Smith")).toBe(false); // too short to prove anything
  });
});

describe("cancelling", () => {
  test("takes the policy and a clear yes first", async () => {
    const peter = ctx("+254711000864");
    const h = await hold(peter);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, peter);
    const first = (await executeTool("cancel_booking", { reference: h.reference }, peter)) as any;
    expect(first).toMatchObject({ cancelled: false, needs_confirmation: true });
    expect((db.query("SELECT status FROM bookings WHERE id = ?").get(h.booking_id) as any).status).toBe("confirmed");
    expect(await executeTool("cancel_booking", { reference: h.reference, confirmed: true }, peter)).toMatchObject({ cancelled: true });
    expect(await executeTool("cancel_booking", { reference: h.reference, confirmed: true }, peter)).toMatchObject({ already_cancelled: true });
  });
});

describe("texting details", () => {
  test("directions to the caller; booking details to the booking's number", async () => {
    const c = ctx("+254711000864");
    expect(await executeTool("text_guest_details", { what: "directions" }, c)).toMatchObject({ sent: true, to: "+254711000864" });
    const last = () => db.query("SELECT to_phone, body, kind FROM messages ORDER BY id DESC LIMIT 1").get() as any;
    expect(last().body).toContain("Directions:");
    expect(last().kind).toBe("guest-details");
    const h = await hold(c);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
    expect(await executeTool("text_guest_details", { what: "booking", reference: h.reference }, c)).toMatchObject({ sent: true });
    expect(last().body).toContain(h.reference);
  });

  test("no directions set: says so instead of sending an empty text", async () => {
    db.query("UPDATE properties SET directions = '', map_link = '' WHERE id = ?").run(pid);
    const before = texts();
    expect(await executeTool("text_guest_details", { what: "directions" }, ctx("+254711000864"))).toMatchObject({ sent: false });
    expect(texts()).toBe(before);
  });
});

test("handing over with no owner phone doesn't promise a transfer", async () => {
  db.query("UPDATE properties SET owner_phone = '' WHERE id = ?").run(pid);
  const r = (await executeTool("transfer_to_owner", { reason: "wedding" }, ctx("+254733000527", { channel: "phone" }))) as any;
  expect(r.message_taken).toBe(true);
  expect(r.transferring).toBeUndefined();
});

describe("taps after the call", () => {
  test("a tap on the guest's screen after the call goes to the call-back list", async () => {
    const call = createBurnCall(properties.byId(pid)!, "+254711000864");
    call.end();
    const res = await app.request(`/s/${call.guestToken}/action`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Call me back about parking" }) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ended: true, queued: true });
    expect(ownerTasks.open(pid)[0]).toMatchObject({ kind: "callback", source: "screen" });
    expect(ownerTasks.open(pid)[0]!.detail).toContain("Call me back about parking");
  });

  test("refused for the guest and the receptionist's desk; staff on a Co-Pilot call can still ask", () => {
    const p = properties.byId(pid)!;
    const rec = createBurnCall(p, "+254712000142");
    const heard: string[] = [];
    rec.attach({ pushNote: (n: string) => heard.push(n), language: () => "en" } as any);
    expect(rec.action("guest", "Confirm my booking")).toBe(true);
    rec.end();
    expect(rec.action("guest", "Confirm my booking")).toBe(false);
    expect(rec.action("desk", "Send the deposit request")).toBe(false);
    expect(heard).toHaveLength(1);

    const co = createBurnCall(p, "+254712000143", { mode: "copilot" });
    const asked: string[] = [];
    co.attach({ pushNote: (n: string) => asked.push(n), language: () => "en" } as any);
    co.end();
    expect(co.action("desk", "Send the deposit request")).toBe(true);
    expect(co.action("guest", "Confirm")).toBe(false);
    expect(asked).toEqual(["Send the deposit request."]);
  });
});

describe("Co-Pilot acting for staff", () => {
  const run = async (reply: () => Promise<any>) => {
    const call = startCopilot(properties.byId(pid)!, "+254712000142", true, undefined, true);
    (call.burn as any).pause(true);
    const said: string[] = [];
    call.burn.copilotSays = (t: string) => void said.push(t);
    // The call is in English, though the demo lodge's first language is Swahili
    call.setBrowserStt("staff", true);
    call.browserHeard("staff", "Hello, this is Kevin from the lodge, calling about your booking for next week.");
    await (call as any).queue;
    let seen: any = null;
    setModelCaller(async (_m, body: any) => {
      seen ??= body;
      return reply();
    });
    call.burn.action("desk", "Check what's free next weekend");
    for (let i = 0; i < 100 && !said.length; i++) await Bun.sleep(50);
    call.end();
    return { said, seen, call };
  };

  test("answers in the call's language, as staff", async () => {
    const { said, seen } = await run(async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Checked: Garden Cottage is free." }] } }] }));
    expect(said).toEqual(["Checked: Garden Cottage is free."]);
    expect(JSON.stringify(seen.systemInstruction ?? seen)).toMatch(/English/);
  });

  test("a failure tells staff what happened, not the guest's 'having trouble' line", async () => {
    const orig = Bun.sleep;
    (Bun as any).sleep = () => Promise.resolve(); // skip the retry pauses
    try {
      const { said } = await run(async () => {
        throw new Error("busy");
      });
      expect(said[0]).toContain("Check the booking on the desk screen");
    } finally {
      (Bun as any).sleep = orig;
    }
  });
});
