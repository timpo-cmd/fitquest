// FitQuest service worker. Owner: Architect.
// Strategy: precache the shell on install; network-first for same-origin GET (fresh code while
// developing on localhost), falling back to cache when offline. Every successful response is
// cached, so files a module adds later are cached automatically after the first online load.
// Every js/css file belongs in PRECACHE (tests/integration.test.mjs checks); bump CACHE_VERSION when the list changes.
const CACHE_VERSION = 'fitquest-v15';
const PRECACHE = [
  './', './index.html', './manifest.webmanifest',
  './css/tokens.css', './css/base.css', './css/components.css',
  './js/app.js', './js/core/contract.js', './js/core/events.js', './js/core/router.js',
  './js/core/storage.js', './js/core/sync.js', './js/core/ui.js', './js/core/profile.js', './js/core/exercises.js',
  './js/modules/nutrition/nutrition.js', './js/modules/nutrition/nutrition.css',
  './js/modules/training/training.js', './js/modules/training/training.css',
  './js/modules/ranks/ranks.js', './js/modules/ranks/ranks.css', './js/modules/ranks/logic.js', './js/modules/ranks/standards.js', './js/modules/ranks/views.js', './js/modules/ranks/detail.js', './js/modules/ranks/chart.js', './js/modules/ranks/summary.js', './js/modules/ranks/service.js', './js/modules/ranks/muscles.js', './js/modules/ranks/muscle-art.js',
  './js/modules/profile/profile.js', './js/modules/profile/profile.css', './js/modules/profile/logic.js', './js/modules/profile/views.js',
  './js/modules/nutrition/logic.js', './js/modules/nutrition/off.js', './js/modules/nutrition/tracker.js', './js/modules/nutrition/views.js', './js/modules/nutrition/photo.js', './js/modules/nutrition/photo-view.js',
  './js/modules/training/format.js', './js/modules/training/logic.js', './js/modules/training/plans.js', './js/modules/training/picker.js', './js/modules/training/review.js', './js/modules/training/service.js', './js/modules/training/suggest.js', './js/modules/training/summary.js', './js/modules/training/workout.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];
const NETWORK_TIMEOUT_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('fitquest-') && k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // never touch foreign requests
  event.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE_VERSION);
  try {
    const res = await Promise.race([
      fetch(req),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  } catch {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return (await cache.match('./index.html')) ?? Response.error();
    return Response.error();
  }
}
