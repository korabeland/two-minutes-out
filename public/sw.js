// Keeps the empty page openable with no signal, so it can say so. Data under /api is never stored.
const CACHE = 'shell-v1';
const SHELL = ['/', '/style.css', '/app.js', '/refresh.js', '/rides.js', '/vendor/simplewebauthn.js', '/manifest.webmanifest', '/icon-180.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

/** A weak signal can leave a request unanswered for a long time; the stored page is shown after this. */
const PATIENCE = 3000;

// Network first, so a republish shows at once.
self.addEventListener('fetch', (event) => {
  const { pathname } = new URL(event.request.url);
  if (event.request.method !== 'GET' || !SHELL.includes(pathname)) return;
  const fresh = fetch(event.request).then(async (response) => {
    if (response.ok) await (await caches.open(CACHE)).put(pathname, response.clone());
    return response;
  });
  // A late answer still refreshes the stored copy; a failed one leaves it as it was.
  event.waitUntil(fresh.catch(() => {}));
  event.respondWith(
    (async () => {
      const stored = await caches.match(pathname);
      if (!stored) return fresh.catch(() => Response.error());
      const waited = new Promise((resolve) => setTimeout(resolve, PATIENCE, stored));
      return Promise.race([fresh.catch(() => stored), waited]);
    })(),
  );
});
