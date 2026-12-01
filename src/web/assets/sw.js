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

// Owner alerts as phone notifications (src/notify). The payload is JSON: { title, body, tag, url }.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { body: event.data ? event.data.text() : "" };
  }
  const options = {
    body: data.body || "You have a new update.",
    icon: "/assets/icons/icon-192.png",
    badge: "/assets/icons/icon-192.png",
    data: { url: typeof data.url === "string" && data.url.startsWith("/") ? data.url : "/dashboard" },
  };
  if (data.tag) options.tag = data.tag;
  event.waitUntil(self.registration.showNotification(data.title || "Simu Desk", options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || "/dashboard", self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.startsWith(self.location.origin + "/dashboard") && "focus" in client) return client.focus().then((c) => (c || client).navigate(url)).catch(() => self.clients.openWindow(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});
