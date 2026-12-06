// Payment gateways for a Rwandan lodge, against fake Paypack and IremboPay APIs: which guests go through which
// gateway, the requests each gateway receives, polling to a result, callbacks that only trigger a re-check, and
// IremboPay's payment link for guests whose number can't get a phone request (foreign guests, cards).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

const paypack = { cashins: [] as { headers: Record<string, string>; body: any }[], status: "pending", logins: 0 };
const fakePaypack = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/api/auth/agents/authorize") {
      paypack.logins++;
      const b: any = await req.json();
      return b.client_id === "app-1" && b.client_secret === "pp-secret"
        ? Response.json({ access: "pp-token", refresh: "pp-refresh", expires: Math.floor(Date.now() / 1000) + 900 })
        : Response.json({ message: "invalid credentials" }, { status: 401 });
    }
    if (req.headers.get("authorization") !== "Bearer pp-token") return Response.json({ message: "unauthorized" }, { status: 401 });
    if (u.pathname === "/api/transactions/cashin") {
      const body = await req.json();
      paypack.cashins.push({ headers: Object.fromEntries(req.headers as any) as Record<string, string>, body });
      return Response.json({ amount: body.amount, created_at: new Date().toISOString(), kind: "CASHIN", ref: `ref-${paypack.cashins.length}`, status: "pending" });
    }
    if (u.pathname.startsWith("/api/transactions/find/")) return Response.json({ ref: u.pathname.split("/").pop(), kind: "CASHIN", status: paypack.status, amount: 1 });
    if (u.pathname === "/api/events/transactions") return Response.json({ transactions: [] });
    return new Response("not found", { status: 404 });
  },
});

const irembo = { invoices: [] as any[], pushes: [] as any[], paid: new Set<string>(), pushFails: false };
const fakeIrembo = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (req.headers.get("irembopay-secretkey") !== "ip-secret" || req.headers.get("x-api-version") !== "3")
      return Response.json({ success: false, message: "Unauthorized" }, { status: 401 });
    if (u.pathname === "/payments/invoices" && req.method === "POST") {
      const body: any = await req.json();
      const invoiceNumber = `880${String(irembo.invoices.length + 1).padStart(9, "0")}`;
      irembo.invoices.push({ ...body, invoiceNumber });
      return Response.json({ success: true, data: { invoiceNumber, paymentStatus: "NEW", paymentLinkUrl: `https://checkout.irembopay.example/${invoiceNumber}`, amount: body.paymentItems[0].unitAmount, currency: "RWF" } }, { status: 201 });
    }
    if (u.pathname === "/payments/transactions/initiate") {
      const body: any = await req.json();
      irembo.pushes.push(body);
      if (irembo.pushFails) return Response.json({ success: false, message: "Provider unavailable" }, { status: 502 });
      return Response.json({ success: true, data: { ...body, amount: 1, referenceId: "R1" } });
    }
    if (u.pathname.startsWith("/payments/invoices/")) {
      const n = u.pathname.split("/").pop()!;
      if (!irembo.invoices.some((i) => i.invoiceNumber === n)) return Response.json({ success: false, message: "INVOICE_NOT_FOUND" }, { status: 404 });
      return Response.json({ success: true, data: { invoiceNumber: n, paymentStatus: irembo.paid.has(n) ? "PAID" : "NEW", paymentReference: irembo.paid.has(n) ? "MP12345" : undefined } });
    }
    return new Response("not found", { status: 404 });
  },
});
process.env.PAYPACK_BASE_URL = `http://localhost:${fakePaypack.port}/api`;
process.env.IREMBOPAY_BASE_URL = `http://localhost:${fakeIrembo.port}`;
process.env.PAYMENT_LINK_POLL_MS = "40";

const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties, roomTypes } = await import("../src/repo");
const { connections } = await import("../src/connections");
const { createHold, getBooking } = await import("../src/booking");
const { depositMethod, finalizeBooking } = await import("../src/flows");
const mm = await import("../src/payments/mobilemoney");
const gw = await import("../src/payments/gateways");
const { app } = await import("../src/app");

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
const saved = { ...mm.mobileMoneyPolling };

