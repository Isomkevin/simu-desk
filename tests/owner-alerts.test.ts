// Owner alerts as free phone notifications (Web Push), with SMS as the default and the safety net.
import { afterAll, beforeEach, expect, test } from "bun:test";

const { config } = await import("../src/config");
const dbm = await import("../src/db");
const { seedDemo } = await import("../src/seed");
const { app } = await import("../src/app");
const { properties } = await import("../src/repo");
const g = await import("../src/governance");
const { notifyOwner, pushSubscriptions } = await import("../src/notify/owner");
const wp = await import("../src/notify/webpush");

const subtle = crypto.subtle;
let pid = 0;
let pushes: { url: string; headers: Record<string, string>; body: Uint8Array<ArrayBuffer> }[] = [];
let answer = 201;

beforeEach(() => {
  dbm.resetDatabase(":memory:");
  g._resetPrices();
  wp._resetVapid();
  pid = seedDemo({ atNumber: "+254711082000", ownerPhone: "+254722000111" });
  pushes = [];
  answer = 201;
  wp.setPushFetch(async (url, init) => {
    pushes.push({ url, headers: init.headers as Record<string, string>, body: init.body as Uint8Array<ArrayBuffer> });
    return new Response("", { status: answer });
  });
});
afterAll(() => wp.setPushFetch(null));

/** A browser's side of a subscription: its key pair and auth secret. */
async function device(endpoint = `https://fcm.googleapis.com/fcm/send/dev-${Math.random().toString(36).slice(2)}`) {
  const keys = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return { endpoint, keys, auth, p256dh: wp.b64u(await subtle.exportKey("raw", keys.publicKey)), authB64: wp.b64u(auth) };
}

/** Decrypt the way a browser does (RFC 8291), independently of the sender's code path. */
async function decrypt(dev: Awaited<ReturnType<typeof device>>, body: Uint8Array<ArrayBuffer>): Promise<any> {
  const salt = body.slice(0, 16);
  const idlen = body[20]!;
  const asPublic = body.slice(21, 21 + idlen);
  const sealed = body.slice(21 + idlen);
  const asKey = await subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: asKey }, dev.keys.privateKey, 256));
  const uaPublic = new Uint8Array(await subtle.exportKey("raw", dev.keys.publicKey));
  const hk = async (s: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: s, info }, await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), n * 8));
  const te = new TextEncoder();
  const info = new Uint8Array([...te.encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
  const ikm = await hk(dev.auth, ecdh, info, 32);
  const cek = await hk(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hk(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const plain = new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: nonce }, await subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), sealed));
  expect(plain[plain.length - 1]).toBe(2); // last-record delimiter
  return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
}

const lastMessages = (n = 5) => dbm.db.query<any, [number, number]>("SELECT * FROM messages WHERE property_id = ? ORDER BY id DESC LIMIT ?").all(pid, n);

test("default: alerts go by SMS, exactly as before", async () => {
  const d = await device();
  pushSubscriptions.save(pid, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.authB64 });
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk: NEW BOOKING SD-1", "owner-alert");
  expect(m.channel).toBe("sms");
  expect(m.kind).toBe("owner-alert");
  expect(pushes).toHaveLength(0);
});

test("app first: a device takes it → one notification, no SMS; it decrypts on the device and the VAPID signature checks", async () => {
  properties.update(pid, { owner_alerts: "app" });
  const d = await device();
  pushSubscriptions.save(pid, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.authB64 });
  const before = lastMessages(100).length;
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk: deposit KES 4,500 PAID for SD-1 (Amina).", "owner-alert");
  expect(m.channel).toBe("push");
  expect(m.status).toBe("sent");
  expect(lastMessages(100).length).toBe(before + 1); // logged once, as a notification
  expect(pushes).toHaveLength(1);
  const pz = pushes[0]!;
  expect(pz.url).toBe(d.endpoint);
  expect(pz.headers["Content-Encoding"]).toBe("aes128gcm");
  expect(pz.headers.Urgency).toBe("high");
  const data = await decrypt(d, pz.body);
  expect(data.title).toBe("Simu Desk");
  expect(data.body).toBe("deposit KES 4,500 PAID for SD-1 (Amina).");
  expect(data.url).toStartWith("/dashboard?p=");
  // VAPID: a JWT for the push service's origin, signed by the key in k=.
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(pz.headers.Authorization!)!;
  const [hh, bb, ss] = t!.split(".");
  const claims = JSON.parse(Buffer.from(bb!, "base64url").toString());
  expect(claims.aud).toBe("https://fcm.googleapis.com");
  expect(claims.exp).toBeGreaterThan(Date.now() / 1000);
  const pub = await subtle.importKey("raw", wp.unb64u(k!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  expect(await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, wp.unb64u(ss!), new TextEncoder().encode(`${hh}.${bb}`))).toBe(true);
});

test("app first with no device yet → the SMS still goes", async () => {
  properties.update(pid, { owner_alerts: "app" });
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk: please call back +254700111222", "owner-alert");
  expect(m.channel).toBe("sms");
});

test("app first, the browser dropped the subscription (410) → device removed, SMS sent", async () => {
  properties.update(pid, { owner_alerts: "app" });
  const d = await device();
  pushSubscriptions.save(pid, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.authB64 });
  answer = 410;
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk: NEW BOOKING SD-2", "owner-alert");
  expect(m.channel).toBe("sms");
  expect(pushSubscriptions.count(pid)).toBe(0);
});

