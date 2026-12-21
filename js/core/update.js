// App updates: registers sw.js and looks for a new version while the app stays open. Owner: Architect.
// The browser itself only looks when the app is opened. Here: when the app comes to the foreground, at most once per hour;
// earlier after an update that failed, and when the connection is back.
// Never reloads the page: a new version is only fetched and made ready (this runs when all files of the page are loaded, so
// nothing is mixed) and shows the next time the app is opened.
const HOUR = 3_600_000;
const MINUTE = 60_000;

/** container = navigator.serviceWorker. Resolves when the worker is registered (or could not be). */
export function watchUpdates({ container, doc = document, win = window, online = () => navigator.onLine !== false, now = Date.now }) {
  let reg = null;
  let last = now(); // opening the app is a check of its own
  let failed = !online();
  let busy = false;

  /** Notices whether the files of a new version all arrived; if not, the browser drops it and the old one stays. */
  function watch(worker) {
    if (!worker) return;
    let installed = false;
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') { installed = true; worker.postMessage('activate'); }
      if (worker.state === 'redundant' && !installed) failed = true;
    });
  }

  async function register() {
    const r = await container.register('./sw.js');
    if (r === reg) return;
    reg = r;
    r.addEventListener('updatefound', () => watch(r.installing));
    watch(r.installing);
    r.waiting?.postMessage('activate'); // complete, but the app was closed before it could take over
  }

  async function check(gap) {
    if (busy || !online() || now() - last < gap) return;
    busy = true;
    last = now();
    failed = false;
    try { await (reg?.active ? reg.update() : register()); }
    catch { failed = true; } // e.g. no connection after all: the version in the cache keeps running
    busy = false;
  }

  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') check(failed ? MINUTE : HOUR); });
  win.addEventListener('online', () => check(failed ? 0 : MINUTE));
  return register().catch((e) => { failed = true; console.warn('[app] service worker not registered', e); });
}
