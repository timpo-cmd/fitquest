// FitQuest sync between the user's own devices (opt-in). No DOM (screens: sync-view.js). Owner: Architect.
// Server: POST /api/sync (netlify/sync-core.mjs). Everything that leaves the device is encrypted here (crypt.js).
//
// Device-only doc fq:d:core:sync (never synced, never in a backup):
//   { on, keyRaw, token, hash, cursor, epoch, joined, status, lastOk, lastTry, next: { keyRaw, token, hash } | null }
//   status: ok | offline | error | locked (code refused) | too_big | not_set_up | wiped | change_pending
// One run = one request: this device's changes go up (all of them while it has not joined yet), the other devices' come down
// and are merged (store.applyRemote, last change wins). Refused (401/413/503/409) = stop until the user acts: never retried
// by itself. Offline / busy server = later, with growing pauses (startAuto).
import { deriveKeys, importKey, seal, open, parseCode, newCode, CODE_WORDS } from './crypt.js';
import { LOCAL_KEYS } from './storage.js';

export const MAX_BODY = 1_048_576;
export const AUTO = Object.freeze({ firstMs: 1500, debounceMs: 20_000, minGapMs: 15_000, visibleGapMs: 60_000, busyMs: 60_000,
  backoffMs: [60_000, 120_000, 300_000, 900_000, 3_600_000] });
const STOPPED = ['locked', 'too_big', 'not_set_up', 'wiped'];