beforeAll(() => {
  dbm.resetDatabase(":memory:");
  lodgeId = seedDemo({ atNumber: "+250788000100", ownerPhone: "+250788000111" });
  dbm.db.query("UPDATE properties SET country = 'RW', currency = 'RWF', languages = 'rw,en,fr' WHERE id = ?").run(lodgeId);
  roomId = roomTypes.forProperty(lodgeId)[0]!.id;
  mm.mobileMoneyPolling.intervalMs = 40;
  mm.mobileMoneyPolling.maxMs = 600;
});
afterAll(() => {
  fakePaypack.stop(true);
  fakeIrembo.stop(true);
  Object.assign(mm.mobileMoneyPolling, saved);
  delete process.env.PAYPACK_BASE_URL;
  delete process.env.IREMBOPAY_BASE_URL;
});
beforeEach(() => {
  paypack.status = "pending";
  irembo.pushFails = false;
});

describe("Paypack", () => {
  test("once connected and tested, MTN and Airtel numbers go through Paypack; others don't", async () => {
    const p = properties.byId(lodgeId)!;
    expect(depositMethod({ deposit: 1000, guest_phone: "+250788123456" }, p)).toBe("manual");
    await connections.save(lodgeId, "paypack", { clientId: "app-1", mode: "production" }, { clientSecret: "pp-secret" });
    expect(depositMethod({ deposit: 1000, guest_phone: "+250788123456" }, p)).toBe("manual");
    const t = await gw.testGateway("paypack", p);
    expect(t.ok).toBe(true);
    connections.setStatus(lodgeId, "paypack", "ok");
    expect(depositMethod({ deposit: 1000, guest_phone: "+250788123456" }, p)).toBe("paypack");
    expect(depositMethod({ deposit: 1000, guest_phone: "+250731234567" }, p)).toBe("paypack");
    // A foreign number can't get a Paypack request.
    expect(depositMethod({ deposit: 1000, guest_phone: "+447700900123" }, p)).toBe("manual");
    expect(mm.connectedMoney(p)).toEqual(["mtn_momo", "airtel_money"]);
  });

  test("cashin → polled → paid; the guest is told to approve on MTN MoMo, not 'Paypack'", async () => {
    const before = sms().length;
    const b = await book("0788123456");
    const req = paypack.cashins.at(-1)!;
    expect(req.body).toEqual({ amount: b.deposit, number: "0788123456" });
    expect(req.headers["x-webhook-mode"]).toBe("production");
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(`paypack:ref-${paypack.cashins.length}`);
    const confirm = sms().slice(before).find((m) => m.kind === "guest-confirmation")!;
    expect(confirm.body).toContain("MTN MoMo");
    expect(confirm.body).not.toContain("Paypack");
    paypack.status = "successful";
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
    expect(sms().slice(before).find((m) => m.kind === "owner-alert" && m.body.includes("PAID"))!.body).toContain("Paypack");
  });

  test("a callback only makes Simu Desk ask Paypack: a forged 'successful' changes nothing", async () => {
    const b = await book("+250731234567");
    paypack.status = "failed";
    const ref = getBooking(b.id)!.mpesa_checkout_id!.slice("paypack:".length);
    const res = await app.fetch(
      new Request("http://localhost/payments/paypack/callback", { method: "POST", body: JSON.stringify({ kind: "transaction:processed", data: { ref, status: "successful" } }), headers: { "content-type": "application/json" } }),
    );
    expect(res.status).toBe(200);
    expect(await until(() => getBooking(b.id)!.payment_status === "failed")).toBe(true);
    // Paypack pings the address with HEAD before delivering.
    expect((await app.fetch(new Request("http://localhost/payments/paypack/callback", { method: "HEAD" }))).status).toBe(200);
  });
});

