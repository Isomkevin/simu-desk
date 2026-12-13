// Lodge rules and the owner's to-do list: what waits for the owner's OK (bookings, changes, cancellations, refunds),
// call-back requests from every channel, transfers to the owner's phone, the map pin, and the dashboard buttons.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { calls, properties, roomTypes } from "../src/repo";
import { addDays, today } from "../src/lib/util";
import { executeTool, type AgentContext } from "../src/ai/tools";
import { systemPrompt } from "../src/ai/prompt";
import { setModelCaller } from "../src/ai/agent";
import { approveTask, declineTask, ownerTasks, transferEnded } from "../src/tasks";
import { normalizeMapLink } from "../src/rules";
import { handleVoice } from "../src/voice/callflow";
import { normalizeVoiceEvent } from "../src/voice/inbound";
import { app } from "../src/app";
import { config } from "../src/config";

let pid: number;
let n = 0;
beforeEach(() => {
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
});
afterEach(() => setModelCaller(null));

const ctx = (callerPhone: string, extra: Partial<AgentContext> = {}): AgentContext => {
  const sessionId = `t-${++n}`;
  calls.start(sessionId, pid, callerPhone, "africastalking", "agent");
  return { property: properties.byId(pid)!, sessionId, callerPhone, channel: "realtime", lang: "en", ...extra };
};
const room = () => roomTypes.forProperty(pid)[0]!.id;
const hold = (c: AgentContext, days = 5) =>
  executeTool("hold_booking", { room_type_id: room(), check_in: addDays(today(), days), check_out: addDays(today(), days + 2), guests: 1, guest_name: "Peter Kamau" }, c) as Promise<any>;
const booking = (id: number) => db.query("SELECT * FROM bookings WHERE id = ?").get(id) as any;
const lastTexts = (k = 3) => (db.query("SELECT to_phone, body FROM messages ORDER BY id DESC LIMIT ?").all(k) as { to_phone: string; body: string }[]).map((m) => `${m.to_phone}: ${m.body}`);
const setRules = (r: object) => db.query("UPDATE properties SET approvals = ? WHERE id = ?").run(JSON.stringify(r), pid);
const lodge = () => properties.byId(pid)!;

