// --- PWA SERVICE WORKER START ---
const CACHE_PREFIX = "personal-workspace-shell-";
// Bump this when the shell cache policy changes; network-first refreshes app files on every online request.
const CACHE_NAME = `${CACHE_PREFIX}v5`;
const PRECACHE_URLS = [
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./js/account.js",
  "./js/announcements.js",
  "./js/backup.js",
  "./js/cloud-sync.js",
  "./js/firestore-data.js",
  "./js/firebase.js",
  "./js/pwa.js",
  "./js/pilot-feedback.js",
  "./js/shortcuts.js",
  "./js/whats-new.js",
  "./js/workspace-ui-features.js"
];
const APP_SHELL_URL = new URL("./index.html", self.registration.scope).href;
const CACHEABLE_URLS = new Set(
  PRECACHE_URLS.map((url) => new URL(url, self.registration.scope).href)
);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "ACTIVATE_UPDATE") {
    event.waitUntil(self.skipWaiting());
  }
});

async function fetchNetworkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(request, { cache: "no-cache", signal: controller.signal });
    if (response.ok && response.type === "basic") {
      try {
        await cache.put(request, response.clone());
      } catch (error) {
        console.warn("PWA cache update skipped:", error);
      }
    }
    if (response.status >= 500) {
      const cachedResponse = await cache.match(request);
      if (cachedResponse) return cachedResponse;
    }
    return response;
  } catch {
    const cachedResponse = await cache.match(request);
    if (cachedResponse) return cachedResponse;
    if (request.mode === "navigate") {
      const shellResponse = await cache.match(APP_SHELL_URL);
      if (shellResponse) return shellResponse;
    }
    return Response.error();
  } finally {
    clearTimeout(timeout);
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (
    request.method !== "GET" ||
    requestUrl.origin !== self.location.origin ||
    request.headers.has("range")
  ) return;

  if (request.mode === "navigate" || CACHEABLE_URLS.has(requestUrl.href)) {
    event.respondWith(fetchNetworkFirst(request));
  }
});
// --- PWA SERVICE WORKER END ---
