const CACHE_PREFIX = "dkh-pwa-";
const CACHE_NAME = CACHE_PREFIX + "v36";

const LOCAL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./profil.jpg",
  "./icon-192.png",
  "./icon-512.png"
];

const EXTERNAL_PRECACHE = [
  "https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"
];

const EXTERNAL_STATIC_HOSTS = new Set([
  "cdn.jsdelivr.net",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled([
        ...LOCAL_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: "reload" }))
        ),
        ...EXTERNAL_PRECACHE.map((url) =>
          fetch(new Request(url, { mode: "no-cors" })).then((res) => {
            if (res && (res.ok || res.type === "opaque")) {
              return cache.put(url, res);
            }
          })
        )
      ])
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // 1. Aset statis eksternal (Chart.js & Google Fonts) — Cache-First aman-eror
  if (EXTERNAL_STATIC_HOSTS.has(url.hostname)) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(event.request);
        if (cached) return cached;

        try {
          const res = await fetch(event.request);
          if (res && (res.ok || res.type === "opaque")) {
            cache.put(event.request, res.clone()).catch(() => {});
          }
          return res;
        } catch (e) {
          return Response.error();
        }
      })
    );
    return;
  }

  // 2. Kunci ketat ke ruang lingkup repositori ini saja
  if (url.origin !== self.location.origin) return;
  const scopePath = new URL(self.registration.scope).pathname;
  if (!url.pathname.startsWith(scopePath)) return;

  // 3. File aplikasi lokal — Network-First dengan fallback offline
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const clone = res.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(event.request, clone))
            .catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(event.request, { ignoreSearch: true });
        if (cached) return cached;
        if (event.request.mode === "navigate") {
          const fallback = await cache.match("./index.html");
          if (fallback) return fallback;
        }
        return Response.error();
      })
  );
});