describe("new bookings that need the owner's OK", () => {
  test("the guest's yes reserves the room (no expiry, no deposit); approve confirms and asks for the deposit", async () => {
    setRules({ book: "owner" });
    const c = ctx("+254711000864");
    const h = await hold(c);
    const r = (await executeTool("confirm_booking", { booking_id: h.booking_id }, c)) as any;
    expect(r).toMatchObject({ confirmed: false, awaiting_owner_approval: true });
    const b = booking(h.booking_id);
    expect(b.status).toBe("held");
    expect(b.hold_expires_at).toBeNull();
    expect(b.payment_status).toBe("none");
    expect(lastTexts(2).join("\n")).toContain("will confirm by text shortly");
    expect(lastTexts(2).join("\n")).toContain("BOOKING TO APPROVE");
    const [t] = ownerTasks.open(pid);
    expect(t).toMatchObject({ kind: "book", booking_id: h.booking_id });
    // The room is off sale meanwhile.
    const free = (await executeTool("check_availability", { check_in: addDays(today(), 5), check_out: addDays(today(), 7) }, c)) as any;
    const before = roomTypes.forProperty(pid)[0]!.total_units;
    expect(free.rooms.find((x: any) => x.room_type_id === room())?.rooms_free ?? 0).toBe(before - 1);
    // Approve
    const ok = await approveTask(lodge(), t!.id);
    expect(ok.ok).toBe(true);
    expect(booking(h.booking_id).status).toBe("confirmed");
    expect(booking(h.booking_id).payment_status).not.toBe("none");
    expect(ownerTasks.open(pid)).toHaveLength(0);
  });

  test("decline releases the room and texts the guest", async () => {
    setRules({ book: "owner" });
    const c = ctx("+254711000864");
    const h = await hold(c);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
    const [t] = ownerTasks.open(pid);
    expect((await declineTask(lodge(), t!.id)).ok).toBe(true);
    expect(booking(h.booking_id).status).toBe("cancelled");
    expect(lastTexts(1)[0]).toContain("couldn't accept your request");
  });

  test("lodge staff on Co-Pilot aren't held by the rules", async () => {
    setRules({ book: "owner" });
    const c = ctx("+254711000864", { staff: true });
    const h = await hold(c);
    expect(await executeTool("confirm_booking", { booking_id: h.booking_id }, c)).toMatchObject({ confirmed: true });
    expect(ownerTasks.open(pid)).toHaveLength(0);
  });

  test("an edit applies to the very next tool call, mid-conversation", async () => {
    const c = ctx("+254711000864");
    const h = await hold(c);
    setRules({ book: "owner" }); // owner changes it while the guest is still on the line
    expect(await executeTool("confirm_booking", { booking_id: h.booking_id }, c)).toMatchObject({ awaiting_owner_approval: true });
  });

  test("a phone call: pressing 1 reserves instead of confirming", async () => {
    setRules({ book: "owner" });
    setModelCaller(async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "Your room is reserved." }] } }] }));
    const ev = (raw: Record<string, string>) => normalizeVoiceEvent("africastalking", { isActive: "1", callerNumber: "+254711000864", destinationNumber: "+254711082000", ...raw });
    await handleVoice("inbound", ev({ sessionId: "AT-1" }), {});
    const c: AgentContext = { property: lodge(), sessionId: "AT-1", callerPhone: "+254711000864", channel: "phone", lang: "en" };
    const h = await hold(c);
    await handleVoice("confirm", ev({ sessionId: "AT-1", dtmfDigits: "1" }), { session: "AT-1", booking: String(h.booking_id) });
    expect(booking(h.booking_id).status).toBe("held");
    expect(ownerTasks.open(pid)[0]).toMatchObject({ kind: "book", source: "phone" });
  });
});

