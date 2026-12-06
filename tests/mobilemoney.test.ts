// MTN MoMo and Airtel Money deposits for a Rwandan lodge, against fake operator APIs: who gets which request,
// the request each operator receives, polling to a result, callbacks that only trigger a re-check (a forged
// "SUCCESSFUL" changes nothing), a late success after a timeout, and the Connections page.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

// ── Fake MTN MoMo ──
const momo = { requests: [] as { headers: Record<string, string>; body: any }[], status: "PENDING" as string, tokenCalls: 0, polls: 0 };
const fakeMomo = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/collection/token/") {
      momo.tokenCalls++;
      const ok = req.headers.get("authorization") === "Basic " + btoa("user-1:key-1") && req.headers.get("ocp-apim-subscription-key") === "sub-1";
      return ok ? Response.json({ access_token: "momo-token", token_type: "access_token", expires_in: 3600 }) : Response.json({ message: "Access denied" }, { status: 401 });
    }
    if (req.headers.get("authorization") !== "Bearer momo-token") return new Response("no", { status: 401 });
    if (u.pathname === "/collection/v1_0/requesttopay" && req.method === "POST") {
      momo.requests.push({ headers: Object.fromEntries(req.headers as any) as Record<string, string>, body: await req.json() });
      return new Response(null, { status: 202 });
    }
    if (u.pathname.startsWith("/collection/v1_0/requesttopay/")) {
      momo.polls++;
      const last = momo.requests.at(-1)!;
      return Response.json({
        amount: last.body.amount,
        currency: last.body.currency,
        externalId: last.body.externalId,
        status: momo.status,
        ...(momo.status === "SUCCESSFUL" ? { financialTransactionId: "1234567890" } : {}),
        ...(momo.status === "FAILED" ? { reason: "NOT_ENOUGH_FUNDS" } : {}),
      });
    }
    return new Response("not found", { status: 404 });
  },
});

// ── Fake Airtel Money ──
const airtel = { requests: [] as { headers: Record<string, string>; body: any }[], status: "TIP" as string };
const fakeAirtel = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/auth/oauth2/token") {
      const b: any = await req.json();
      return b.client_id === "cid" && b.client_secret === "csecret"
        ? Response.json({ access_token: "airtel-token", expires_in: "180", token_type: "bearer" })
        : Response.json({ error: "invalid_client" }, { status: 401 });
    }
    if (req.headers.get("authorization") !== "Bearer airtel-token") return new Response("no", { status: 401 });
    if (u.pathname === "/merchant/v1/payments/") {
      const body: any = await req.json();
      airtel.requests.push({ headers: Object.fromEntries(req.headers as any) as Record<string, string>, body });
      return Response.json({ data: { transaction: { id: body.transaction.id, status: "Success." } }, status: { code: "200", message: "SUCCESS", success: true, response_code: "DP00800001006" } });
    }
    if (u.pathname.startsWith("/standard/v1/payments/")) {
      return Response.json({
        data: { transaction: { id: u.pathname.split("/").pop(), status: airtel.status, airtel_money_id: airtel.status === "TS" ? "AM123456" : null, message: airtel.status === "TF" ? "Transaction declined" : "" } },
        status: { code: "200", success: true },
      });
    }
    return new Response("not found", { status: 404 });
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties, roomTypes } = await import("../src/repo");
const { connections } = await import("../src/connections");
const { createHold, getBooking } = await import("../src/booking");
const { depositMethod, finalizeBooking, checkDeposit } = await import("../src/flows");
const mm = await import("../src/payments/mobilemoney");
const { normalizePhone } = await import("../src/lib/util");
const { app } = await import("../src/app");

const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
let lodgeId = 0;
let roomId = 0;
const sms = () => dbm.db.query<{ to_phone: string; body: string; kind: string }, []>("SELECT to_phone, body, kind FROM messages ORDER BY id").all();
const until = async (fn: () => boolean, ms = 3000) => {
  for (let t = 0; t < ms / 20 && !fn(); t++) await Bun.sleep(20);
  return fn();
};
const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
let nth = 10;
async function book(phone: string) {
  const b = createHold({ propertyId: lodgeId, roomTypeId: roomId, guestName: "Aline Uwase", guestPhone: phone, checkIn: day(nth), checkOut: day(nth + 2), guests: 2 });
  nth += 3;
  return finalizeBooking(b.id);
}

