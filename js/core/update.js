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

// ---- "Check for updates" in Settings (the person taps it, so nothing here happens by itself) ----
const versionNumber = (name) => Number(/^fitquest-v(\d+)$/.exec(name)?.[1]) || 0;

/** Highest app version among the caches (sw.js: CACHE_VERSION = 'fitquest-v<number>'); 0 if there is none. */
async function newestVersion(cachesApi) {
  try { return Math.max(0, ...(await cachesApi.keys()).map(versionNumber)); } catch { return 0; }
}

/**
 * Looks for a new version at the server, waits until it is complete and active, and says what the person has:
 * { state: 'current' | 'ready' | 'offline' | 'failed' | 'unsupported', running, newest }.
 * "running" = the version this page was started from (read at creation, before a new one can take over).
 */
export function createUpdateCheck({ container, cachesApi = globalThis.caches, online = () => navigator.onLine !== false, timeoutMs = 30_000 }) {
  const running = newestVersion(cachesApi);

  const reached = (worker, done, ms) => new Promise((resolve) => {
    const finish = () => { clearTimeout(timer); worker.removeEventListener('statechange', look); resolve(worker.state); };
    const look = () => { if (done(worker.state)) finish(); };
    const timer = setTimeout(finish, ms);
    worker.addEventListener('statechange', look);
    look();
  });

  /** True when the new worker installed completely (a broken download makes it "redundant"). */
  async function settle(worker) {
    if (await reached(worker, (s) => s !== 'installing', timeoutMs) === 'redundant') return false;
    if (worker.state === 'installed') {
      worker.postMessage('activate');
      await reached(worker, (s) => s !== 'installed', 5000); // taken over; if it takes long the files are ready anyway
    }
    return worker.state !== 'installing';
  }

  return {
    running,
    /** The newest version cached right now (for a first visit, where `running` was still empty at the start). */
    current: () => newestVersion(cachesApi),
    async run() {
      let was = await running;
      if (!was) was = await newestVersion(cachesApi); // first visit: the version that installed since the page started is the one running
      const result = (state, newest = was) => ({ state, running: was, newest });
      if (!container?.getRegistration) return result('unsupported');
      if (!online()) return result('offline');
      try {
        const reg = await container.getRegistration();
        if (!reg) return result('unsupported');
        await reg.update();
        const worker = reg.installing ?? reg.waiting;
        if (worker && !await settle(worker)) return result('failed');
      } catch { return result('failed'); }
      const newest = Math.max(was, await newestVersion(cachesApi));
      return result(newest > was ? 'ready' : 'current', newest);
    },
  };
}
