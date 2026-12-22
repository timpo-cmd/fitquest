// Safety copy on this device, made before sync merges this device with others for the first time (or with a new code).
// Owner: Architect. IndexedDB "fitquest-safety" (separate from localStorage, so it does not take its ~5 MB). The newest 3 stay.
// A copy is a full backup (store.exportAll), so it is restored like an imported backup.
const DB = 'fitquest-safety';
const STORE = 'copies';
const KEEP = 3;

const done = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

export function createSafety({ idb = globalThis.indexedDB, now = () => Date.now() } = {}) {
  let db = null;
  function connect() {
    if (!idb) return Promise.reject(new Error('No IndexedDB'));
    db ??= new Promise((resolve, reject) => {
      const req = idb.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'at' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => { db = null; reject(req.error); };
      req.onblocked = () => { db = null; reject(new Error('IndexedDB blocked')); };
    });
    return db;
  }
  async function tx(mode, fn) {
    const t = (await connect()).transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    await new Promise((resolve, reject) => { t.oncomplete = resolve; t.onerror = () => reject(t.error); t.onabort = () => reject(t.error ?? new Error('aborted')); });
    return out;
  }
  return {
    /** Stores the backup; resolves with its time once it is really written. */
    async save(dump) {
      const at = now();
      await tx('readwrite', (s) => { s.put({ at, dump: JSON.stringify(dump) }); });
      const keys = await tx('readonly', (s) => done(s.getAllKeys()));
      const old = keys.sort((a, b) => b - a).slice(KEEP);
      if (old.length) await tx('readwrite', (s) => old.forEach((k) => s.delete(k)));
      return at;
    },
    /** { at, dump } of the newest copy, or null. */
    async latest() {
      const all = await tx('readonly', (s) => done(s.getAll()));
      const last = all.sort((a, b) => b.at - a.at)[0];
      return last ? { at: last.at, dump: JSON.parse(last.dump) } : null;
    },
  };
}

/** Same interface in memory (tests). */
export function memorySafety({ now = () => Date.now(), fail = false } = {}) {
  const copies = [];
  return {
    copies,
    async save(dump) { if (fail) throw new Error('no space'); const at = now(); copies.push({ at, dump: JSON.parse(JSON.stringify(dump)) }); copies.splice(0, Math.max(0, copies.length - KEEP)); return at; },
    async latest() { return copies.at(-1) ?? null; },
  };
}