beforeAll(() => {
  dbm.resetDatabase(":memory:");
  lodgeId = seedDemo({ atNumber: "+250788000100", ownerPhone: "+250788000111" });
  dbm.db.query("UPDATE properties SET country = 'RW', currency = 'RWF', languages = 'rw,en,fr' WHERE id = ?").run(lodgeId);
  roomId = roomTypes.forProperty(lodgeId)[0]!.id;
  mm.mobileMoneyPolling.intervalMs = 40;
  mm.mobileMoneyPolling.maxMs = 600;
});
afterAll(() => {
  fakeMomo.stop(true);
  fakeAirtel.stop(true);
});
beforeEach(() => {
  momo.status = "PENDING";
  airtel.status = "TIP";
});

describe("who pays how", () => {
  test("Rwandan numbers belong to MTN or Airtel; local numbers take the lodge's country code", () => {
    expect(mm.operatorOf("+250788123456", "RW")).toBe("mtn_momo");
    expect(mm.operatorOf("+250791234567", "RW")).toBe("mtn_momo");
    expect(mm.operatorOf("+250731234567", "RW")).toBe("airtel_money");
    expect(mm.operatorOf("+250721234567", "RW")).toBe("airtel_money");
    expect(mm.operatorOf("+254712345678", "RW")).toBeNull();
    expect(normalizePhone("0788 123 456", "250")).toBe("+250788123456");
    expect(normalizePhone("0712345678")).toBe("+254712345678");
    expect(normalizePhone("250788123456", "250")).toBe("+250788123456");
  });

  test("without connections a Rwandan lodge texts payment details; with them, each network gets its own request", async () => {
    const p = properties.byId(lodgeId)!;
    const b = { deposit: 30000, guest_phone: "+250788123456" };
    expect(depositMethod(b, p)).toBe("manual");
    await connections.save(lodgeId, "mtn_momo", { environment: "production", targetEnvironment: "mtnrwanda", currency: "RWF", apiUser: "user-1", baseUrl: `http://localhost:${fakeMomo.port}` }, { apiKey: "key-1", subscriptionKey: "sub-1" });
    await connections.save(lodgeId, "airtel_money", { environment: "production", country: "RW", currency: "RWF", clientId: "cid", baseUrl: `http://localhost:${fakeAirtel.port}` }, { clientSecret: "csecret" });
    // Saved but never tested successfully: not used yet.
    expect(depositMethod(b, p)).toBe("manual");
    connections.setStatus(lodgeId, "mtn_momo", "ok");
    connections.setStatus(lodgeId, "airtel_money", "ok");
    expect(depositMethod(b, p)).toBe("mtn_momo");
    expect(depositMethod({ ...b, guest_phone: "+250731234567" }, p)).toBe("airtel_money");
    // A connection that fails its test stops being used.
    connections.setStatus(lodgeId, "airtel_money", "error", "bad key");
    expect(depositMethod({ ...b, guest_phone: "+250731234567" }, p)).toBe("manual");
    connections.setStatus(lodgeId, "airtel_money", "ok");
    expect(depositMethod({ ...b, guest_phone: "+254712345678" }, p)).toBe("manual");
    expect(depositMethod({ ...b, deposit: 0 }, p)).toBe("none");
    // A Kenyan lodge is untouched: M-Pesa.
    expect(depositMethod({ deposit: 100, guest_phone: "+254712345678" }, { ...p, country: "KE" })).toBe("mpesa");
  });

  test("keys are stored encrypted and only shown masked", async () => {
    const row = dbm.db.query<{ secrets: string }, [number]>("SELECT secrets FROM lodge_connections WHERE property_id = ? AND kind = 'mtn_momo'").get(lodgeId)!;
    expect(row.secrets).not.toContain("key-1");
    expect(row.secrets).not.toContain("sub-1");
    const hints = await connections.hints(lodgeId, "mtn_momo");
    expect(hints.apiKey).not.toBe("key-1");
  });

  test("Test signs in to each operator", async () => {
    const p = properties.byId(lodgeId)!;
    expect(await mm.testMoney("mtn_momo", p)).toMatchObject({ ok: true });
    expect((await mm.testMoney("mtn_momo", p)).message).toContain("mtnrwanda");
    expect(await mm.testMoney("airtel_money", p)).toMatchObject({ ok: true });
  });
});

