// End-to-end phone call over the Africa's Talking webhook contract, with a scripted model standing in for Gemini.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { resetDatabase, db } from "../src/db";
import { seedDemo } from "../src/seed";
import { app } from "../src/app";
import { setModelCaller } from "../src/ai/agent";
import type { GenerateRequest, GenerateResponse } from "../src/ai/gemini";
import { roomTypes } from "../src/repo";
import { addDays, today } from "../src/lib/util";
import { handleUssd } from "../src/channels/ussd";
import { config } from "../src/config";

const NUMBER = "+254711082000";
const OWNER = "+254722000111";
const GUEST = "+254712345678";
let pid: number;
let audioServer: ReturnType<typeof Bun.serve>;
const checkIn = addDays(today(), 4);
const checkOut = addDays(today(), 6);

// Scripted "model": reacts to the conversation state instead of real speech.
const script = (body: GenerateRequest): GenerateResponse => {
  const last = body.contents[body.contents.length - 1]!;
  const lastText = last.parts.map((p) => p.text ?? "").join(" ");
  const said = (parts: any[]) => ({ candidates: [{ content: { role: "model" as const, parts } }] });
  const fnResp = last.parts.find((p) => p.functionResponse)?.functionResponse;
  if (fnResp?.name === "check_availability") return said([{ text: "Yes! The Lake View Cottage is free for seven thousand five hundred a night. Shall I book it?" }]);
  if (fnResp?.name === "hold_booking") return said([{ text: "I have held the Lake View Cottage for you, two nights, fifteen thousand shillings." }]);
  if (fnResp?.name === "end_call") return said([{ text: "Asante, kwaheri!" }]);
  if (lastText.includes("pressed 1")) return said([{ text: "Confirmed! Please enter your M-Pesa PIN. Anything else?" }]);
  const turnNo = body.contents.filter((c) => c.role === "user" && c.parts.some((p) => p.inlineData || p.text?.startsWith("[Guest"))).length;
  if (turnNo === 1) return said([{ functionCall: { name: "check_availability", args: { check_in: checkIn, check_out: checkOut, guests: 2 } } }]);
  const lake = roomTypes.forProperty(pid).find((r) => r.name === "Lake View Cottage")!;
  if (turnNo === 2)
    return said([{ functionCall: { name: "hold_booking", args: { room_type_id: lake.id, check_in: checkIn, check_out: checkOut, guests: 2, guest_name: "Amina Otieno" } } }]);
  return said([{ functionCall: { name: "end_call", args: {} } }]);
};

beforeAll(() => {
  config.ai.geminiApiKey = ""; // scripted model, provider <Say>, no network
  resetDatabase(":memory:");
  pid = seedDemo({ atNumber: NUMBER, ownerPhone: OWNER });
  setModelCaller(async (_m, body) => script(body));
  // Fake AT recording host: returns a few KB of "audio".
  audioServer = Bun.serve({ port: 0, fetch: () => new Response(new Uint8Array(4000), { headers: { "Content-Type": "audio/mpeg" } }) });
});
afterAll(() => {
  setModelCaller(null);
  audioServer.stop(true);
});

const post = async (path: string, fields: Record<string, string>) => {
  const res = await app.request(path, { method: "POST", body: new URLSearchParams(fields), headers: { "Content-Type": "application/x-www-form-urlencoded" } });
  return { status: res.status, text: await res.text() };
};
const base = { sessionId: "ATVId_test_1", direction: "Inbound", callerNumber: GUEST, destinationNumber: NUMBER };

describe("Africa's Talking phone call", () => {
  test("greets and starts recording", async () => {
    const r = await post("/voice/africastalking", { ...base, isActive: "1" });
    expect(r.status).toBe(200);
    expect(r.text).toContain("<Response>");
    expect(r.text).toContain("Karibu Kijani Lakeview Cottages");
    expect(r.text).toMatch(/<Record [^>]*callbackUrl="[^"]*\/voice\/africastalking\/turn"/);
  });

  test("guest asks for a room → availability quoted", async () => {
    const r = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioServer.port}/r1.mp3` });
    expect(r.text).toContain("Lake View Cottage is free");
    expect(r.text).toContain("<Record");
  });

  test("guest picks a room → hold + keypad confirmation", async () => {
    const r = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioServer.port}/r2.mp3` });
    expect(r.text).toContain("<GetDigits");
    expect(r.text).toContain("Press 1 to confirm");
    const held = db.query<{ status: string }, []>("SELECT status FROM bookings").get();
    expect(held?.status).toBe("held");
  });

  test("press 1 → booking confirmed, deposit requested, SMS logged", async () => {
    const bookingId = db.query<{ id: number }, []>("SELECT id FROM bookings").get()!.id;
    const r = await post(`/voice/africastalking/confirm?booking=${bookingId}`, { ...base, isActive: "1", dtmfDigits: "1" });
    expect(r.text).toContain("Confirmed");
    const b = db.query<{ status: string; payment_status: string; guest_phone: string }, []>("SELECT * FROM bookings").get()!;
    expect(b.status).toBe("confirmed");
    expect(b.payment_status).toBe("pending");
    expect(b.guest_phone).toBe(GUEST);
    const sms = db.query<{ to_phone: string; kind: string }, []>("SELECT to_phone, kind FROM messages ORDER BY id").all();
    expect(sms.map((m) => m.kind)).toEqual(["guest-confirmation", "owner-alert"]);
  });

  test("goodbye ends the call; hang-up stores the call", async () => {
    const r = await post("/voice/africastalking/turn", { ...base, isActive: "1", recordingUrl: `http://localhost:${audioServer.port}/r3.mp3` });
    expect(r.text).toContain("kwaheri");
    expect(r.text).not.toContain("<Record");
    await post("/voice/africastalking", { ...base, isActive: "0", durationInSeconds: "95", amount: "4.2", currencyCode: "KES" });
    const call = db.query<{ status: string; duration_seconds: number; booking_id: number }, []>("SELECT * FROM calls").get()!;
    expect(call.status).toBe("completed");
    expect(call.duration_seconds).toBe(95);
    expect(call.booking_id).toBeGreaterThan(0);
  });

  test("SautiKit is off unless enabled", async () => {
    const r = await post("/voice/sautikit", { ...base, sessionId: "sk-1", isActive: "1" });
    expect(r.status).toBe(404);
  });
});

describe("owner USSD", () => {
  test("menu, tonight's rooms and closing a room", () => {
    expect(handleUssd({ phoneNumber: "+254700999999", text: "" })).toStartWith("END");
    expect(handleUssd({ phoneNumber: OWNER, text: "" })).toContain("1. Tonight's rooms");
    expect(handleUssd({ phoneNumber: OWNER, text: "1" })).toContain("Garden Cottage: 3 free");
    expect(handleUssd({ phoneNumber: OWNER, text: "3*2" })).toContain("Close which room");
    expect(handleUssd({ phoneNumber: OWNER, text: "3*2*1" })).toContain("How many Garden Cottage");
    expect(handleUssd({ phoneNumber: OWNER, text: "3*2*1*2" })).toContain("2 x Garden Cottage closed");
    expect(handleUssd({ phoneNumber: "0722000111", text: "5" })).toContain("AI desk is OFF");
  });
});
