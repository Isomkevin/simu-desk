// WhatsApp messages answered in any language: a guest writes in German, the receptionist (a scripted model here) is
// told to answer in German, books a room over a few messages, and the booking confirmation reaches them on WhatsApp
// in German. The owner reads every message with an English translation under Calls. A lodge that switches replies
// off only logs the message and tells the owner.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";

const sent: { to: string; body: any }[] = [];
const fakeGraph = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname.endsWith("/messages")) {
      const body: any = await req.json();
      sent.push({ to: body.to, body });
      return Response.json({ messaging_product: "whatsapp", messages: [{ id: `wamid.${sent.length}` }] });
    }
    return Response.json({ error: { message: "unknown" } }, { status: 404 });
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { calls, roomTypes } = await import("../src/repo");
const { connections } = await import("../src/connections");
const { ensureWebhookIds } = await import("../src/channels/whatsapp");
const { setModelCaller } = await import("../src/ai/agent");
const anylang = await import("../src/lang/anylang");
const chat = await import("../src/channels/whatsapp-chat");
const { app } = await import("../src/app");
const { addDays, today } = await import("../src/lib/util");
type GenerateRequest = import("../src/ai/gemini").GenerateRequest;

const APP_SECRET = "meta-app-secret";
const GUEST = "+4915112345678";
let lodgeId = 0;
const prompts: { system: string; notes: string[] }[] = [];
const checkIn = addDays(today(), 9);
const checkOut = addDays(today(), 11);

// Scripted receptionist: asks, checks availability, holds, confirms when the guest says "ja".
function script(body: GenerateRequest) {
  const last = body.contents.at(-1)!;
  const said = (parts: any[]) => ({ candidates: [{ content: { role: "model" as const, parts } }] });
  prompts.push({
    system: body.systemInstruction?.parts.map((p) => p.text).join(" ") ?? "",
    notes: last.parts.map((p) => p.text ?? "").filter((t) => t.startsWith("[System note")),
  });
  const fn = last.parts.find((p) => p.functionResponse)?.functionResponse;
  if (fn?.name === "check_availability") return said([{ text: "Das Lake View Cottage ist frei: 7.500 KES pro Nacht. Auf welchen Namen darf ich buchen?" }]);
  if (fn?.name === "hold_booking") return said([{ text: `Reserviert: ${(fn.response as any).summary_to_read_back} Soll ich bestätigen?` }]);
  if (fn?.name === "confirm_booking") return said([{ text: "Bestätigt! Die Bestätigung kommt gleich per WhatsApp." }]);
  const guest = last.parts.map((p) => p.text ?? "").join(" ");
  const lake = roomTypes.forProperty(lodgeId).find((r) => r.name === "Lake View Cottage")!;
  if (/Zimmer/.test(guest)) return said([{ functionCall: { name: "check_availability", args: { check_in: checkIn, check_out: checkOut, guests: 2 } } }]);
  if (/Anna/.test(guest))
    return said([{ functionCall: { name: "hold_booking", args: { room_type_id: lake.id, check_in: checkIn, check_out: checkOut, guests: 2, guest_name: "Anna Schmidt" } } }]);
  if (/\bja\b/i.test(guest)) {
    const held = dbm.db.query<{ id: number }, []>("SELECT id FROM bookings WHERE status = 'held' ORDER BY id DESC").get()!;
    return said([{ functionCall: { name: "confirm_booking", args: { booking_id: held.id } } }]);
  }
  return said([{ text: "Hallo! Wie kann ich helfen?" }]);
}

const hook = () => connections.get(lodgeId, "whatsapp")!.settings.webhookId!;
const message = (from: string, text: string) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "WABA", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1098765432" }, messages: [{ from, id: `wamid.in.${Math.random()}`, timestamp: "1", type: "text", text: { body: text } }] } }] }],
});
const post = (payload: unknown) => {
  const raw = JSON.stringify(payload);
  return app.fetch(
    new Request(`http://localhost/webhooks/whatsapp/${hook()}`, {
      method: "POST",
      body: raw,
      headers: { "content-type": "application/json", "x-hub-signature-256": "sha256=" + createHmac("sha256", APP_SECRET).update(raw).digest("hex") },
    }),
  );
};
const waitFor = async (fn: () => boolean, ms = 3000) => {
  for (let i = 0; i < ms / 20 && !fn(); i++) await Bun.sleep(20);
  return fn();
};
const lastText = () => {
  const b = sent.at(-1)!.body;
  return b.text?.body ?? b.interactive?.body?.text ?? "";
};
const saved = { graph: config.whatsapp.graphBase, key: config.ai.geminiApiKey };

