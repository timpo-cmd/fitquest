// FitQuest versioned local storage layer. Owner: Architect.
// Local-first: everything lives in localStorage under the "fq:" prefix.
// Sync-ready: every record carries id/createdAt/updatedAt/rev/deletedAt (tombstones),
// every write lands in a compacted outbox that a future sync adapter (js/core/sync.js) drains.
// See docs/CONTRACT.md -> "Storage".

export const SCHEMA_VERSION = 1;
// 'gamification' stays so old backups (and their data) still import after the switch to ranks.
export const MODULES = ['core', 'nutrition', 'training', 'gamification', 'profile', 'ranks'];
const PREFIX = 'fq:';
const META_KEY = PREFIX + 'meta';
const OUTBOX_KEY = PREFIX + 'outbox';
/** Every `{ local: true }` name of the app: importAll / clearAll must never queue these for sync. */
export const LOCAL_KEYS = [
  'fq:d:core:eventLog', 'fq:d:training:activeWorkout', 'fq:d:training:planDraft', 'fq:d:training:announced',
  'fq:d:nutrition:profile', 'fq:d:nutrition:photoConsent', 'fq:d:ranks:ledger', 'fq:d:ranks:tiers', 'fq:d:core:backup',
];
/** Belongs to this device only: never written into a backup and ignored in one. The other local docs are part of it. */
const NOT_IN_BACKUP = ['fq:d:core:backup'];

// ---------- backends (same tiny interface: get/set/remove/keys) ----------
export function memoryBackend() {
  const m = new Map();
  return {
    get: (k) => (m.has(k) ? m.get(k) : null),
    set: (k, v) => { m.set(k, String(v)); },
    remove: (k) => { m.delete(k); },
    keys: () => [...m.keys()],
  };
}

export function localStorageBackend(ls = globalThis.localStorage) {
  return {
    get: (k) => ls.getItem(k),
    set: (k, v) => {
      try { ls.setItem(k, v); }
      catch (e) { throw new Error('Not saved: the storage of this device is full or blocked.', { cause: `${k}: ${e.message}` }); }
    },
    remove: (k) => ls.removeItem(k),
    keys: () => Array.from({ length: ls.length }, (_, i) => ls.key(i)),
  };
}

// ---------- helpers ----------
export function newId(prefix = '') {
  const rnd = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
      });
  return prefix ? `${prefix}-${rnd}` : rnd;
}

function assertModule(module) {
  if (!MODULES.includes(module)) throw new Error(`Unknown storage module "${module}" (allowed: ${MODULES.join(', ')})`);
}
function assertName(name) {
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name)) throw new Error(`Invalid storage name "${name}"`);
}

// ---------- validation ----------
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isMeta = (m) => isObject(m) && typeof m.deviceId === 'string' && isObject(m.modules) && Number.isInteger(m.outboxSeq);

function isValidEntry(key, value) {
  if (key === META_KEY) return isMeta(value) && Number.isInteger(value.schemaVersion);
  if (key === OUTBOX_KEY) return Array.isArray(value) && value.every(isObject);
  const [, kind, module, name, ...rest] = key.split(':');
  if (rest.length || !MODULES.includes(module) || !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name ?? '')) return false;
  if (kind === 'c') return isObject(value) && Object.entries(value).every(([id, r]) => isObject(r) && r.id === id);
  if (kind !== 'd' || !isObject(value) || !('value' in value)) return false;
  if (value.deletedAt) return value.value === null; // removed by "reset"
  // core docs are read while the app starts
  if (module === 'core' && name === 'eventLog') return Array.isArray(value.value) && value.value.every(isObject);
  if (module === 'core' && name === 'settings') return isObject(value.value);
  return true;
}

/** Returns the [key, value] pairs of a backup, or throws if any part of it is malformed. */
function checkBackup(dump) {
  if (!isObject(dump) || dump.app !== 'fitquest' || !isObject(dump.data) || !Number.isInteger(dump.schemaVersion)) {
    throw new Error('Not a FitQuest export');
  }
  if (dump.schemaVersion > SCHEMA_VERSION) throw new Error('Export is from a newer FitQuest version');
  const entries = Object.entries(dump.data).filter(([k]) => k.startsWith(PREFIX) && !NOT_IN_BACKUP.includes(k));
  const bad = entries.find(([k, v]) => !isValidEntry(k, v));
  if (bad) throw new Error(`Damaged FitQuest backup (bad entry "${bad[0]}")`);
  return entries;
}