describe("changes and cancellations that need the owner's OK", () => {
  const confirmed = async (c: AgentContext) => {
    const h = await hold(c);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
    return h;
  };

  test("a change is checked now, applied only on approval", async () => {
    const c = ctx("+254711000864");
    const h = await confirmed(c);
    setRules({ change: "owner" });
    const r = (await executeTool("change_booking", { reference: h.reference, new_check_in: addDays(today(), 10), new_check_out: addDays(today(), 12) }, c)) as any;
    expect(r).toMatchObject({ changed: false, change_requested: true });
    expect(booking(h.booking_id).check_in).toBe(addDays(today(), 5));
    const [t] = ownerTasks.open(pid);
    expect(t!.kind).toBe("change");
    expect((await approveTask(lodge(), t!.id)).ok).toBe(true);
    expect(booking(h.booking_id).check_in).toBe(addDays(today(), 10));
  });

  test("impossible dates are refused at once, not passed to the owner", async () => {
    const c = ctx("+254711000864");
    const h = await confirmed(c);
    setRules({ change: "owner" });
    const r = (await executeTool("change_booking", { reference: h.reference, new_check_in: addDays(today(), 10), new_check_out: addDays(today(), 9) }, c)) as any;
    expect(r.error).toBeTruthy();
    expect(ownerTasks.open(pid)).toHaveLength(0);
  });

  test("cancel: policy first (the owner's own text, edited), then a request; approval cancels and adds the refund", async () => {
    db.query("UPDATE properties SET cancellation_policy = ? WHERE id = ?").run("Full refund up to 7 days before arrival.", pid);
    const c = ctx("+254711000864");
    const h = await confirmed(c);
    db.query("UPDATE bookings SET payment_status = 'paid' WHERE id = ?").run(h.booking_id);
    setRules({ cancel: "owner", refund: "policy" });
    const ask = (await executeTool("cancel_booking", { reference: h.reference }, c)) as any;
    expect(ask.cancellation_policy).toBe("Full refund up to 7 days before arrival.");
    expect(ask.refunds).toContain("what the policy says");
    expect(ask.next_step).toContain("request");
    // The owner edits the policy: the next ask uses it.
    db.query("UPDATE properties SET cancellation_policy = ? WHERE id = ?").run("No refunds within 48 hours.", pid);
    expect(((await executeTool("cancel_booking", { reference: h.reference }, c)) as any).cancellation_policy).toBe("No refunds within 48 hours.");
    expect(await executeTool("cancel_booking", { reference: h.reference, confirmed: true }, c)).toMatchObject({ cancel_requested: true });
    expect(booking(h.booking_id).status).toBe("confirmed");
    const [t] = ownerTasks.open(pid);
    expect((await approveTask(lodge(), t!.id)).ok).toBe(true);
    expect(booking(h.booking_id).status).toBe("cancelled");
    const refund = ownerTasks.open(pid).find((x) => x.kind === "refund")!;
    expect(refund.detail).toContain("paid");
    expect((await approveTask(lodge(), refund.id)).ok).toBe(true);
    expect(ownerTasks.closed(pid).find((x) => x.id === refund.id)?.outcome).toBe("Refund sent.");
  });

  test("without a written policy, the cancellation FAQ is used; refunds 'owner' promises nothing", async () => {
    const c = ctx("+254711000864");
    const h = await confirmed(c);
    const ask = (await executeTool("cancel_booking", { reference: h.reference }, c)) as any;
    expect(ask.cancellation_policy).toContain("72 hours");
    expect(ask.refunds).toContain("Promise no refund");
    expect(await executeTool("cancel_booking", { reference: h.reference, confirmed: true }, c)).toMatchObject({ cancelled: true });
  });

  test("the briefing states the rules and the policy", () => {
    setRules({ book: "owner", change: "auto", cancel: "owner", refund: "policy" });
    const s = systemPrompt(lodge(), "phone", "+254711000864");
    expect(s).toContain("New bookings need Wanjiku's OK");
    expect(s).toContain("You may change existing bookings yourself");
    expect(s).toContain("Cancellations need Wanjiku's OK");
    expect(s).toContain("CANCELLATION POLICY: Free cancellation up to 72 hours");
    expect(s).toContain("Map pin");
  });
});

