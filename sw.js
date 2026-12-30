
const CACHE = 'midad-pwa-v4-8-pages-4';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-512-maskable.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();

    await Promise.all(
      keys
        .filter(key =>
          key.startsWith('midad-pwa-') && key !== CACHE
        )
        .map(key => caches.delete(key))
    );

    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.origin !== self.location.origin) return;

  // Keep the separate study app outside Midad's shared offline cache.
  const basePath = new URL(self.registration.scope).pathname.replace(/\/?$/, '/');
  if (url.pathname.startsWith(basePath + 'study/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);

      try {
        const response = await fetch(request);

        if (response && response.ok) {
          await cache.put('./index.html', response.clone());
        }

        return response;
      } catch (error) {
        const cached = await cache.match('./index.html');

        if (cached) return cached;

        throw error;
      }
    })());

    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);

    if (cached) return cached;

    try {
      const response = await fetch(request);

      if (response && response.ok) {
        try {
          await cache.put(request, response.clone());
        } catch (_) {}
      }

      return response;
    } catch (error) {
      const fallback = await cache.match(request);

      if (fallback) return fallback;

      throw error;
    }
  })());
});
