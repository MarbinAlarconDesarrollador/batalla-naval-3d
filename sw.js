/* =====================================================================
   SERVICE WORKER — BATALLA NAVAL P2P / OCÉANO 3D
   Estrategia: Cache-First con fallback a Network + caché dinámica CDN
   ===================================================================== */

const CACHE_NAME = "islas-3d-v1";

const PRECACHE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/style.css",
  "./css/lobby.css",
  "./css/mobile.css",
  "./js/scene3d.js",
  "./js/app.js",
  "./js/bot.js",
  "./js/lobby.js",
  "./js/mobile.js"
];

function isCacheableResponse(response) {
  if (!response) return false;
  // Permite respuestas ok (200) y opacas válidas de CDNs (status 0)
  return response.status === 200 || response.type === "opaque";
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        for (const asset of PRECACHE_ASSETS) {
          try {
            await cache.add(asset);
          } catch (err) {
            console.warn("[SW] No se pudo precachear:", asset, err);
          }
        }
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (!url.protocol.startsWith("http")) return;

  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      const fetchRequest =
        url.origin === self.location.origin
          ? request
          : new Request(request.url, { mode: "cors", credentials: "omit" }).clone();

      return fetch(request.url.startsWith("http") ? request : fetchRequest)
        .then((networkResponse) => {
          if (!isCacheableResponse(networkResponse)) {
            return networkResponse;
          }

          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(request, responseToCache).catch(() => {});
          });

          return networkResponse;
        })
        .catch(async () => {
          if (request.mode === "navigate") {
            const fallback = await caches.match("./index.html");
            if (fallback) return fallback;
          }
          return new Response("Sin conexión y sin caché disponible.", {
            status: 503,
            statusText: "Service Unavailable",
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        });
    })
  );
});