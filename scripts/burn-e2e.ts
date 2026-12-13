// End-to-end check of the Burn the Chat wiring against the real app: emulator wallet, wrong PIN, Pay Bill,
// real-line desk call, guest link page. Run: bun run burn:e2e (needs a seeded database).
// Not named *.test.ts on purpose: `bun test` would pick it up, and it turns dashboard auth off
// for the whole process and calls process.exit(), which broke the unit tests in CI.
export {};
process.env.DASHBOARD_AUTH = "off";
process.env.DB_PATH = process.env.DB_PATH || "/tmp/burn-e2e.db";
const { app } = await import("../src/app");
const { properties, roomTypes } = await import("../src/repo");
const { createHold, getBooking } = await import("../src/booking");
const { requestDeposit } = await import("../src/flows");
const { createBurnCall, recentCalls } = await import("../src/burn/hub");
const { sendSms } = await import("../src/channels/sms");

const ok = (c: boolean, m: string) => {
  console.log(`${c ? "PASS" : "FAIL"}  ${m}`);
  if (!c) process.exitCode = 1;
};
const p = properties.all()[0]!;
const room = roomTypes.forProperty(p.id)[0]!;
const d = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const post = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "Content-Type": "application/json", host: "localhost" }, body: JSON.stringify(body) });

// 1. Emulator on MTN Uganda: the server names the wallet from the SIM
const r = await (await post("/dashboard/burn/call", { caller: "+256772000111", lodge: p.slug, wallet: "MTN MoMo", network: "mtn-ug" })).json();
ok(!!r.callId, "emulator call created");
const { burnCall } = await import("../src/burn/hub");
const call = burnCall(r.callId)!;
const events: any[] = [];
call.subscribe({ send: (e) => events.push(e) });
const hold = (phone: string) => createHold({ propertyId: p.id, roomTypeId: room.id, checkIn: d(20), checkOut: d(22), guests: 2, guestName: "Test Guest", guestPhone: phone, callId: null } as any);
let b = hold("+256772000111");
await requestDeposit(b);
const prompt = events.find((e) => e.type === "deposit-prompt");
ok(prompt?.app === "MTN MoMo", `deposit prompt reached the phone as ${prompt?.app}`);

// 2. Wrong PIN: fails at the "network", booking marked failed
await post("/dashboard/burn/pay", { call: r.callId, checkoutId: prompt.checkoutId, outcome: "wrong_pin" });
ok(getBooking(b.id)!.payment_status === "failed", "wrong PIN → deposit failed");
ok(events.some((e) => e.type === "payment" && e.status === "failed"), "desk told the payment failed");

// 3. Pay Bill from the USSD menu with the booking ref: settles it
const low = await (await post("/dashboard/burn/paybill", { call: r.callId, account: b.ref, amount: 1, wallet: "MTN MoMo" })).json();
ok(low.ok === false, `too little is refused (${low.message})`);
const bad = await (await post("/dashboard/burn/paybill", { call: r.callId, account: "SD-NOPE", amount: b.deposit })).json();
ok(bad.ok === false, `unknown account refused (${bad.message})`);
const paid = await (await post("/dashboard/burn/paybill", { call: r.callId, account: b.ref, amount: b.deposit, wallet: "MTN MoMo" })).json();
ok(paid.ok && /^[A-Z0-9]{10}$/.test(paid.receipt), `Pay Bill paid, receipt ${paid.receipt}`);
ok(["paid", "demo_paid"].includes(getBooking(b.id)!.payment_status), "booking deposit marked paid");
ok(events.some((e) => e.type === "sms"), "lodge's receipt text reached the phone");

// 4. A real phone-line call: texts are mirrored to the desk, never routed to the emulator
const real = createBurnCall(p, "+254711999888", { kind: "phone", sessionId: "test-real-1" });
const realEv: any[] = [];
real.subscribe({ send: (e) => realEv.push(e) });
const msg = await sendSms("+254711999888", "Hello from the lodge", p.id, "test");
ok(msg.status !== "emulator", `real number SMS goes to the network (status ${msg.status})`);
ok(realEv.some((e) => e.type === "sms" && e.body === "Hello from the lodge"), "desk on the real call sees the text");
ok(recentCalls(p.id).some((c) => c.id === real.id && c.kind === "phone"), "real call is listed for the desk");

// 5. The caller's guest page and its filtered events
const page = await app.request(`/s/${real.guestToken}`, { headers: { host: "localhost" } });
ok(page.status === 200 && (await page.text()).includes("__GUEST__"), "guest page serves");
const gone = await app.request(`/s/nottoken`, { headers: { host: "localhost" } });
ok(gone.status === 404, "unknown guest link is refused");
const act = await (await app.request(`/s/${real.guestToken}/action`, { method: "POST", headers: { "Content-Type": "application/json", host: "localhost" }, body: JSON.stringify({ text: "Book the Garden Cottage" }) })).json();
ok(act.ok && realEv.some((e) => e.type === "action" && e.from === "guest"), "guest tap reaches the call");
real.end();
call.end();
process.exit();