// ---------- store ----------
export function createStore({ backend = localStorageBackend(), now = () => Date.now() } = {}) {
  const listeners = new Set();
  const read = (k, fallback) => {
    const raw = backend.get(k);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  };
  let undo = null; // while a transaction runs: key → stored text before it
  const write = (k, v) => {
    if (undo && !undo.has(k)) undo.set(k, backend.get(k));
    backend.set(k, JSON.stringify(v));
  };

  // meta (missing or damaged fields are filled in, so bad data cannot stop the app from starting)
  let meta = read(META_KEY, null);
  if (!isMeta(meta)) {
    const old = isObject(meta) ? meta : {};
    meta = {
      schemaVersion: SCHEMA_VERSION, createdAt: now(), ...old,
      deviceId: typeof old.deviceId === 'string' ? old.deviceId : newId('dev'),
      modules: isObject(old.modules) ? old.modules : {},
      outboxSeq: Number.isInteger(old.outboxSeq) ? old.outboxSeq : 0,
    };
    write(META_KEY, meta);
  }
  const saveMeta = () => write(META_KEY, meta);
  const reloadMeta = () => { meta = read(META_KEY, meta); return meta; };

  let held = null; // changes of a running transaction: listeners hear of them once everything is stored
  function notify(change) {
    if (held) { held.push(change); return; }
    for (const fn of listeners) { try { fn(change); } catch (e) { console.error('[store] listener failed', e); } }
  }

  /** Appends changes to the outbox in one write. Compaction: only the latest change per record is kept. */
  function enqueue(changes) {
    if (!changes.length) return;
    reloadMeta();
    const entries = changes.map((change) => {
      meta.outboxSeq = (meta.outboxSeq || 0) + 1;
      const key = `${change.kind}:${change.module}:${change.name}:${change.id ?? ''}`;
      return { ...change, key, seq: meta.outboxSeq, ts: now(), deviceId: meta.deviceId };
    });
    saveMeta();
    const replaced = new Set(entries.map((c) => c.key));
    const stored = read(OUTBOX_KEY, []);
    write(OUTBOX_KEY, [...(Array.isArray(stored) ? stored : []).filter((c) => !replaced.has(c.key)), ...entries]);
  }

  function recordChange(change, local) {
    if (!local) enqueue([change]);
    notify(change);
  }

  // ---------- bulk changes (import, reset) ----------
  const version = (v) => (Number.isInteger(v) ? v : 0);
  /** Same content? Versions and timestamps of the write itself do not count as a difference. */
  const sameRecord = (a, b) => {
    if (a.deletedAt || b.deletedAt) return !!a.deletedAt === !!b.deletedAt;
    const content = ({ updatedAt: _t, rev: _r, ...rest }) => JSON.stringify(rest);
    return content(a) === content(b);
  };

  /** Overwrites a collection with `next`; records that are missing there get a tombstone. */
  function replaceCollection(key, next, changes) {
    const [, , module, name] = key.split(':');
    const stored = read(key, {});
    const prev = isObject(stored) ? stored : {};
    const t = now();
    const map = {};
    for (const id of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      const old = isObject(prev[id]) ? prev[id] : null;
      const incoming = Object.hasOwn(next, id) ? next[id] : null;
      if (old && (incoming ? sameRecord(old, incoming) : old.deletedAt)) { map[id] = old; continue; }
      if (!incoming && !old) continue;
      const rec = { ...(incoming ?? old), updatedAt: t, rev: Math.max(version(old?.rev), version(incoming?.rev)) + 1 };
      if (!incoming) rec.deletedAt = t;
      map[id] = rec;
      if (!LOCAL_KEYS.includes(key)) changes.push({ kind: 'collection', module, name, id, op: rec.deletedAt ? 'delete' : 'put' });
    }
    write(key, map);
  }

  /** Overwrites a doc with `next` ({ value, ... }). Local docs are copied as they are. */
  function replaceDoc(key, next, changes) {
    if (LOCAL_KEYS.includes(key)) { write(key, next); return; }
    const [, , module, name] = key.split(':');
    const old = read(key, null);
    if (old && !old.deletedAt === !next.deletedAt && JSON.stringify(old.value) === JSON.stringify(next.value)) return;
    const t = now();
    const rev = Math.max(version(old?.rev), version(next.rev)) + 1;
    write(key, { value: next.value, updatedAt: t, rev, ...(next.deletedAt ? { deletedAt: t } : {}) });
    changes.push({ kind: 'doc', module, name, op: next.deletedAt ? 'delete' : 'put' });
  }

  function collection(module, name, { local = false } = {}) {
    assertModule(module); assertName(name);
    const key = `${PREFIX}c:${module}:${name}`;
    const load = () => read(key, {});
    return {
      get(id) { const r = load()[id]; return r && !r.deletedAt ? r : null; },
      all({ includeDeleted = false } = {}) {
        const list = Object.values(load());
        return (includeDeleted ? list : list.filter((r) => !r.deletedAt))
          .sort((a, b) => a.createdAt - b.createdAt || String(a.id).localeCompare(String(b.id)));
      },
      where(pred) { return this.all().filter(pred); },
      put(record) { return transaction(() => {
        const map = load();
        const t = now();
        const id = record.id ?? newId();
        const prev = map[id];
        const rec = {
          ...record,
          id,
          createdAt: prev?.createdAt ?? record.createdAt ?? t,
          updatedAt: t,
          rev: (prev?.rev ?? 0) + 1,
          deletedAt: null,
        };
        map[id] = rec;
        write(key, map);
        recordChange({ kind: 'collection', module, name, id, op: 'put' }, local);
        return rec;
      }); },
      remove(id) { return transaction(() => {
        const map = load();
        if (!map[id] || map[id].deletedAt) return false;
        const t = now();
        map[id] = { ...map[id], deletedAt: t, updatedAt: t, rev: map[id].rev + 1 };
        write(key, map);
        recordChange({ kind: 'collection', module, name, id, op: 'delete' }, local);
        return true;
      }); },
      /** Physically drop tombstones older than `olderThanMs` (only after sync acked them). */
      purge(olderThanMs = 0) {
        const map = load(); const limit = now() - olderThanMs;
        for (const [id, r] of Object.entries(map)) if (r.deletedAt && r.deletedAt <= limit) delete map[id];
        write(key, map);
      },
    };
  }

  function doc(module, name, { local = false } = {}) {
    assertModule(module); assertName(name);
    const key = `${PREFIX}d:${module}:${name}`;
    return {
      get(fallback = null) { const d = read(key, null); return d && !d.deletedAt ? d.value : fallback; },
      meta() { return read(key, null); },
      /** The stored text: cheap to compare, so a cache can tell whether anyone (import, another tab) changed the doc. */
      raw() { return backend.get(key); },
      set(value) { return transaction(() => {
        const prev = read(key, null);
        write(key, { value, updatedAt: now(), rev: (prev?.rev ?? 0) + 1 });
        recordChange({ kind: 'doc', module, name, op: 'put' }, local);
        return value;
      }); },
      update(fn, fallback = null) { return this.set(fn(this.get(fallback))); },
    };
  }

  /**
   * put, remove and set are transactions of their own; this one is for several of them together.
   * Runs fn(); every write in it counts or none: if one fails (storage full), all touched keys get back exactly what they
   * held before and the error is thrown on. fn must be synchronous and must not send events (send them afterwards).
   */
  function transaction(fn) {
    if (undo) return fn(); // part of the transaction that is already running
    undo = new Map();
    held = [];
    let changes = [];
    try {
      const result = fn();
      changes = held;
      return result;
    } catch (e) {
      for (const k of undo.keys()) backend.remove(k); // first: frees the space the old values need
      for (const [k, raw] of undo) if (raw != null) backend.set(k, raw);
      reloadMeta();
      throw e;
    } finally {
      undo = null;
      held = null;
      changes.forEach(notify);
    }
  }

  /** migrations: { [toVersion]: (store) => void }. Runs pending ones in ascending order, once. */
  function migrate(module, migrations) {
    assertModule(module);
    reloadMeta();
    const current = meta.modules[module] ?? 1;
    const pending = Object.keys(migrations).map(Number).filter((v) => v > current).sort((a, b) => a - b);
    for (const v of pending) {
      migrations[v](api);
      reloadMeta();
      meta.modules[module] = v;
      saveMeta();
    }
    if (meta.modules[module] == null) { meta.modules[module] = current; saveMeta(); }
    return meta.modules[module];
  }

  const api = {
    schemaVersion: SCHEMA_VERSION,
    meta: () => ({ ...reloadMeta() }),
    collection,
    doc,
    migrate,
    transaction,
    outbox: () => read(OUTBOX_KEY, []),
    ackOutbox(uptoSeq) { write(OUTBOX_KEY, read(OUTBOX_KEY, []).filter((c) => c.seq > uptoSeq)); },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** When the own entries (records of all synced collections, without deleted ones) began and last changed: { first, last }, null = none. */
    dataSpan() {
      let first = null;
      let last = null;
      for (const k of backend.keys()) {
        if (!k.startsWith(`${PREFIX}c:`) || LOCAL_KEYS.includes(k)) continue;
        for (const r of Object.values(read(k, {}) ?? {})) {
          if (!r || r.deletedAt) continue;
          const made = r.createdAt ?? r.updatedAt;
          const changed = r.updatedAt ?? r.createdAt;
          if (Number.isFinite(made) && (first === null || made < first)) first = made;
          if (Number.isFinite(changed) && (last === null || changed > last)) last = changed;
        }
      }
      return { first, last };
    },
    exportAll() {
      const data = {};
      for (const k of backend.keys()) if (k.startsWith(PREFIX) && !NOT_IN_BACKUP.includes(k)) data[k] = read(k, null);
      return { app: 'fitquest', schemaVersion: SCHEMA_VERSION, exportedAt: now(), data };
    },
    /**
     * Overwrites the data with a backup. Every difference is a change of this device and goes to the
     * outbox; device id and pending changes stay (the backup's own outbox is not taken over).
     */
    importAll(dump) {
      const entries = checkBackup(dump); // throws before anything is written
      const data = entries.filter(([k]) => k !== META_KEY && k !== OUTBOX_KEY);
      const before = [...data.map(([k]) => k), META_KEY, OUTBOX_KEY].map((k) => [k, backend.get(k)]);
      try {
        const changes = [];
        for (const [k, v] of data) (k.startsWith(`${PREFIX}c:`) ? replaceCollection : replaceDoc)(k, v, changes);
        const imported = entries.find(([k]) => k === META_KEY)?.[1];
        if (imported) { // the imported data has the backup's shape, so take over its migration versions
          reloadMeta();
          meta.modules = { ...meta.modules, ...imported.modules };
          saveMeta();
        }
        enqueue(changes);
      } catch (e) { // e.g. storage full half way: put the old values back
        for (const [k] of before) backend.remove(k);
        for (const [k, raw] of before) if (raw != null) backend.set(k, raw);
        reloadMeta();
        throw e;
      }
      notify({ kind: 'import', module: 'core', name: '*', op: 'put' });
    },
    /**
     * Wipes all FitQuest data (settings -> "reset app"). Synced records stay as empty tombstones with a
     * 'delete' in the outbox, so a later sync does not bring them back; device-only data is removed.
     */
    clearAll() {
      const keys = backend.keys().filter((k) => k.startsWith(PREFIX) && k !== META_KEY && k !== OUTBOX_KEY);
      const synced = keys.filter((k) => /^fq:[cd]:/.test(k) && !LOCAL_KEYS.includes(k));
      for (const k of keys) if (!synced.includes(k)) backend.remove(k); // first: frees space if storage is full
      const changes = [];
      const t = now();
      for (const key of synced) {
        const [, kind, module, name] = key.split(':');
        const stored = read(key, null);
        if (!isObject(stored)) { backend.remove(key); continue; }
        if (kind === 'd') {
          if (stored.deletedAt) continue;
          write(key, { value: null, updatedAt: t, rev: version(stored.rev) + 1, deletedAt: t });
          changes.push({ kind: 'doc', module, name, op: 'delete' });
          continue;
        }
        const map = {};
        for (const [id, r] of Object.entries(stored)) {
          const gone = !!r?.deletedAt;
          map[id] = {
            id, createdAt: r?.createdAt ?? t, updatedAt: gone ? r.updatedAt : t,
            rev: version(r?.rev) + (gone ? 0 : 1), deletedAt: gone ? r.deletedAt : t,
          };
          if (!gone) changes.push({ kind: 'collection', module, name, id, op: 'delete' });
        }
        write(key, map);
      }
      enqueue(changes);
    },
  };
  return api;
}
