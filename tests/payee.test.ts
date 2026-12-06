// Simu Desk never holds guests' money: every deposit request names one of the lodge's own accounts as the payee.
// The server's own M-Pesa keys only collect for the one lodge that owns the server; on a server with several lodges
// each lodge needs its own M-Pesa connection, and Daraja is told to pay that lodge's till or paybill.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

const daraja = { pushes: [] as any[], tokens: [] as string[] };
const fakeDaraja = Bun.serve({
  port: 0,
  async fetch(req) {
    const u = new URL(req.url);
    if (u.pathname === "/oauth/v1/generate") {
      daraja.tokens.push(req.headers.get("authorization") ?? "");
      return Response.json({ access_token: `tok-${daraja.tokens.length}`, expires_in: "3599" });
    }
    if (u.pathname === "/mpesa/stkpush/v1/processrequest") {
      daraja.pushes.push(await req.json());
      return Response.json({ ResponseCode: "0", CheckoutRequestID: `ws_CO_${daraja.pushes.length}`, CustomerMessage: "Success" });
    }
    return new Response("not found", { status: 404 });
  },
});

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { properties, roomTypes } = await import("../src/repo");
const { connections, SPECS } = await import("../src/connections");
const { createHold, getBooking } = await import("../src/booking");
const { depositMethod, finalizeBooking } = await import("../src/flows");
const payee = await import("../src/payments/payee");
const mpesa = await import("../src/payments/mpesa");

let first = 0;
let second = 0;
const day = (n: number) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
let nth = 5;
const book = (lodge: number, phone = "+254712345678") => {
  const room = roomTypes.forProperty(lodge)[0]!.id;
  const b = createHold({ propertyId: lodge, roomTypeId: room, guestName: "Wanjiku", guestPhone: phone, checkIn: day(nth), checkOut: day(nth + 1), guests: 1 });
  nth += 2;
  return finalizeBooking(b.id);
};

const saved = { ...config.mpesa, base: Object.getOwnPropertyDescriptor(config.mpesa, "baseUrl")! };
beforeAll(() => {
  dbm.resetDatabase(":memory:");
  first = seedDemo({ atNumber: "+254711000100", ownerPhone: "+254711000111" });
  // The server's own live Daraja keys, pointed at the fake.
  Object.assign(config.mpesa, { mode: "daraja", consumerKey: "server-key", consumerSecret: "server-secret", passkey: "server-pass", shortcode: "999999" });
  Object.defineProperty(config.mpesa, "baseUrl", { configurable: true, get: () => `http://localhost:${fakeDaraja.port}` });
});
afterAll(() => {
  fakeDaraja.stop(true);
  Object.assign(config.mpesa, { mode: saved.mode, consumerKey: saved.consumerKey, consumerSecret: saved.consumerSecret, passkey: saved.passkey, shortcode: saved.shortcode });
  Object.defineProperty(config.mpesa, "baseUrl", saved.base);
  delete process.env.MPESA_LODGE;
});

