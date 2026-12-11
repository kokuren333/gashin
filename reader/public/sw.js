/* GASHIN service worker (PWA, 2026-12-11).
   - Static shell assets (/_astro/, /brand/, /vendor/, /og/, favicon, manifest): cache-first.
   - Navigations: network-first, fall back to the cached page, then /offline.html.
   - NEVER cached: /api/* and /data/* — data bundles include grading (answer) bundles;
     answers must never sit in Cache Storage. Question/explanation data stays network-only,
     so offline shows previously visited pages only. */
const CACHE = 'gashin-v1';
const SHELL = ['/offline.html', '/manifest.webmanifest', '/brand/icon-192.png', '/brand/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/data/')) return; // network only
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        })
        .catch(async () => (await caches.match(e.request)) || caches.match('/offline.html'))
    );
    return;
  }
  if (/^\/(?:_astro|brand|vendor|og)\//.test(url.pathname) || url.pathname === '/favicon.ico') {
    e.respondWith(
      caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      }))
    );
  }
});