/** fetch → (body, token) => { status, body }. Throws when there is no connection. */
export function httpAdapter({ url = '/api/sync', fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  return async (body, token) => {
    const res = await fetchFn(url, {
      method: 'POST', cache: 'no-store', credentials: 'omit',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    return { status: res.status, body: data };
  };
}

export function createSync({ store, http = null, safety = null, now = () => Date.now(), kdf = {}, onApplied = () => {} }) {
  const doc = store.doc('core', 'sync', { local: true });
  const keyCache = new Map();
  let running = null;

  function state() {
    const s = doc.get(null) ?? {};
    const keys = (k) => (k && typeof k.keyRaw === 'string' && typeof k.token === 'string' && typeof k.hash === 'string' ? { keyRaw: k.keyRaw, token: k.token, hash: k.hash } : null);
    const own = keys(s);
    return {
      on: s.on === true && !!own, ...(own ?? {}), cursor: s.cursor ?? null, epoch: s.epoch ?? null, joined: s.joined === true,
      status: typeof s.status === 'string' ? s.status : 'ok', lastOk: s.lastOk ?? null, lastTry: s.lastTry ?? null, next: keys(s.next),
    };
  }
  const save = (patch) => { const s = { ...state(), ...patch }; doc.set(s); return s; };
  const keyOf = async (raw) => { if (!keyCache.has(raw)) keyCache.set(raw, await importKey(raw)); return keyCache.get(raw); };

  /** The outbox with the current record / doc of each change (what a package carries). */
  function pendingChanges() {
    return store.outbox().map((c) => {
      if (c.kind === 'collection') {
        const rec = store.collection(c.module, c.name).all({ includeDeleted: true }).find((r) => r.id === c.id) ?? null;
        return { ...c, record: rec };
      }
      if (c.kind === 'doc') return { ...c, value: store.doc(c.module, c.name).meta() };
      return c;
    });
  }
  const packChanges = () => pendingChanges()
    .map((c) => ({ kind: c.kind, module: c.module, name: c.name, ...(c.id !== undefined ? { id: c.id } : {}), rec: c.record ?? c.value }))
    .filter((c) => c.rec && (c.kind === 'collection' || c.kind === 'doc'));

  async function makePack(keyRaw, full) {
    const changes = full ? store.syncState() : packChanges();
    if (!changes.length) return null;
    const pack = await seal(await keyOf(keyRaw), { v: 1, from: store.meta().deviceId, at: now(), full, changes });
    if (pack.length > MAX_BODY - 4096) throw Object.assign(new Error('too big'), { status: 'too_big' });
    return pack;
  }

  async function merge(keyRaw, packs) {
    const key = await keyOf(keyRaw);
    const changes = [];
    for (const p of Array.isArray(packs) ? packs : []) {
      try {
        const v = await open(key, p.data);
        if (v?.v === 1 && Array.isArray(v.changes)) changes.push(...v.changes);
      } catch { /* not ours (another code) or damaged: skipped */ }
    }
    const r = changes.length ? store.applyRemote(changes) : { applied: 0, modules: [] };
    if (r.applied) { try { onApplied(r.modules); } catch (err) { console.error('[sync] after merge', err); } }
    return r;
  }

  async function ask(body, token) {
    if (!http) return { status: 0, offline: true };
    try { return await http(body, token); } catch { return { status: 0, offline: true }; }
  }
  const statusOf = (res) => (res.offline ? 'offline' : res.status === 401 ? 'locked' : res.status === 413 ? 'too_big'
    : res.status === 503 && res.body?.error === 'not_set_up' ? 'not_set_up' : 'error');

  /** Locks the cloud copy into one package once the server asks for it (more than 100). */
  async function compact(s) {
    const pack = await makePack(s.keyRaw, true);
    if (!pack) return;
    const res = await ask({ op: 'compact', device: store.meta().deviceId, upto: s.cursor, pack }, s.token);
    if (res.status === 200) save({ cursor: res.body.cursor });
  }

  async function once({ manual }) {
    let s = state();
    if (!s.on) return { status: 'off' };
    if (s.next) { const r = await resolveChange(); if (r.status !== 'ok') return r; s = state(); }
    if (!manual && (STOPPED.includes(s.status) || s.status === 'change_pending')) return { status: s.status };
    save({ lastTry: now() });
    const seq = store.meta().outboxSeq;
    const full = !s.joined;
    let pack;
    try { pack = await makePack(s.keyRaw, full); } catch (e) { if (e.status) { save({ status: e.status }); return { status: e.status }; } throw e; }
    const device = store.meta().deviceId;
    let res = await ask({ op: 'sync', device, cursor: s.cursor, epoch: s.epoch, join: full, ...(pack ? { pack } : {}) }, s.token);
    if (res.status === 507) { await compact(s); res = await ask({ op: 'sync', device, cursor: s.cursor, epoch: s.epoch, join: full, ...(pack ? { pack } : {}) }, s.token); }
    if (res.status !== 200) { const status = statusOf(res); save({ status }); return { status }; }
    if (res.body?.wiped) { doc.set({ on: false, status: 'wiped' }); return { status: 'wiped' }; }
    const { applied, modules } = await merge(s.keyRaw, res.body.packs);
    store.ackOutbox(seq);
    s = save({ cursor: res.body.cursor, joined: true, ...(full ? { epoch: res.body.epoch ?? s.epoch } : {}), status: 'ok', lastOk: now() });
    if (res.body.compact) { try { await compact(s); } catch (err) { console.warn('[sync] packing failed', err); } }
    return { status: 'ok', applied, modules };
  }

  /** One sync now. Several calls at once share one run. */
  function run({ manual = false } = {}) {
    running ??= once({ manual }).finally(() => { running = null; });
    return running;
  }

  /** Turns sync on with a code (also "Enter the current sync code"). Saves a safety copy first, then joins. */
  async function turnOn(input) {
    const { words, unknown } = parseCode(input);
    if (unknown.length) return { ok: false, reason: 'unknown_words', unknown };
    if (words.length !== CODE_WORDS) return { ok: false, reason: 'length' };
    const keys = await deriveKeys(words, kdf);
    // first only ask whether the code counts (no data, no packages back), so a wrong code leaves nothing behind
    const probe = await ask({ op: 'sync', device: store.meta().deviceId, cursor: '9999999999999', epoch: '9999999999999', join: false }, keys.token);
    if (probe.status === 401) return { ok: false, reason: 'wrong_code' };
    if (probe.status === 503 && probe.body?.error === 'not_set_up') return { ok: false, reason: 'not_set_up' };
    if (store.syncState().some((c) => !c.rec.deletedAt)) {
      try { await safety.save(store.exportAll()); } catch { return { ok: false, reason: 'no_copy' }; }
    }
    const before = state();
    doc.set({ on: true, ...keys, cursor: null, epoch: null, joined: false, status: 'ok', lastOk: before.lastOk, next: null });
    const r = await run({ manual: true });
    if (r.status === 'locked' || r.status === 'not_set_up') { doc.set({ on: false, status: r.status }); return { ok: false, reason: r.status === 'locked' ? 'wrong_code' : 'not_set_up' }; }
    return { ok: true, status: r.status };
  }

  /** Stops syncing and forgets the code. The data on this device stays. */
  function turnOff() { doc.set({ on: false, status: 'ok' }); }

  /** Deletes every package in the cloud; the other devices stop by themselves at their next sync. */
  async function deleteCloud() {
    const s = state();
    if (!s.on) return { ok: false, reason: 'off' };
    const res = await ask({ op: 'wipe' }, s.token);
    if (res.status !== 200) return { ok: false, reason: res.status === 409 ? 'changed_elsewhere' : statusOf(res) };
    turnOff();
    return { ok: true, deleted: res.body.deleted };
  }

  // ---- changing the code: the device keeps the new keys (next) before it asks, so it always knows which code is valid ----
  function promote(s, patch) {
    save({ keyRaw: s.next.keyRaw, token: s.next.token, hash: s.next.hash, next: null, status: 'ok', ...patch });
  }
  async function finishChange() {
    const s = state();
    let pack;
    try { pack = await seal(await keyOf(s.next.keyRaw), { v: 1, from: store.meta().deviceId, at: now(), full: true, changes: store.syncState() }); }
    catch (err) { save({ status: 'change_pending' }); throw err; }
    if (pack.length > MAX_BODY - 4096) { save({ status: 'change_pending' }); return { ok: false, reason: 'too_big' }; }
    const res = await ask({ op: 'rotate', device: store.meta().deviceId, hash: s.next.hash, pack }, s.token);
    if (res.status === 200) { promote(s, { cursor: res.body.cursor, epoch: res.body.epoch, joined: true, lastOk: now() }); return { ok: true }; }
    if (res.status === 409) { save({ next: null, status: 'locked' }); return { ok: false, reason: 'changed_elsewhere' }; }
    if (res.status === 401) { const r = await resolveChange(); return r.status === 'ok' ? { ok: true } : { ok: false, reason: 'changed_elsewhere' }; }
    save({ status: 'change_pending' });
    return { ok: false, reason: statusOf(res) };
  }

  /** After an interruption: which code counts now? new → use it; old → "Try again"; neither → locked. */
  async function resolveChange() {
    const s = state();
    if (!s.next) return { status: s.status };
    const device = store.meta().deviceId;
    const fresh = await ask({ op: 'sync', device, cursor: null, epoch: null, join: false }, s.next.token);
    if (fresh.status === 200) { promote(s, { joined: false, cursor: null }); return { status: 'ok' }; }
    if (fresh.offline) { save({ status: 'change_pending' }); return { status: 'offline' }; }
    if (fresh.status !== 401) { save({ status: 'change_pending' }); return { status: 'change_pending' }; }
    const old = await ask({ op: 'sync', device, cursor: s.cursor, epoch: s.epoch, join: false }, s.token);
    if (old.status === 200) { save({ status: 'change_pending' }); return { status: 'change_pending' }; }
    if (old.status === 401) { save({ next: null, status: 'locked' }); return { status: 'locked' }; }
    save({ status: 'change_pending' });
    return { status: old.offline ? 'offline' : 'change_pending' };
  }

  return {
    state,
    isOn: () => state().on,
    enabled: () => state().on,
    pendingCount: () => store.outbox().length,
    pendingChanges,
    run,
    turnOn,
    turnOff,
    deleteCloud,
    newCode: () => newCode(),
    /** words: the new code, already confirmed by the user. Syncs with the old code first, so nothing is left behind. */
    async changeCode(words) {
      const s = state();
      if (!s.on || s.next) return { ok: false, reason: s.next ? 'pending' : 'off' };
      const r = await run({ manual: true });
      if (r.status !== 'ok') return { ok: false, reason: r.status };
      save({ next: await deriveKeys(words, kdf) });
      return finishChange();
    },
    /** "Try again" after an interrupted change (same new code). */
    async retryChange() {
      const r = await resolveChange();
      if (r.status === 'ok') return { ok: true };
      if (r.status !== 'change_pending') return { ok: false, reason: r.status === 'locked' ? 'changed_elsewhere' : r.status };
      const old = state();
      const pulled = await ask({ op: 'sync', device: store.meta().deviceId, cursor: old.cursor, epoch: old.epoch, join: false }, old.token);
      if (pulled.status === 200) { await merge(old.keyRaw, pulled.body.packs); save({ cursor: pulled.body.cursor }); }
      return finishChange();
    },
    /** "Keep old code": forget the unfinished change (only offered while the old code still counts). */
    keepOldCode() { save({ next: null, status: 'ok' }); },
  };
}

/**
 * Runs sync by itself: at the start, when the app comes back to the front (at most once a minute), right before it goes to
 * the back if something is pending, when the connection returns, and 20 s after the last change. Never while busy().
 */
export function startAuto({ sync, store, busy = () => false, win = globalThis.window, doc = globalThis.document, now = () => Date.now(), timers = globalThis }) {
  let timer = null;
  let due = Infinity;
  let failures = 0;
  let last = -Infinity;
  const localKey = (c) => `fq:${c.kind === 'doc' ? 'd' : 'c'}:${c.module}:${c.name}`;

  function at(ms) {
    const when = now() + ms;
    if (timer && when >= due) return;
    timers.clearTimeout(timer);
    due = when;
    timer = timers.setTimeout(() => { timer = null; due = Infinity; return go(); }, ms);
  }
  async function go({ urgent = false } = {}) {
    if (!sync.isOn()) return;
    if (busy()) { at(AUTO.busyMs); return; }
    const gap = now() - last;
    if (!urgent && gap < AUTO.minGapMs) { at(AUTO.minGapMs - gap); return; }
    last = now();
    let r;
    try { r = await sync.run(); } catch (err) { console.warn('[sync] run failed', err); r = { status: 'error' }; }
    if (r.status === 'error' || r.status === 'offline') at(AUTO.backoffMs[Math.min(failures++, AUTO.backoffMs.length - 1)]);
    else failures = 0;
  }
  const off = store.subscribe((c) => {
    if (c.kind === 'sync' || c.kind === 'import' || LOCAL_KEYS.includes(localKey(c))) return;
    if (failures === 0) at(AUTO.debounceMs);
  });
  const onVisible = () => {
    if (doc.visibilityState === 'hidden') { if (store.outbox().length && failures === 0) go({ urgent: true }); return; }
    if (now() - (sync.state().lastOk ?? 0) > AUTO.visibleGapMs) go();
  };
  const onOnline = () => { failures = 0; go(); };
  doc?.addEventListener('visibilitychange', onVisible);
  win?.addEventListener('online', onOnline);
  at(AUTO.firstMs);
  return {
    now: () => go({ urgent: true }),
    stop() { off(); timers.clearTimeout(timer); doc?.removeEventListener('visibilitychange', onVisible); win?.removeEventListener('online', onOnline); },
  };
}
