/* CYBERGNOSIS service worker — offline patch (deployed copy).
 *
 * Cache-first for the game shell, network-first for navigations so a
 * redeploy is picked up when the player is back online.
 *
 * WARNING FOR THE SOURCE MERGE (Markus): the PRECACHE list below pins the
 * current hashed asset filenames (index-B5uJnMn8.js / index-Cnz-duo7.css).
 * Those hashes change on every Vite rebuild, so this list MUST be
 * regenerated from the fresh dist/ on each build — or replaced with
 * vite-plugin-pwa (generateSW), which does it automatically. If it is
 * not regenerated, offline players keep the old build and new players
 * get a worker that 404s on the old hashed files.
 */
const CACHE_VERSION = "v2"; // v2: theme selector adoption (dec 13, 2026)
const CACHE_NAME = "cybergnosis-" + CACHE_VERSION;

// Files saved for offline play. index.html is in here so the game boots
// with no connection at all; the hashed JS/CSS are the whole game.
const PRECACHE = [
  "./",
  "index.html",
  "manifest.webmanifest",
  "assets/index-B5uJnMn8.js",
  "assets/index-Cnz-duo7.css",
  "assets/themes-cybergnosis.css",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-512-maskable.png",
  "icons/icon-180.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE))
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
            .filter((key) => key.startsWith("cybergnosis-") && key !== CACHE_NAME)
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

function isSameOrigin(url) {
  return new URL(url).origin === self.location.origin;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !isSameOrigin(request.url)) return;

  // Navigations (the page itself): try the network first so updates land,
  // fall back to the cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("index.html", copy));
          return response;
        })
        .catch(() => caches.match("index.html"))
    );
    return;
  }

  // Everything else same-origin (game JS/CSS, icons, manifest): cache-first,
  // refresh the cache in the background when online.
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