test("app first, push service down (500) → device kept, SMS sent", async () => {
  properties.update(pid, { owner_alerts: "app" });
  const d = await device();
  pushSubscriptions.save(pid, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.authB64 });
  answer = 500;
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk: NEW BOOKING SD-3", "owner-alert");
  expect(m.channel).toBe("sms");
  expect(pushSubscriptions.count(pid)).toBe(1);
});

test("both: notification and SMS", async () => {
  properties.update(pid, { owner_alerts: "both" });
  const d = await device();
  pushSubscriptions.save(pid, { endpoint: d.endpoint, p256dh: d.p256dh, auth: d.authB64 });
  const m = await notifyOwner(properties.byId(pid)!, "Simu Desk Call summary +254700111222: booked", "owner-summary");
  expect(m.channel).toBe("sms");
  expect(pushes).toHaveLength(1);
  expect((await decrypt(d, pushes[0]!.body)).title).toBe("Call summary");
});

test("VAPID keys are made once and kept; web-push style keys from the environment are used as given", async () => {
  const a = (await wp.vapidKeys()).publicKey;
  wp._resetVapid();
  expect((await wp.vapidKeys()).publicKey).toBe(a);
  // A pair as `web-push generate-vapid-keys` prints it (raw P-256, base64url).
  const pair = (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"])) as CryptoKeyPair;
  process.env.VAPID_PUBLIC_KEY = wp.b64u(await subtle.exportKey("raw", pair.publicKey));
  process.env.VAPID_PRIVATE_KEY = String(((await subtle.exportKey("jwk", pair.privateKey)) as JsonWebKey).d);
  wp._resetVapid();
  try {
    expect((await wp.vapidKeys()).publicKey).toBe(process.env.VAPID_PUBLIC_KEY);
  } finally {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    wp._resetVapid();
  }
});

test("only real push services are accepted as endpoints", () => {
  expect(wp.allowedEndpoint("https://fcm.googleapis.com/fcm/send/x")).toBe(true);
  expect(wp.allowedEndpoint("https://updates.push.services.mozilla.com/wpush/v2/x")).toBe(true);
  expect(wp.allowedEndpoint("https://web.push.apple.com/x")).toBe(true);
  expect(wp.allowedEndpoint("http://fcm.googleapis.com/x")).toBe(false);
  expect(wp.allowedEndpoint("https://169.254.169.254/latest")).toBe(false);
  expect(wp.allowedEndpoint("https://fcm.googleapis.com.evil.example/x")).toBe(false);
  expect(wp.allowedEndpoint("https://fcm.googleapis.com:8443/x")).toBe(false);
});

test("dashboard: Phone alerts panel, saving the choice, subscribing a device, the test button", async () => {
  const owner = { Authorization: "Basic " + btoa(`owner:${config.dashboardPassword}`) };
  const slug = properties.byId(pid)!.slug;
  let html = await (await app.request(`/dashboard/settings?p=${slug}`, { headers: owner })).text();
  expect(html).toContain('id="alerts"');
  expect(html).toContain('name="owner_alerts"');
  expect(html).toContain('value="sms" selected');
  expect(html).toMatch(/data-push-key="[\w-]{80,}"/);

  const form = (path: string, f: Record<string, string>) => app.request(`${path}?p=${slug}`, { method: "POST", headers: { ...owner, "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f) });
  const json = (path: string, b: unknown) => app.request(`${path}?p=${slug}`, { method: "POST", headers: { ...owner, "Content-Type": "application/json" }, body: JSON.stringify(b) });

  expect((await form("/dashboard/settings/alerts", { owner_alerts: "app" })).status).toBe(302);
  expect(properties.byId(pid)!.owner_alerts).toBe("app");
  await form("/dashboard/settings/alerts", { owner_alerts: "nonsense" });
  expect(properties.byId(pid)!.owner_alerts).toBe("sms");

  const d = await device();
  // Not a push service → refused (the server must never be made to call arbitrary URLs).
  expect((await json("/dashboard/push/subscribe", { endpoint: "https://evil.example/x", keys: { p256dh: d.p256dh, auth: d.authB64 } })).status).toBe(400);
  expect((await json("/dashboard/push/subscribe", { endpoint: d.endpoint, keys: { p256dh: "short", auth: d.authB64 } })).status).toBe(400);
  const ok = await json("/dashboard/push/subscribe", { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.authB64 }, device: "Android<script>" });
  expect(await ok.json()).toEqual({ ok: true, devices: 1 });
  expect(pushSubscriptions.forProperty(pid)[0]!.device).toBe("Androidscript");

  html = await (await app.request(`/dashboard/settings?p=${slug}`, { headers: owner })).text();
  expect(html).toContain("1 device get notifications.");
  const t = await form("/dashboard/push/test", {});
  expect(t.headers.get("location")).toContain("msg=");
  expect(pushes).toHaveLength(1);
  expect((await decrypt(d, pushes[0]!.body)).body).toStartWith("Test:");

  expect(await (await json("/dashboard/push/unsubscribe", { endpoint: d.endpoint })).json()).toEqual({ ok: true, devices: 0 });
});

test("the service worker shows notifications and opens the dashboard on tap", async () => {
  const sw = await (await app.request("/sw.js")).text();
  expect(sw).toContain('addEventListener("push"');
  expect(sw).toContain("showNotification");
  expect(sw).toContain('addEventListener("notificationclick"');
});
