import { beforeAll, describe, expect, test } from "bun:test";
import { resetDatabase } from "../src/db";
import { seedDemo } from "../src/seed";
import { config } from "../src/config";
import { app } from "../src/app";
import { MANIFEST } from "../src/web/pwa";

const get = (path: string, init?: RequestInit) => app.fetch(new Request(`http://localhost${path}`, init));
const auth = { Authorization: `Basic ${btoa(`owner:${config.dashboardPassword}`)}` };

beforeAll(() => {
  resetDatabase(":memory:");
  seedDemo({ atNumber: "+254711000000", ownerPhone: "0722000000" });
});

describe("PWA manifest", () => {
  test("is served as valid JSON with the fields browsers need to install the app", async () => {
    const res = await get("/manifest.webmanifest");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("manifest+json");
    const m = await res.json();
    expect(m.name).toBe("Simu Desk");
    expect(m.short_name).toBe("Simu Desk");
    expect(m.start_url).toBe("/dashboard");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toBe("#0E5A43");
    expect(m.background_color).toBe("#F2F5F2");
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(m.icons.some((i: { purpose: string }) => i.purpose === "maskable")).toBe(true);
  });

  test("every icon it lists is served as a real PNG without a password", async () => {
    for (const icon of MANIFEST.icons) {
      const res = await get(icon.src);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/png");
      const bytes = new Uint8Array(await res.arrayBuffer());
      // PNG signature: 0x89 P N G
      expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
    expect((await get("/assets/icons/apple-touch-icon.png")).status).toBe(200);
  });

  test("unknown icon names are not served", async () => {
    expect((await get("/assets/icons/..%2Fsecret.png")).status).toBe(404);
    expect((await get("/assets/icons/nope.png")).status).toBe(404);
  });

  test("shortcuts point at dashboard pages", () => {
    for (const s of MANIFEST.shortcuts) expect(s.url.startsWith("/dashboard")).toBe(true);
  });
});

describe("PWA service worker", () => {
  test("is served as JavaScript at the root scope and is not cached by the browser", async () => {
    const res = await get("/sw.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(res.headers.get("service-worker-allowed")).toBe("/");
    expect(res.headers.get("cache-control")).toBe("no-cache");
  });

  test("precaches the offline page and the app shell", async () => {
    const sw = await (await get("/sw.js")).text();
    for (const path of ["/offline", "/logo.svg", "/assets/bricolage.woff2", "/assets/icons/icon-192.png"]) {
      expect(sw).toContain(`"${path}"`);
    }
  });

  test("never caches private, live or webhook routes", async () => {
    const sw = await (await get("/sw.js")).text();
    for (const pattern of ["/^\\/dashboard/", "/^\\/api\\//", "/^\\/voice/", "/^\\/ussd/", "/^\\/payments\\//", "/^\\/media\\//", "/^\\/calendar\\//"]) {
      expect(sw).toContain(pattern);
    }
    // The precache list itself must not contain any dashboard page.
    expect(sw).not.toMatch(/PRECACHE = \[[^\]]*"\/dashboard/);
  });
});

describe("PWA offline page and access rules", () => {
  test("/offline is public, branded and offers a retry", async () => {
    const res = await get("/offline");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("You're offline");
    expect(html).toContain('id="retry"');
    expect(html).toContain("Simu Desk");
  });

  test("/ still redirects to the dashboard", async () => {
    const res = await get("/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/dashboard");
  });

  test("the dashboard still asks for the owner password", async () => {
    expect((await get("/dashboard")).status).toBe(401);
    expect((await get("/dashboard/settings")).status).toBe(401);
  });

  test("signed-in dashboard pages link the manifest, Apple icon and install prompt", async () => {
    const html = await (await get("/dashboard/settings", { headers: auth })).text();
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain('rel="apple-touch-icon" href="/assets/icons/apple-touch-icon.png"');
    expect(html).toContain("data-install-btn");
    expect(html).toContain("serviceWorker");
    expect(html).toContain("Install the app");
  });
});