describe("IremboPay", () => {
  beforeAll(async () => {
    connections.remove(lodgeId, "paypack");
    await connections.save(lodgeId, "irembopay", { environment: "sandbox", accountIdentifier: "PI-123", productCode: "PC-DEP" }, { secretKey: "ip-secret" });
  });

  test("Test accepts the key; a wrong key is refused", async () => {
    const p = properties.byId(lodgeId)!;
    expect((await gw.testGateway("irembopay", p)).ok).toBe(true);
    await connections.save(lodgeId, "irembopay", {}, { secretKey: "wrong" });
    expect((await gw.testGateway("irembopay", p)).ok).toBe(false);
    await connections.save(lodgeId, "irembopay", {}, { secretKey: "ip-secret" });
    connections.setStatus(lodgeId, "irembopay", "ok");
    expect(depositMethod({ deposit: 1000, guest_phone: "+250788123456" }, p)).toBe("irembopay");
    // IremboPay takes anyone: a foreign guest gets a payment link.
    expect(depositMethod({ deposit: 1000, guest_phone: "+447700900123" }, p)).toBe("irembopay");
  });

  test("an MTN number gets an invoice and a phone request; paid is read from the invoice", async () => {
    const b = await book("+250788222333");
    const inv = irembo.invoices.at(-1)!;
    expect(inv).toMatchObject({ paymentAccountIdentifier: "PI-123", paymentItems: [{ code: "PC-DEP", quantity: 1, unitAmount: b.deposit }] });
    expect(irembo.pushes.at(-1)).toMatchObject({ accountIdentifier: "250788222333", paymentProvider: "MTN", invoiceNumber: inv.invoiceNumber });
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(`irembo:${inv.invoiceNumber}`);
    irembo.paid.add(inv.invoiceNumber);
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
    expect(getBooking(b.id)!.mpesa_receipt).toBe("MP12345");
  });

  test("a foreign guest gets the payment link in their confirmation, and isn't told the payment failed while it waits", async () => {
    const before = sms().length;
    const b = await book("+447700900123");
    const inv = irembo.invoices.at(-1)!;
    expect(irembo.pushes.some((x) => x.invoiceNumber === inv.invoiceNumber)).toBe(false);
    expect(getBooking(b.id)!.mpesa_checkout_id).toBe(`irembolink:${inv.invoiceNumber}`);
    expect(getBooking(b.id)!.pay_link).toBe(`https://checkout.irembopay.example/${inv.invoiceNumber}`);
    const confirm = sms().slice(before).find((m) => m.kind === "guest-confirmation")!;
    expect(confirm.body).toContain(`https://checkout.irembopay.example/${inv.invoiceNumber}`);
    expect(sms().slice(before).find((m) => m.kind === "owner-alert")!.body).toContain("payment link");
    // Longer than a phone request's time-out: still pending, no "failed" text.
    await Bun.sleep(800);
    expect(getBooking(b.id)!.payment_status).toBe("pending");
    expect(sms().slice(before).some((m) => m.kind === "payment")).toBe(false);
    // The guest pays by card later; IremboPay's callback makes Simu Desk check the invoice.
    irembo.paid.add(inv.invoiceNumber);
    const res = await app.fetch(
      new Request("http://localhost/payments/irembopay/callback", { method: "POST", body: JSON.stringify({ success: true, data: { invoiceNumber: inv.invoiceNumber, paymentStatus: "PAID" } }), headers: { "content-type": "application/json" } }),
    );
    expect(res.status).toBe(200);
    expect(await until(() => getBooking(b.id)!.payment_status === "paid")).toBe(true);
  });

  test("if the phone request can't go out, the guest still gets the link", async () => {
    irembo.pushFails = true;
    const before = sms().length;
    const b = await book("+250731444555");
    expect(getBooking(b.id)!.mpesa_checkout_id).toMatch(/^irembolink:/);
    expect(sms().slice(before).find((m) => m.kind === "guest-confirmation")!.body).toContain("https://checkout.irembopay.example/");
  });

  test("a signed IremboPay notification can be verified", async () => {
    const body = JSON.stringify({ success: true, data: { invoiceNumber: "1" } });
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("ip-secret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`1700000000#${body}`))).toString("hex");
    expect(await gw.irembopaySignatureOk("ip-secret", `t=1700000000, s=${sig}`, body)).toBe(true);
    expect(await gw.irembopaySignatureOk("ip-secret", `t=1700000001, s=${sig}`, body)).toBe(false);
  });
});