describe("MTN MoMo", () => {
  test("request to pay → polled → paid, with the MoMo receipt in the guest's Kinyarwanda SMS", async () => {
    const before = sms().length;
    const b = await book("0788123456");
    expect(b.guest_phone).toBe("+250788123456");
    const req = momo.requests.at(-1)!;
    expect(req.body).toMatchObject({ currency: "RWF", externalId: b.ref, payer: { partyIdType: "MSISDN", partyId: "250788123456" } });
    expect(Number(req.body.amount)).toBe(b.deposit);
    expect(req.headers["x-target-environment"]).toBe("mtnrwanda");
    expect(req.headers["x-reference-id"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(getBooking(b.id)!.payment_status).toBe("pending");
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(`momo:${req.headers["x-reference-id"]}`);

    const confirm = sms().slice(before).find((m) => m.kind === "guest-confirmation")!;
    expect(confirm.body).toContain("MTN MoMo");
    expect(sms().slice(before).find((m) => m.kind === "owner-alert")!.body).toContain("Deposit requested by MTN MoMo");

    await Bun.sleep(100);
    expect(getBooking(b.id)!.payment_status).toBe("pending");
    momo.status = "SUCCESSFUL";
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
    expect(getBooking(b.id)!.mpesa_receipt).toBe("1234567890");
    const received = sms().slice(before).find((m) => m.kind === "payment" && m.to_phone === "+250788123456")!;
    expect(received.body).toContain("MTN MoMo 1234567890");
    expect(sms().slice(before).filter((m) => m.kind === "payment").length).toBe(1);
  });

  test("a forged callback saying SUCCESSFUL changes nothing: MTN is asked, and MTN says it failed", async () => {
    momo.status = "PENDING";
    const b = await book("+250791234567");
    momo.status = "FAILED";
    const res = await app.fetch(
      new Request("http://localhost/payments/momo/callback", { method: "PUT", body: JSON.stringify({ externalId: b.ref, status: "SUCCESSFUL", financialTransactionId: "FAKE" }), headers: { "content-type": "application/json" } }),
    );
    expect(res.status).toBe(200);
    expect(await until(() => getBooking(b.id)!.payment_status === "failed")).toBe(true);
    expect(getBooking(b.id)!.mpesa_receipt).toBeNull();
    const failed = sms().filter((m) => m.kind === "payment" && m.to_phone === "+250791234567");
    expect(failed.length).toBe(1);
    expect(failed[0]!.body).toContain("MTN MoMo");
  });

  test("no answer: gives up after the time limit, and a late success still marks it paid", async () => {
    momo.status = "PENDING";
    const b = await book("+250788999000");
    expect(await until(() => getBooking(b.id)!.payment_status === "failed", 2000)).toBe(true);
    momo.status = "SUCCESSFUL";
    // MTN calls back late: Simu Desk re-checks and accepts it.
    await app.fetch(new Request("http://localhost/payments/momo/callback", { method: "PUT", body: JSON.stringify({ externalId: b.ref, status: "SUCCESSFUL" }), headers: { "content-type": "application/json" } }));
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
    // Repeated checks don't text the guest twice.
    await checkDeposit(getBooking(b.id)!.mpesa_checkout_id!);
    expect(sms().filter((m) => m.kind === "payment" && m.to_phone === "+250788999000" && /MTN MoMo 1234567890/.test(m.body)).length).toBe(1);
  });
});

describe("Airtel Money", () => {
  test("collect with the number without its country code; declined → failed; callback only re-checks", async () => {
    airtel.status = "TIP";
    const b = await book("+250731234567");
    const req = airtel.requests.at(-1)!;
    expect(req.headers["x-country"]).toBe("RW");
    expect(req.headers["x-currency"]).toBe("RWF");
    expect(req.body.subscriber).toMatchObject({ country: "RW", currency: "RWF", msisdn: "731234567" });
    expect(req.body.transaction.amount).toBe(b.deposit);
    expect(req.body.reference).toBe(b.ref);
    const id = req.body.transaction.id as string;
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(`airtel:${id}`);

    airtel.status = "TF";
    expect(await until(() => getBooking(b.id)!.payment_status === "failed")).toBe(true);
    expect(sms().filter((m) => m.kind === "payment" && m.to_phone === "+250731234567").at(-1)!.body).toContain("Airtel Money");

    // Guest retries in the app and pays: Airtel calls back; Simu Desk checks and records it.
    airtel.status = "TS";
    const res = await app.fetch(
      new Request("http://localhost/payments/airtel/callback", { method: "POST", body: JSON.stringify({ transaction: { id, status_code: "TS", airtel_money_id: "AM123456", message: "ok" } }), headers: { "content-type": "application/json" } }),
    );
    expect(res.status).toBe(200);
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
    expect(getBooking(b.id)!.mpesa_receipt).toBe("AM123456");
  });

  test("a callback for a transaction Simu Desk never started is ignored", async () => {
    const res = await app.fetch(new Request("http://localhost/payments/airtel/callback", { method: "POST", body: JSON.stringify({ transaction: { id: "NOPE123", status_code: "TS" } }), headers: { "content-type": "application/json" } }));
    expect(res.status).toBe(200);
  });
});

describe("the receptionist and the dashboard", () => {
  test("the receptionist promises a payment request only for connected networks", async () => {
    const { systemPrompt } = await import("../src/ai/prompt");
    const prompt = systemPrompt(properties.byId(lodgeId)!, "phone", "+250788123456");
    expect(prompt).toContain("MTN MoMo or Airtel Money number get a payment request");
    const { depositNote } = await import("../src/ai/tools");
    const b = await book("+250788555444");
    expect(depositNote(getBooking(b.id)!, properties.byId(lodgeId)!)).toContain("MTN MoMo payment request");
  });

  test("Connections shows WhatsApp, MTN MoMo, Airtel Money and the gateways for a Rwandan lodge", async () => {
    const res = await app.fetch(new Request(`http://localhost/dashboard/integrations?p=${properties.byId(lodgeId)!.slug}`, { headers: owner }));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("WhatsApp and payments");
    expect(html).toContain("IremboPay");
    expect(html).toContain("Paypack");
    expect(html).toContain("Simu Desk never holds your guests' money");
    expect(html).toContain("MTN MoMo");
    expect(html).toContain("Airtel Money");
    expect(html).toContain("/payments/airtel/callback");
    expect(html).not.toContain("key-1");
    expect(html).not.toContain("csecret");
  });

  test("saving through the form keeps a stored secret when the field is left empty, then tests it", async () => {
    const form = new FormData();
    for (const [k, v] of Object.entries({ environment: "production", targetEnvironment: "mtnrwanda", currency: "RWF", apiUser: "user-1", apiKey: "", subscriptionKey: "", baseUrl: `http://localhost:${fakeMomo.port}` })) form.set(k, v);
    const res = await app.fetch(new Request(`http://localhost/dashboard/integrations/conn/mtn_momo/save?p=${properties.byId(lodgeId)!.slug}`, { method: "POST", body: form, headers: owner }));
    expect(res.status).toBe(302);
    const c = await connections.withSecrets(lodgeId, "mtn_momo");
    expect(c!.secrets.apiKey).toBe("key-1");
    expect(c!.status).toBe("ok");
  });

  test("a Kenyan lodge sees WhatsApp and its own M-Pesa in that panel", async () => {
    const { kindsFor } = await import("../src/web/pages/connections");
    expect(kindsFor({ ...properties.byId(lodgeId)!, country: "KE" })).toEqual(["whatsapp", "mpesa"]);
  });
});
