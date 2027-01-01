// FitQuest service worker. Owner: Architect.
// One version = one complete set of files. Everything in PRECACHE is served from the cache of the active version, never mixed
// with newer files from the server. A new version is fetched as a whole: if one file fails, nothing of it is used and the
// old version keeps running, online and offline. The page is never reloaded; a new version shows the next time it is opened.
// So: raise CACHE_VERSION with EVERY change to a file of the app, otherwise nobody gets it (js/core/update.js looks for it).
// Every js/css file belongs in PRECACHE (tests/integration.test.mjs checks). Files that are loaded later than at the start
// (muscle-art-*.js) keep their name: a page still open from the old version asks the new one for them.
const CACHE_VERSION = 'fitquest-v28';
const PRECACHE = [
  './', './index.html', './manifest.webmanifest',
  './css/tokens.css', './css/base.css', './css/components.css',
  './js/app.js', './js/config.js', './js/core/contract.js', './js/core/events.js', './js/core/router.js',
  './js/core/storage.js', './js/core/sync.js', './js/core/ui.js', './js/core/profile.js', './js/core/exercises.js', './js/core/update.js', './js/core/update-view.js', './js/core/chart.js', './js/core/files.js', './js/core/backup.js', './js/core/backup-view.js',
  './js/core/crypt.js', './js/core/words.js', './js/core/safety.js', './js/core/sync-view.js',
  './js/modules/nutrition/nutrition.js', './js/modules/nutrition/nutrition.css',
  './js/modules/training/training.js', './js/modules/training/training.css',
  './js/modules/ranks/ranks.js', './js/modules/ranks/ranks.css', './js/modules/ranks/logic.js', './js/modules/ranks/standards.js', './js/modules/ranks/views.js', './js/modules/ranks/detail.js', './js/modules/ranks/summary.js', './js/modules/ranks/service.js', './js/modules/ranks/muscles.js', './js/modules/ranks/muscle-art-male.js', './js/modules/ranks/muscle-art-female.js', './js/modules/ranks/figure.js', './js/modules/ranks/card.js', './js/modules/ranks/card-view.js', './js/modules/ranks/balance.js', './js/modules/ranks/pro-view.js', './js/modules/ranks/pro-benchmark.js', './js/modules/ranks/pro-data.js',
  './js/modules/profile/profile.js', './js/modules/profile/profile.css', './js/modules/profile/logic.js', './js/modules/profile/trend.js', './js/modules/profile/views.js',
  './js/modules/nutrition/logic.js', './js/modules/nutrition/off.js', './js/modules/nutrition/tracker.js', './js/modules/nutrition/meals.js', './js/modules/nutrition/meals-view.js', './js/modules/nutrition/week.js', './js/modules/nutrition/week-view.js', './js/modules/nutrition/views.js', './js/modules/nutrition/photo.js', './js/modules/nutrition/photo-view.js',
  './js/modules/training/format.js', './js/modules/training/logic.js', './js/modules/training/plans.js', './js/modules/training/picker.js', './js/modules/training/review.js', './js/modules/training/service.js', './js/modules/training/suggest.js', './js/modules/training/summary.js', './js/modules/training/workout.js',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

const OLD_PAGES = /^fitquest-v(\d|1[0-5])$/; // up to v15 the page does not send 'activate' (below): take over at once, as it was then

self.addEventListener('install', (event) => {
  // 'reload': from the server, not from the browser's own cache, which may still hold the previous files
  event.waitUntil(caches.open(CACHE_VERSION).then((c) => c.addAll(PRECACHE.map((file) => new Request(file, { cache: 'reload' }))))
    .then(() => caches.keys()).then((keys) => (keys.some((k) => OLD_PAGES.test(k)) ? self.skipWaiting() : null)));
});

// Sent by js/core/update.js once the app has started. Taking over earlier could mix the files of a page that is still loading.
self.addEventListener('message', (event) => { if (event.data === 'activate') self.skipWaiting(); });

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
  event.respondWith(fromVersion(req, url));
});

async function fromVersion(req, url) {
  const cache = await caches.open(CACHE_VERSION);
  const page = req.mode === 'navigate';
  const start = new URL('./', self.location).pathname;
  // ignoreSearch: also "?retry=1" of a figure that is loaded again
  const hit = await cache.match(page && url.pathname === `${start}index.html` ? './' : req, { ignoreSearch: true });
  if (hit) return hit;
  try { return await fetch(req); }
  catch { return (page && await cache.match('./')) || Response.error(); }
}
