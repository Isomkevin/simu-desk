/* Simu Desk service worker. Makes the owner dashboard installable and shows /offline when there is no connection.
 * It caches only the app shell and static files. Live or private data is never cached: dashboard pages, the API,
 * webhooks, generated speech, calendar links and health checks always go to the network.
 * Served at /sw.js by src/web/pwa.ts. Bump VERSION when the precache list changes. */
const VERSION = "simu-desk-v1";
const SHELL = VERSION + "-shell";
const ASSETS = VERSION + "-assets";

const PRECACHE = [
  "/offline",
  "/logo.svg",
  "/assets/bricolage.woff2",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/apple-touch-icon.png",
];

const NEVER_CACHE = [/^\/dashboard/, /^\/api\//, /^\/voice/, /^\/ussd/, /^\/payments\//, /^\/media\//, /^\/calendar\//, /^\/realtime/, /^\/health/, /^\/debug\//];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("simu-desk-") && !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Page visits always try the network first, and show the offline page if that fails.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() =>
        caches.match("/offline").then((response) => response || new Response("Offline", { status: 503, headers: { "Content-Type": "text/plain" } })),
      ),
    );
    return;
  }

  if (NEVER_CACHE.some((pattern) => pattern.test(url.pathname))) return;

  // Static files: serve from the cache when present, otherwise fetch and remember them.
  if (url.pathname.startsWith("/assets/") || url.pathname === "/logo.svg") {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(ASSETS).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});