beforeAll(async () => {
  dbm.resetDatabase(":memory:");
  lodgeId = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  config.whatsapp.graphBase = `http://localhost:${fakeGraph.port}/v24.0`;
  config.ai.geminiApiKey = "test-key";
  await connections.save(lodgeId, "whatsapp", { number: "+254711082000", phoneNumberId: "1098765432" }, { accessToken: "EAAG-test", appSecret: APP_SECRET });
  connections.setStatus(lodgeId, "whatsapp", "ok");
  connections.setSetting(lodgeId, "whatsapp", "appSecretSet", "1");
  await ensureWebhookIds(lodgeId);
  connections.setSetting(lodgeId, "whatsapp", "webhookVerifiedAt", new Date().toISOString());
  setModelCaller(async (_m, body) => script(body));
  anylang.setLanguageIdentifier(async (t) => (/[äöüß]|\b(ich|ein|bitte|ja|hallo)\b/i.test(t) ? "de" : "und"));
  anylang.setAnyTranslator(async (t, to) => `[${to}] ${t}`);
});
afterAll(() => {
  fakeGraph.stop(true);
  setModelCaller(null);
  anylang.setLanguageIdentifier(null);
  anylang.setAnyTranslator(null);
  config.whatsapp.graphBase = saved.graph;
  config.ai.geminiApiKey = saved.key;
  chat.resetWhatsappChats();
});

describe("WhatsApp messages in any language", () => {
  test("a German guest is answered in German; the owner gets an English translation of each message", async () => {
    expect((await post(message(GUEST.slice(1), "Hallo, haben Sie ein Zimmer für zwei Personen?"))).status).toBe(200);
    expect(await waitFor(() => sent.length >= 1)).toBe(true);
    expect(sent[0]!.to).toBe(GUEST.slice(1));
    expect(lastText()).toContain("Lake View Cottage ist frei");
    const p = prompts.at(-1)!;
    expect(p.system).toContain("WhatsApp");
    expect(p.system).toContain("any language");
    expect(prompts.some((x) => x.notes.some((n) => n.includes("writing in German")))).toBe(true);

    const call = calls.lastFrom(lodgeId, GUEST)!;
    expect(call.provider).toBe("whatsapp");
    expect(call.mode).toBe("chat");
    expect(await waitFor(() => calls.transcript(calls.byId(call.id)!).some((l) => l.role === "system" && l.text.startsWith("Guest, in English:")))).toBe(true);
    const lines = calls.transcript(calls.byId(call.id)!);
    expect(lines.find((l) => l.role === "guest")!.text).toContain("Hallo, haben Sie");
    expect(lines.some((l) => l.role === "agent" && l.text.includes("Lake View"))).toBe(true);
  });

  test("books over a few messages; the confirmation comes on WhatsApp, translated into German", async () => {
    await post(message(GUEST.slice(1), "Auf Anna Schmidt bitte"));
    expect(await waitFor(() => lastText().includes("Reserviert"))).toBe(true);
    const n = sent.length;
    await post(message(GUEST.slice(1), "Ja, bitte bestätigen"));
    expect(await waitFor(() => sent.length >= n + 2)).toBe(true);
    const b = dbm.db.query<{ status: string; source: string; language: string; ref: string }, []>("SELECT status, source, language, ref FROM bookings ORDER BY id DESC").get()!;
    expect(b).toMatchObject({ status: "confirmed", source: "whatsapp", language: "de" });
    const texts = sent.slice(n).map((s) => s.body.text?.body ?? s.body.interactive?.body?.text ?? "");
    // The confirmation (English fixed text, as German has no phrase pack) is translated before it goes out.
    expect(texts.some((t) => t.startsWith("[de]") && t.includes(b.ref))).toBe(true);
    expect(texts.some((t) => t.includes("Bestätigt"))).toBe(true);
    // Nothing went by SMS to the guest.
    expect(dbm.db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM messages WHERE to_phone = ? AND channel != 'whatsapp'").get(GUEST)!.n).toBe(0);
  });

  test("the Calls page shows it as a WhatsApp chat", async () => {
    const call = calls.lastFrom(lodgeId, GUEST)!;
    const p = (await import("../src/repo")).properties.byId(lodgeId)!;
    const res = await app.fetch(new Request(`http://localhost/dashboard/calls/${call.id}?p=${p.slug}`, { headers: { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) } }));
    const html = await res.text();
    expect(html).toContain("WhatsApp chat with");
    expect(html).toContain("Guest, in English:");
  });

  test("switched off: the message is logged, not answered, and the owner is told once", async () => {
    chat.setWhatsappChat(lodgeId, false);
    const other = "+491701234567";
    const before = sent.length;
    const owner = () => dbm.db.query<{ body: string }, []>("SELECT body FROM messages WHERE kind = 'owner-alert' AND body LIKE '%WhatsApp message from%'").all();
    await post(message(other.slice(1), "Hallo, ist das Frühstück inklusive?"));
    expect(await waitFor(() => owner().length === 1)).toBe(true);
    expect(owner()[0]!.body).toContain("in German");
    expect(owner()[0]!.body).toContain("[en] Hallo, ist das Frühstück");
    await post(message(other.slice(1), "Hallo?"));
    await Bun.sleep(150);
    expect(owner().length).toBe(1);
    expect(sent.length).toBe(before);
    const call = calls.lastFrom(lodgeId, other)!;
    expect(calls.transcript(call).some((l) => l.text.includes("switched off"))).toBe(true);
    chat.setWhatsappChat(lodgeId, true);
  });
});
