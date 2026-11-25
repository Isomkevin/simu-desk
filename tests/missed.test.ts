// Missed calls: pickup of calls forwarded from the owner's phone, and automatic ring-backs.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { config } from "../src/config";
import { db, resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { app } from "../src/app";
import { properties } from "../src/repo";
import { callbackRepo, forwardingCodes, runDueCallbacks } from "../src/callbacks";
import { handleUssd } from "../src/channels/ussd";

const AT_NUMBER = "+254711082000";
const OWNER = "+254722000111";
let pid: number;
const placed: Record<string, string>[] = [];
const sms: Record<string, string>[] = [];
let fakeAt: ReturnType<typeof Bun.serve>;
const saved = { ...config.at, delay: config.callbacks.delaySeconds, gemini: config.ai.geminiApiKey };

beforeAll(() => {
  fakeAt = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      const f = Object.fromEntries((await req.formData()).entries()) as Record<string, string>;
      if (url.pathname === "/call") {
        placed.push(f);
        return Response.json({ entries: [{ phoneNumber: f.to, status: "Queued", sessionId: `ATVId_cb_${placed.length}` }], errorMessage: "None" });
      }
      sms.push(f);
      return Response.json({ SMSMessageData: { Recipients: [{ status: "Success", messageId: "x" }] } });
    },
  });
  Object.assign(config.at, { apiKey: "k", username: "lesom_AT", voiceApiBase: `http://127.0.0.1:${fakeAt.port}`, smsUrl: `http://127.0.0.1:${fakeAt.port}/sms` });
  config.callbacks.delaySeconds = 0;
  config.ai.geminiApiKey = "";
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: AT_NUMBER, ownerPhone: OWNER });
});
afterAll(() => {
  Object.assign(config.at, { apiKey: saved.apiKey, username: saved.username, voiceApiBase: saved.voiceApiBase, smsUrl: saved.smsUrl });
  config.callbacks.delaySeconds = saved.delay;
  config.ai.geminiApiKey = saved.gemini;
  fakeAt.stop(true);
});

