// The desk phone: who it offers to call, and Co-Pilot on/off on a desk-phone call (src/burn/guests.ts, copilot.ts).
import { beforeEach, describe, expect, test } from "bun:test";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { properties, roomTypes } from "../src/repo";
import { confirmBooking, createHold } from "../src/booking";
import { addDays, today } from "../src/lib/util";
import { guestsToCall } from "../src/burn/guests";
import { startCopilot } from "../src/burn/copilot";

let pid: number;
beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711000000", ownerPhone: "0722000000" });
});

const room = () => roomTypes.forProperty(pid)[0];
const book = (name: string, phone: string, inDays: number, nights: number, confirm = true) => {
  const b = createHold({ propertyId: pid, roomTypeId: room().id, guestName: name, guestPhone: phone, checkIn: addDays(today(), inDays), checkOut: addDays(today(), inDays + nights), guests: 1 } as any);
  if (confirm) confirmBooking(b.id);
  return b;
};

describe("guests to call", () => {
  test("arriving today, then staying now, then upcoming, then recent callers, one row per number", () => {
    book("Upcoming Una", "+254700000003", 3, 2);
    book("Today Tom", "+254700000001", 0, 2);
    // Staying now: check-in before today (the engine won't book the past, so straight into the table)
    db.query(
      `INSERT INTO bookings(ref,property_id,room_type_id,guest_name,guest_phone,check_in,check_out,units,guests,nights,total,status)
       VALUES ('T-STAY',?,?,'Staying Sam','+254700000002',?,?,1,1,3,1000,'confirmed')`,
    ).run(pid, room().id, addDays(today(), -1), addDays(today(), 2));
    book("Far Fay", "+254700000009", 30, 2); // more than a week away: not listed
    db.query(`INSERT INTO calls(session_id,property_id,caller) VALUES ('s1',?,'+254700000001'),('s2',?,'+254799999999')`).run(pid, pid);
    const g = guestsToCall(pid);
    expect(g.map((x) => x.name)).toEqual(["Today Tom", "Staying Sam", "Upcoming Una", "Recent caller"]);
    expect(g[0].why).toStartWith("Arrives today");
    expect(g[1].why).toStartWith("Staying now");
    expect(g[3].phone).toBe("+254799999999");
  });

  test("held bookings say so; cancelled ones aren't listed", () => {
    book("Held Hana", "+254700000004", 1, 1, false);
    const c = book("Gone Gil", "+254700000005", 1, 1);
    db.query("UPDATE bookings SET status='cancelled' WHERE id=?").run(c.id);
    const g = guestsToCall(pid);
    expect(g.map((x) => x.name)).toEqual(["Held Hana"]);
    expect(g[0].why).toContain("on hold");
  });
});

/** A sample of loud audio then quiet, enough for one utterance */
const speech = () => {
  const loud = new Int16Array(16000).map((_, i) => Math.round(Math.sin(i / 3) * 9000));
  return [loud, new Int16Array(16000)];
};

describe("Co-Pilot on a desk-phone call", () => {
  const sockets = () => {
    const sent: Record<"staff" | "guest", (string | Uint8Array)[]> = { staff: [], guest: [] };
    return { sent, staff: { send: (d: any) => sent.staff.push(d) }, guest: { send: (d: any) => sent.guest.push(d) } };
  };
  const start = (on: boolean) => {
    const call = startCopilot(properties.byId(pid)!, "+254700000001", true, undefined, on);
    const heard: string[] = [];
    (call as any).heard = (who: string) => heard.push(who);
    const drawn: string[] = [];
    // Count what the hub would really draw: schedule() returns early while paused
    const hub = call.burn as any;
    const realSchedule = hub.schedule.bind(hub);
    hub.schedule = (screen: string, delay: number) => {
      if (!hub.paused) drawn.push(screen);
      void realSchedule;
    };
    const s = sockets();
    call.join("staff", s.staff);
    call.join("guest", s.guest);
    return { call, heard, drawn, s };
  };
  const msgs = (sent: (string | Uint8Array)[]) => sent.filter((d) => typeof d === "string").map((d) => JSON.parse(d as string));

  test("off: still transcribed and relayed, but nothing drawn and taps aren't acted on", async () => {
    const { call, heard, drawn, s } = start(false);
    for (const pcm of speech()) call.audio("staff", pcm);
    expect(heard).toEqual(["staff"]);
    expect(s.sent.guest.some((d) => d instanceof Uint8Array)).toBe(true);
    expect(drawn).toEqual([]);
    expect(call.burn.brain).toBe("Co-Pilot off · transcribing");
    const said: string[] = [];
    (call.burn as any).copilotSays = (t: string) => said.push(t);
    await (call as any).act("Hold the Lake View");
    expect(said[0]).toContain("Co-Pilot is off");
    call.end();
  });

  test("switched on mid-call: redraws at once, tells both sides; off again holds the screen, transcript goes on", () => {
    const { call, heard, drawn, s } = start(false);
    for (const pcm of speech()) call.audio("guest", pcm);
    call.setAssisting(true);
    expect(drawn).toContain("desk");
    expect(call.burn.brain).toBe("Co-Pilot on");
    expect(msgs(s.sent.staff)).toContainEqual({ type: "copilot", on: true });
    expect(msgs(s.sent.guest)).toContainEqual({ type: "copilot", on: true });

    drawn.length = 0;
    call.setAssisting(false);
    for (const pcm of speech()) call.audio("staff", pcm);
    expect(heard).toEqual(["guest", "staff"]);
    expect(drawn).toEqual([]);
    expect(msgs(s.sent.staff)).toContainEqual({ type: "copilot", on: false });
    call.end();
  });

  test("only the staff side can switch it", () => {
    const { call } = start(false);
    const bridgeFor = (token: string) => {
      const { CopilotBridge } = require("../src/burn/copilot");
      return new CopilotBridge({ send() {}, close() {} } as any, { token });
    };
    bridgeFor(call.guestToken).onJson({ type: "copilot", on: true });
    expect(call.assisting).toBe(false);
    bridgeFor(call.staffToken).onJson({ type: "copilot", on: true });
    expect(call.assisting).toBe(true);
    call.end();
  });
});

