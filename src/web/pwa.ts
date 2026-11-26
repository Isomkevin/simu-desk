// Progressive Web App for the owner dashboard: manifest, service worker, icons and the offline page.
// These routes are public (no Basic Auth) so the browser can fetch them before anyone signs in.
// Nothing private is served here: the dashboard itself stays behind the owner password.
import type { Hono } from "hono";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CSS } from "./ui";
import { LOGO_SVG } from "./brand";

const ASSET_DIR = join(import.meta.dir, "assets");
const ICON_FILES = ["icon-192.png", "icon-512.png", "maskable-512.png", "apple-touch-icon.png"] as const;
const ICONS = new Map<string, Buffer>(ICON_FILES.map((f) => [f, readFileSync(join(ASSET_DIR, "icons", f))]));
const SERVICE_WORKER = readFileSync(join(ASSET_DIR, "sw.js"), "utf8");

export const MANIFEST = {
  id: "/dashboard",
  name: "Simu Desk",
  short_name: "Simu Desk",
  description: "The AI phone receptionist for your lodge: bookings, calls, guest messages and rooms.",
  start_url: "/dashboard",
  scope: "/",
  display: "standalone",
  orientation: "any",
  lang: "en",
  dir: "ltr",
  background_color: "#F2F5F2",
  theme_color: "#0E5A43",
  categories: ["business", "productivity"],
  icons: [
    { src: "/assets/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/assets/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/assets/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
  shortcuts: [
    { name: "Today", short_name: "Today", url: "/dashboard" },
    { name: "Bookings", short_name: "Bookings", url: "/dashboard/bookings" },
    { name: "Calls", short_name: "Calls", url: "/dashboard/calls" },
    { name: "Try it out", short_name: "Try it out", url: "/dashboard/console" },
  ],
};

const OFFLINE_CSS = `
.offline{min-height:100vh;display:grid;place-items:center;padding:24px;text-align:center}
.offline-in{display:flex;flex-direction:column;align-items:center;gap:14px;max-width:420px}
.offline-in svg{border-radius:14px}
.offline-in p{color:var(--ink2)}
.offline-in .btn{margin-top:8px}`;

export function offlinePage(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><meta name="theme-color" content="#0E5A43"><title>Offline · Simu Desk</title>
<link rel="icon" href="/logo.svg"><link rel="manifest" href="/manifest.webmanifest"><style>${CSS}${OFFLINE_CSS}</style></head>
<body><main class="offline"><div class="offline-in">${LOGO_SVG.replace("<svg", '<svg width="56" height="56"')}
<h1>You're offline</h1>
<p>Simu Desk needs a connection to show live bookings and calls. Check your Wi-Fi or mobile data, then try again.</p>
<p class="small">Guests can still call your lodge, and the owner USSD menu works without internet.</p>
<button class="btn" type="button" id="retry">Try again</button></div></main>
<script>document.getElementById("retry").addEventListener("click",function(){location.reload()});</script></body></html>`;
}

export function registerPwa(app: Hono) {
  app.get("/manifest.webmanifest", (c) =>
    c.body(JSON.stringify(MANIFEST, null, 2), 200, {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    }),
  );

  app.get("/sw.js", (c) =>
    c.body(SERVICE_WORKER, 200, {
      "Content-Type": "text/javascript; charset=utf-8",
      "Cache-Control": "no-cache",
      "Service-Worker-Allowed": "/",
    }),
  );

  app.get("/offline", (c) => c.html(offlinePage(), 200, { "Cache-Control": "no-cache" }));

  app.get("/assets/icons/:file", (c) => {
    const icon = ICONS.get(c.req.param("file"));
    if (!icon) return c.text("not found", 404);
    return new Response(new Uint8Array(icon), {
      headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=604800" },
    });
  });
}