describe("call-backs and transfers", () => {
  test("every channel puts the guest on the to-do list; the owner is texted once per half hour", async () => {
    const web = ctx("+254711000864", { channel: "web" });
    expect(await executeTool("transfer_to_owner", { reason: "wedding for 60 people" }, web)).toMatchObject({ message_sent: true });
    await executeTool("transfer_to_owner", { reason: "also wants a quote" }, web);
    const open = ownerTasks.open(pid);
    expect(open).toHaveLength(1);
    expect(open[0]!.detail).toContain("wedding for 60 people");
    expect(open[0]!.detail).toContain("also wants a quote");
    expect(lastTexts(5).filter((t) => t.includes("please call back"))).toHaveLength(1);
    expect((await approveTask(lodge(), open[0]!.id)).ok).toBe(true);
    expect(ownerTasks.closed(pid)[0]!.outcome).toBe("Called back.");
  });

  test("a phone call with the owner's phone set (not forwarding): put through, then the outcome closes or keeps the to-do", async () => {
    db.query("UPDATE properties SET forwarding_enabled = 0 WHERE id = ?").run(pid);
    const c = ctx("+254711000864", { channel: "phone" });
    const sent = lastTexts(1)[0];
    expect(await executeTool("transfer_to_owner", { reason: "complaint" }, c)).toMatchObject({ transferring: true });
    expect(c.action).toMatchObject({ type: "transfer" });
    expect(lastTexts(1)[0]).toBe(sent); // no text: the phone is ringing
    // Owner didn't answer → text, to-do stays open
    await transferEnded(c.sessionId, "+254722000111", 0);
    expect(lastTexts(1)[0]).toContain("you missed a call put through");
    expect(ownerTasks.open(pid)).toHaveLength(1);
    // Answered (another call) → done by itself
    const c2 = ctx("+254799000222", { channel: "phone" });
    await executeTool("transfer_to_owner", { reason: "complaint" }, c2);
    await transferEnded(c2.sessionId, "+254722000111", 125);
    expect(ownerTasks.closed(pid)[0]!.outcome).toContain("talked for 2 min");
  });

  test("the phone line dials the owner over the real webhook, and Africa's Talking's end report settles it", async () => {
    db.query("UPDATE properties SET forwarding_enabled = 0 WHERE id = ?").run(pid);
    config.ai.geminiApiKey = "";
    setModelCaller(async (_m, body) => {
      const last = body.contents[body.contents.length - 1]!;
      const fn = last.parts.find((x: any) => x.functionResponse)?.functionResponse;
      if (fn?.name === "transfer_to_owner") return { candidates: [{ content: { role: "model", parts: [{ text: "Connecting you to Wanjiku now." }] } }] };
      return { candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "transfer_to_owner", args: { reason: "complaint about noise" } } }] } }] };
    });
    const audio = Bun.serve({ port: 0, fetch: () => new Response(new Uint8Array(4000), { headers: { "Content-Type": "audio/mpeg" } }) });
    const post = async (path: string, f: Record<string, string>) =>
      (await app.request(path, { method: "POST", body: new URLSearchParams(f), headers: { "Content-Type": "application/x-www-form-urlencoded" } })).text();
    const base = { sessionId: "AT-9", direction: "Inbound", callerNumber: "+254711000864", destinationNumber: "+254711082000" };
    try {
      await post("/voice/africastalking", { ...base, isActive: "1" });
      const xml = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audio.port}/r.mp3` });
      expect(xml).toMatch(/<Dial[^>]*phoneNumbers="\+254722000111"/);
      expect(xml).toContain('callerId="+254711082000"');
      expect(ownerTasks.open(pid)[0]).toMatchObject({ kind: "callback", session_id: "AT-9", source: "phone" });
      // Wanjiku answered and talked 2.5 minutes: the to-do closes itself.
      await post("/voice/africastalking", { ...base, isActive: "0", durationInSeconds: "200", dialDestinationNumber: "+254722000111", dialDurationInSeconds: "150" });
      await Bun.sleep(30);
      expect(ownerTasks.open(pid)).toHaveLength(0);
      expect(ownerTasks.closed(pid)[0]!.outcome).toContain("talked for 3 min");
    } finally {
      audio.stop(true);
    }
  });

  test("a lodge forwarding the owner's phone here never dials it (no loop): text instead", async () => {
    const c = ctx("+254711000864", { channel: "phone" });
    expect(await executeTool("transfer_to_owner", { reason: "complaint" }, c)).toMatchObject({ message_sent: true });
    expect(lastTexts(1)[0]).toContain("please call back");
  });

  test("no owner phone: the message is taken, still on the list", async () => {
    db.query("UPDATE properties SET owner_phone = '' WHERE id = ?").run(pid);
    const c = ctx("+254711000864", { channel: "phone" });
    expect(await executeTool("transfer_to_owner", { reason: "group booking" }, c)).toMatchObject({ message_taken: true });
    expect(ownerTasks.open(pid)).toHaveLength(1);
  });

});

describe("map pin", () => {
  test("links from map sites are kept, coordinates become a link, anything else is refused", () => {
    expect(normalizeMapLink("https://maps.app.goo.gl/abc123")).toEqual({ link: "https://maps.app.goo.gl/abc123" });
    expect(normalizeMapLink("maps.apple.com/?ll=-1.2,36.8")).toEqual({ link: "https://maps.apple.com/?ll=-1.2,36.8" });
    expect(normalizeMapLink("https://www.bing.com/maps?cp=-1.2~36.8")).toMatchObject({ link: expect.stringContaining("bing.com/maps") });
    expect(normalizeMapLink("-0.7754, 36.3622")).toEqual({ link: "https://maps.google.com/?q=-0.7754,36.3622" });
    expect(normalizeMapLink("https://evil.example/pin")).toMatchObject({ error: expect.stringContaining("isn't a map site") });
    expect(normalizeMapLink("95, 10")).toMatchObject({ error: expect.any(String) });
    expect(normalizeMapLink("")).toEqual({ link: "" });
  });

  test("sent with directions, alone if there are no directions, and in booking confirmations", async () => {
    const c = ctx("+254711000864");
    await executeTool("text_guest_details", { what: "directions" }, c);
    expect(lastTexts(1)[0]).toContain("https://maps.google.com/?q=-0.7754,36.3622");
    db.query("UPDATE properties SET directions = '' WHERE id = ?").run(pid);
    expect(await executeTool("text_guest_details", { what: "directions" }, c)).toMatchObject({ sent: true, map_pin: "included" });
    const h = await hold(c);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
    expect(lastTexts(3).join("\n")).toContain("maps.google.com");
  });

  test("the dashboard form saves a pin and refuses a bad one without losing the rest", async () => {
    const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`), "Content-Type": "application/x-www-form-urlencoded" };
    const slug = lodge().slug;
    let r = await app.request(`/dashboard/settings/property?p=${slug}`, { method: "POST", headers: auth, body: new URLSearchParams({ directions: "New way in", map_link: "-1.5, 37.1", _to: "/dashboard/knowledge" }) });
    expect(r.status).toBe(302);
    expect(lodge().map_link).toBe("https://maps.google.com/?q=-1.5,37.1");
    r = await app.request(`/dashboard/settings/property?p=${slug}`, { method: "POST", headers: auth, body: new URLSearchParams({ directions: "Newer way", map_link: "not a link at all", _to: "/dashboard/knowledge" }) });
    expect(decodeURIComponent(r.headers.get("location")!).replace(/\+/g, " ")).toContain("except the map pin");
    expect(lodge().directions).toBe("Newer way");
    expect(lodge().map_link).toBe("https://maps.google.com/?q=-1.5,37.1");
  });
});