describe("transcription in the staff member's browser", () => {
  const setup = () => {
    const call = startCopilot(properties.byId(pid)!, "+254700000001", true, undefined, false);
    const heard: string[] = [];
    (call as any).heard = (who: string) => heard.push(who);
    const lines: string[] = [];
    const realOnLive = call.burn.onLive.bind(call.burn);
    call.burn.onLive = (e: any) => {
      if (e.type === "transcript") lines.push(`${e.role}: ${e.text}`);
      return realOnLive(e);
    };
    const { CopilotBridge } = require("../src/burn/copilot");
    const bridge = (token: string) => new CopilotBridge({ send() {}, close() {} } as any, { token });
    return { call, heard, lines, staff: bridge(call.staffToken), guest: bridge(call.guestToken) };
  };

  test("a side that transcribes in the browser sends text; the server doesn't transcribe its audio", async () => {
    const { call, heard, lines, staff, guest } = setup();
    staff.onJson({ type: "hello", browserStt: true });
    for (const pcm of speech()) call.audio("staff", pcm);
    for (const pcm of speech()) call.audio("guest", pcm);
    expect(heard).toEqual(["guest"]); // only the side still on the server
    staff.onJson({ type: "transcript", text: "  Hello Ishing,   this is Kevin. " });
    await (call as any).queue;
    expect(lines).toEqual(["staff: Hello Ishing, this is Kevin."]);
    expect(JSON.parse((db.query("SELECT transcript FROM calls WHERE session_id = ?").get(call.burn.sessionId) as { transcript: string }).transcript).map((l: any) => l.text)).toContain("Hello Ishing, this is Kevin.");
    void guest;
    call.end();
  });

  test("text from a side that didn't say it transcribes is ignored; handing back resumes the server", async () => {
    const { call, heard, lines, staff } = setup();
    staff.onJson({ type: "transcript", text: "made up" });
    await (call as any).queue;
    expect(lines).toEqual([]);
    staff.onJson({ type: "hello", browserStt: true });
    staff.onJson({ type: "hello", browserStt: false });
    for (const pcm of speech()) call.audio("staff", pcm);
    expect(heard).toEqual(["staff"]);
    call.end();
  });
});

describe("the browser's utterance cutter", () => {
  test("cuts speech into utterances, keeps their order, and drops non-speech tags", async () => {
    const { BrowserEars } = await import("../burn-ui/stt/browserStt");
    const answers = ["first", "[BLANK_AUDIO]", "third"];
    let n = 0;
    // The second job is the slowest: order must still hold
    const fake = { transcribe: () => new Promise<string>((ok) => { const i = n++; setTimeout(() => ok(answers[i]!), i === 0 ? 30 : 1); }) };
    const out: string[] = [];
    const ears = new BrowserEars(fake as any, (t) => out.push(t), () => {});
    const frame = (loud: boolean) => new Int16Array(320).map((_, i) => (loud ? Math.round(Math.sin(i / 3) * 9000) : 0));
    for (let u = 0; u < 3; u++) {
      for (let i = 0; i < 40; i++) ears.push(frame(true)); // 0.8 s of speech
      for (let i = 0; i < 40; i++) ears.push(frame(false)); // 0.8 s of quiet: the utterance ends
    }
    await new Promise((r) => setTimeout(r, 80));
    expect(out).toEqual(["first", "third"]);
  });
});