describe("who gets paid", () => {
  test("with one lodge, the server's M-Pesa keys collect for it", async () => {
    expect(payee.serverMpesaLodgeId()).toBe(first);
    expect(payee.serverMpesaFor(properties.byId(first)!)).toBe("live");
    const b = await book(first);
    expect(daraja.pushes.at(-1)).toMatchObject({ BusinessShortCode: "999999", PartyB: "999999", TransactionType: "CustomerPayBillOnline", AccountReference: b.ref.slice(0, 12) });
    expect(getBooking(b.id)!.payment_status).toBe("pending");
  });

  test("once a second lodge joins, the server's keys collect for nobody: deposits fall back to the owner", async () => {
    const src = properties.byId(first)!;
    const { id: _id, created_at: _c, ...rest } = src as any;
    second = properties.create({ ...rest, name: "Second Lodge", slug: "second-lodge", at_number: "+254711000200", owner_phone: "+254711000222", ical_token: "" });
    const r = roomTypes.forProperty(first)[0]!;
    roomTypes.create({ property_id: second, name: r.name, description: r.description, capacity: r.capacity, price_per_night: r.price_per_night, total_units: r.total_units });
    expect(properties.all().length).toBe(2);
    expect(payee.serverMpesaLodgeId()).toBeNull();
    for (const id of [first, second]) {
      expect(payee.serverMpesaFor(properties.byId(id)!)).toBeNull();
      expect(depositMethod({ deposit: 1000, guest_phone: "+254712345678" }, properties.byId(id)!)).toBe("manual");
    }
    const pushes = daraja.pushes.length;
    const b = await book(second);
    expect(daraja.pushes.length).toBe(pushes);
    expect(getBooking(b.id)!.payment_status).toBe("none");
    expect(payee.serverMpesaNote()).toContain("collect for nobody");
  });

  test("MPESA_LODGE names the one lodge the server's keys belong to", () => {
    process.env.MPESA_LODGE = String(second);
    expect(payee.serverMpesaLodgeId()).toBe(second);
    expect(payee.serverMpesaFor(properties.byId(first)!)).toBeNull();
    expect(payee.serverMpesaFor(properties.byId(second)!)).toBe("live");
    process.env.MPESA_LODGE = "no-such-lodge";
    expect(payee.serverMpesaLodgeId()).toBeNull();
    delete process.env.MPESA_LODGE;
  });

  test("a lodge's own M-Pesa connection pays its own till, with its own keys", async () => {
    await connections.save(first, "mpesa", { environment: "sandbox", type: "till", shortcode: "174379", till: "5123456" }, { consumerKey: "lodge-key", consumerSecret: "lodge-secret", passkey: "lodge-pass" });
    connections.setStatus(first, "mpesa", "ok");
    const conn = (await connections.withSecrets(first, "mpesa"))!;
    // Point the lodge's sandbox at the fake Daraja for this test.
    const cfg = mpesa.darajaFromConnection(conn);
    expect(cfg).toMatchObject({ source: "lodge", shortcode: "174379", partyB: "5123456", type: "till" });
    const original = globalThis.fetch;
    globalThis.fetch = ((url: any, init: any) => original(String(url).replace("https://sandbox.safaricom.co.ke", `http://localhost:${fakeDaraja.port}`), init)) as typeof fetch;
    try {
      expect(depositMethod({ deposit: 1000, guest_phone: "+254712345678" }, properties.byId(first)!)).toBe("mpesa");
      const b = await book(first);
      const push = daraja.pushes.at(-1);
      expect(push).toMatchObject({ BusinessShortCode: "174379", PartyB: "5123456", TransactionType: "CustomerBuyGoodsOnline" });
      expect(daraja.tokens.at(-1)).toBe("Basic " + btoa("lodge-key:lodge-secret"));
      expect(getBooking(b.id)!.payment_status).toBe("pending");
      // The other lodge still has no account of its own: nothing is requested for it.
      expect(depositMethod({ deposit: 1000, guest_phone: "+254712345678" }, properties.byId(second)!)).toBe("manual");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("no server-wide keys exist for MTN MoMo, Airtel Money, Paypack or IremboPay", () => {
    // Their only source is each lodge's own connection: no MTN_/AIRTEL_/PAYPACK_/IREMBO keys are read from the environment.
    const src = ["mobilemoney.ts", "gateways.ts"].map((f) => require("node:fs").readFileSync(`${import.meta.dir}/../src/payments/${f}`, "utf8")).join("\n");
    expect(src).not.toMatch(/process\.env\.(MTN|MOMO|AIRTEL|PAYPACK_(CLIENT|SECRET)|IREMBO\w*_KEY)/);
    for (const k of ["mpesa", "mtn_momo", "airtel_money", "paypack", "irembopay"] as const) expect(SPECS[k].fields.length).toBeGreaterThan(0);
  });
});
