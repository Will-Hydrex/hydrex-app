'use strict';
// Lets the app open with no signal. The app's own files are kept on the phone and refreshed
// whenever there is signal, so a new version arrives by itself. Data from Supabase is never
// stored here: the jobs shown with no signal come from the app's own saved copy.
const CACHE = 'hydrex-app-v2';
const FILES = ['./', 'style.css', 'api.js', 'schedule.js', 'sheets.js', 'photos.js', 'field.js', 'office-sheets.js', 'office-billing.js', 'app.js',
  'manifest.webmanifest', 'logo.png', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
const SLOW = 3000; // on weak signal, use the saved copy after 3 seconds

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(FILES.map(async (file) => {
      try {
        const res = await fetch(new Request(file, { cache: 'reload' }));
        if (res.ok && !res.redirected) await cache.put(file, res);
      } catch (e) { /* kept next time there is signal */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

async function answer(request, event) {
  const cache = await caches.open(CACHE);
  const saved = (await cache.match(request, { ignoreSearch: true })) ||
    (request.mode === 'navigate' ? await cache.match('./') : undefined);
  const fresh = (request.mode === 'navigate' ? fetch(request) : fetch(request, { cache: 'no-cache' })).then(async (res) => {
    if (res.ok && !res.redirected) await cache.put(request.mode === 'navigate' ? './' : request, res.clone());
    return res;
  });
  event.waitUntil(fresh.catch(() => {}));
  if (!saved) return fresh;
  const slow = new Promise((resolve) => setTimeout(() => resolve(saved), SLOW));
  return Promise.race([fresh, slow]).catch(() => saved);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(answer(request, event));
});