describe("dashboard", () => {
  const auth = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  test("rules form saves; To do lists and acts; the nav shows the count", async () => {
    const slug = lodge().slug;
    const form = (path: string, body: Record<string, string>) =>
      app.request(`${path}?p=${slug}`, { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });
    await form("/dashboard/settings/rules", { book: "owner", change: "auto", cancel: "owner", refund: "policy", cancellation_policy: "Deposit kept after 3 days." });
    expect(JSON.parse(lodge().approvals!)).toEqual({ book: "owner", change: "auto", cancel: "owner", refund: "policy" });
    expect(lodge().cancellation_policy).toBe("Deposit kept after 3 days.");
    let html = await (await app.request(`/dashboard/receptionist?p=${slug}`, { headers: auth })).text();
    expect(html).toContain('name="book" value="owner" checked');
    expect(html).toContain("Deposit kept after 3 days.");

    const c = ctx("+254711000864");
    const h = await hold(c);
    await executeTool("confirm_booking", { booking_id: h.booking_id }, c);
    html = await (await app.request(`/dashboard/requests?p=${slug}`, { headers: auth })).text();
    expect(html).toContain("New booking to approve: Peter Kamau");
    expect(html).toContain('<em class="nav-n">1</em>');
    const today = await (await app.request(`/dashboard?p=${slug}`, { headers: auth })).text();
    expect(today).toContain("New booking to approve");
    const t = ownerTasks.open(pid)[0]!;
    const r = await form(`/dashboard/requests/${t.id}/approve`, { _to: "/dashboard/requests" });
    expect(decodeURIComponent(r.headers.get("location")!)).toContain("confirmed");
    expect(booking(h.booking_id).status).toBe("confirmed");
  });
});