const post = async (path: string, fields: Record<string, string>) =>
  (await app.request(path, { method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded" } })).text();
const inbound = (sessionId: string, caller: string, extra: Record<string, string> = {}) =>
  post("/voice/africastalking", { sessionId, direction: "Inbound", callerNumber: caller, destinationNumber: AT_NUMBER, isActive: "1", ...extra });
const hangup = (sessionId: string, extra: Record<string, string> = {}) => post("/voice/africastalking", { sessionId, isActive: "0", ...extra });

describe("missed-call pickup (owner's phone forwards to Simu Desk)", () => {
  test("forwarded call is answered as the owner's assistant", async () => {
    const xml = await inbound("fw-1", "+254712000001");
    expect(xml).toContain("Wanjiku can&apos;t pick up right now");
    expect(xml).toContain("<Record");
  });

  test("forwarded call that only shows the owner's number → guest number treated as unknown", async () => {
    await inbound("fw-2", OWNER);
    const call = db.query<{ caller: string }, []>("SELECT caller FROM calls WHERE session_id = 'fw-2'").get();
    expect(call?.caller).toBe("");
  });

  test("forwarding codes for the owner's phone (GSM standard)", () => {
    const c = forwardingCodes(properties.byId(pid)!);
    expect(c.noAnswer).toBe(`**61*${AT_NUMBER}*11*20#`);
    expect(c.busy).toBe(`**67*${AT_NUMBER}#`);
    expect(c.unreachable).toBe(`**62*${AT_NUMBER}#`);
    expect(handleUssd({ phoneNumber: OWNER, text: "7" })).toContain("**61*");
  });

  test("AI desk off + forwarding on → takes a message instead of dialling the owner (no loop)", async () => {
    properties.update(pid, { ai_enabled: 0 });
    const xml = await inbound("fw-off", "+254712000009");
    properties.update(pid, { ai_enabled: 1 });
    expect(xml).not.toContain("<Dial");
    expect(xml).toContain("call you back");
    expect(sms.some((m) => m.to === OWNER && m.message.includes("missed call from +254712000009"))).toBe(true);
  });
});

describe("automatic ring-backs", () => {
  const GUEST = "+254712345678";

  test("guest hangs up before speaking → ring-back scheduled and placed from the lodge number", async () => {
    await inbound("silent-1", GUEST);
    await hangup("silent-1", { durationInSeconds: "4" });
    const cb = db.query<any, []>("SELECT * FROM callbacks WHERE guest_phone = '+254712345678'").get();
    expect(cb.status).toBe("scheduled");
    expect(cb.reason).toBe("guest hung up before speaking");
    await runDueCallbacks();
    expect(placed.at(-1)).toMatchObject({ username: "lesom_AT", from: AT_NUMBER, to: GUEST, clientRequestId: cb.client_request_id });
    expect(callbackRepo.byClientRequestId(cb.client_request_id)!.status).toBe("dialing");
  });

  test("guest answers the ring-back → 'returning your call' greeting", async () => {
    const cb = db.query<any, []>("SELECT * FROM callbacks WHERE guest_phone = '+254712345678'").get();
    const xml = await post("/voice/africastalking", {
      sessionId: "ATVId_cb_1",
      direction: "Outbound",
      callerNumber: AT_NUMBER,
      destinationNumber: GUEST,
      clientRequestId: cb.client_request_id,
      isActive: "1",
    });
    expect(xml).toContain("returning your call");
    expect(callbackRepo.byClientRequestId(cb.client_request_id)!.status).toBe("answered");
    const call = db.query<any, []>("SELECT * FROM calls WHERE session_id = 'ATVId_cb_1'").get();
    expect(call.origin).toBe("callback");
    expect(call.caller).toBe(GUEST);
    // Ending the ring-back silently must not trigger another ring-back.
    await hangup("ATVId_cb_1", { durationInSeconds: "3" });
    expect(db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM callbacks WHERE guest_phone = '+254712345678'").get()!.n).toBe(1);
  });

  test("ring-back not answered → guest gets an SMS", async () => {
    await inbound("silent-2", "+254733000002");
    await hangup("silent-2", { durationInSeconds: "2" });
    await runDueCallbacks();
    const cb = db.query<any, []>("SELECT * FROM callbacks WHERE guest_phone = '+254733000002'").get();
    await hangup("ATVId_cb_never", { clientRequestId: cb.client_request_id, direction: "Outbound" });
    expect(callbackRepo.byClientRequestId(cb.client_request_id)!.status).toBe("no_answer");
    expect(sms.some((m) => m.to === "+254733000002" && m.message.includes("sorry we missed your call"))).toBe(true);
  });

  test("no ring-back spam: one per guest per window, never to the owner", async () => {
    await inbound("silent-3", "+254733000002");
    await hangup("silent-3", { durationInSeconds: "2" });
    expect(db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM callbacks WHERE guest_phone = '+254733000002'").get()!.n).toBe(1);
    await inbound("silent-owner", OWNER);
    await hangup("silent-owner", { durationInSeconds: "2" });
    expect(db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM callbacks WHERE guest_phone = ''").get()!.n).toBe(0);
  });

  test("guest who calls again and talks before the ring-back → ring-back cancelled", async () => {
    config.callbacks.delaySeconds = 60;
    await inbound("silent-4", "+254744000004");
    await hangup("silent-4", { durationInSeconds: "3" });
    // Guest calls straight back and speaks.
    await inbound("talk-4", "+254744000004");
    db.query("UPDATE calls SET transcript = ? WHERE session_id = 'talk-4'").run(JSON.stringify([{ role: "guest", text: "Habari", at: new Date().toISOString() }]));
    db.query("UPDATE callbacks SET scheduled_for = ? WHERE guest_phone = '+254744000004'").run(new Date(Date.now() - 1000).toISOString());
    const before = placed.length;
    await runDueCallbacks();
    expect(placed.length).toBe(before);
    expect(db.query<any, []>("SELECT status FROM callbacks WHERE guest_phone = '+254744000004'").get().status).toBe("cancelled");
    config.callbacks.delaySeconds = 0;
  });
});
