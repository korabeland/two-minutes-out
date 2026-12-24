// Keeps the empty page openable with no signal, so it can say so. Data under /api is never stored.
const CACHE = 'shell-v7';
const SHELL = [
  '/',
  '/friend',
  '/atkinson-next.woff2',
  '/landing.css',
  '/line.css',
  '/style.css',
  '/add-stop.js',
  '/add.js',
  '/app.js',
  '/count.js',
  '/devices.js',
  '/find.js',
  '/friend.js',
  '/landing.js',
  '/line.js',
  '/refresh.js',
  '/screens.js',
  '/share.js',
  '/stop-screens.js',
  '/stops.js',
  '/trains.js',
  '/words.js',
  '/vendor/basecoat.css',
  '/vendor/basecoat.js',
  '/vendor/combobox.js',
  '/vendor/simplewebauthn.js',
  '/manifest.webmanifest',
  '/icon-180.png',
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

// A page stored under an earlier name would otherwise still be found first, and open without its new files.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)))));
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
