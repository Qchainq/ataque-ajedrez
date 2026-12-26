/* Ataque · caché sin conexión para la app instalada en el iPhone. */
const VERSION = '__ATAQUE_VERSION__';
const CACHE = `ataque-${VERSION}`;
const scope = self.registration.scope;
const url = (path) => new URL(path, scope).href;
const INDEX = url('./index.html');
const PRECACHE = [
  url('./'),
  INDEX,
  url('./manifest.webmanifest'),
  url('./icons/icon-192.png'),
  url('./icons/icon-512.png'),
  url('./icons/apple-touch-icon.png'),
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE.map((entry) => new Request(entry, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key.startsWith('ataque-') && key !== CACHE)
        .map((key) => caches.delete(key)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const target = new URL(request.url);
  if (target.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        // Primero la red: así una versión nueva aparece al recargar. Si no
        // hay conexión, se sirve la copia de la app ya guardada en el iPhone.
        // Con muy mala cobertura no se espera indefinidamente a la red.
        const fresh = await fetch(request, { signal: AbortSignal.timeout(4000) });
        const isApp = [url('./'), INDEX].includes(target.origin + target.pathname);
        if (fresh.ok && isApp) await cache.put(INDEX, fresh.clone());
        return fresh;
      } catch {
        return (await cache.match(INDEX)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;
    try {
      const fresh = await fetch(request);
      if (fresh.ok) (await caches.open(CACHE)).put(request, fresh.clone());
      return fresh;
    } catch {
      return Response.error();
    }
  })());
});
