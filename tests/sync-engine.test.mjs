// Sync between devices end to end: js/core/sync.js against the real server core (in memory). node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createSync, startAuto, AUTO } from '../js/core/sync.js';
import { memorySafety } from '../js/core/safety.js';
import { deriveKeys, newCode } from '../js/core/crypt.js';
import { createSyncHandler, memoryBlobs } from '../netlify/sync-core.mjs';

const KDF = { iterations: 1000 };
let tick = 1_700_000_000_000;
const now = () => (tick += 7);

async function cloud(limits = {}) {
  const words = newCode();
  const { hash } = await deriveKeys(words, KDF);
  const blobs = memoryBlobs();
  const handle = createSyncHandler({ blobs, accessHash: () => hash, now, limits: { perMinute: 1e6, allPerMinute: 1e6, ...limits } });
  const log = [];
  return { words, code: words.join(' '), blobs, log, handle };
}

function device(c, name) {
  const store = createStore({ backend: memoryBackend(), now });
  const net = { offline: false, loseAnswer: false, sent: 0, fail: null };
  const http = async (body, token) => {
    if (net.offline) throw new TypeError('Failed to fetch');
    if (net.fail?.(body)) throw new TypeError('Failed to fetch');
    net.sent += 1;
    c.log.push(`${name}:${body.op}`);
    const res = await c.handle(new Request('http://x/api/sync', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), { ip: name });
    const out = { status: res.status, body: await res.json() };
    if (net.loseAnswer) { net.loseAnswer = false; throw new TypeError('connection lost'); }
    return out;
  };
  const safety = memorySafety({ now });
  const applied = [];
  const sync = createSync({ store, http, safety, now, kdf: KDF, onApplied: (m) => applied.push(m) });
  return { name, store, sync, net, safety, applied, meals: () => store.collection('nutrition', 'entries') };
}
const names = (d) => d.meals().all().map((e) => e.name).sort();

test('two devices that both have data: after turning sync on, both have everything; a safety copy was made first', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  const pc = device(c, 'pc');
  phone.meals().put({ id: 'p1', name: 'phone breakfast' });
  pc.meals().put({ id: 'c1', name: 'pc dinner' });
  pc.store.doc('nutrition', 'goals').set({ calories: 2400 });
  assert.deepEqual(await phone.sync.turnOn(c.code), { ok: true, status: 'ok' });
  assert.deepEqual(await pc.sync.turnOn(c.code.toUpperCase()), { ok: true, status: 'ok' });
  await phone.sync.run();
  assert.deepEqual(names(phone), ['pc dinner', 'phone breakfast']);
  assert.deepEqual(names(pc), ['pc dinner', 'phone breakfast']);
  assert.deepEqual(phone.store.doc('nutrition', 'goals').get(), { calories: 2400 });
  assert.equal(phone.safety.copies.length, 1);
  assert.equal(phone.safety.copies[0].dump.data['fq:c:nutrition:entries'].p1.name, 'phone breakfast');
  assert.deepEqual(phone.store.outbox(), []);
  assert.ok(phone.applied.length >= 1);
  const stored = JSON.stringify(c.blobs.keys().map((k) => k));
  assert.equal(stored.includes('breakfast'), false);
});

test('offline changes go up later; the same meal changed on two devices ends as the later change on both', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  const pc = device(c, 'pc');
  await phone.sync.turnOn(c.code);
  phone.meals().put({ id: 'm', name: 'oats' });
  await phone.sync.run();
  await pc.sync.turnOn(c.code);
  phone.net.offline = true;
  phone.meals().put({ id: 'm', name: 'oats with milk (phone, offline)' });
  phone.meals().put({ id: 'n', name: 'banana (offline)' });
  assert.equal((await phone.sync.run()).status, 'offline');
  pc.meals().put({ id: 'm', name: 'oats with honey (pc, later)' });
  await pc.sync.run();
  phone.net.offline = false;
  await phone.sync.run();
  await pc.sync.run();
  assert.deepEqual(names(phone), ['banana (offline)', 'oats with honey (pc, later)']);
  assert.deepEqual(names(pc), names(phone));
});

test('a wrong code: one request, refused, sync stays off and the data stays', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  phone.meals().put({ id: 'x', name: 'mine' });
  const r = await phone.sync.turnOn(newCode().join(' '));
  assert.deepEqual(r, { ok: false, reason: 'wrong_code' });
  assert.equal(phone.net.sent, 1);
  assert.equal(phone.safety.copies.length, 0, 'no safety copy for a code that does not count');
  assert.equal(phone.sync.isOn(), false);
  assert.deepEqual(names(phone), ['mine']);
  assert.deepEqual((await phone.sync.turnOn('abacus nonsenseword')).reason, 'unknown_words');
  assert.deepEqual((await phone.sync.turnOn('abacus zoom')).reason, 'length');
});

test('without a safety copy nothing is merged', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  phone.meals().put({ id: 'x', name: 'mine' });
  const store = phone.store;
  const sync = createSync({ store, http: async () => assert.fail('must not send'), safety: memorySafety({ fail: true }), kdf: KDF });
  assert.deepEqual(await sync.turnOn(c.code), { ok: false, reason: 'no_copy' });
  assert.equal(sync.isOn(), false);
});

test('code changed on the phone while the pc was offline with changes: the pc stops, keeps them, and they arrive after the new code', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  const pc = device(c, 'pc');
  await phone.sync.turnOn(c.code);
  await pc.sync.turnOn(c.code);
  pc.net.offline = true;
  pc.meals().put({ id: 'late', name: 'pc offline lunch' });
  await pc.sync.run();
  const fresh = newCode();
  assert.deepEqual(await phone.sync.changeCode(fresh), { ok: true });
  pc.net.offline = false;
  const before = pc.net.sent;
  assert.equal((await pc.sync.run()).status, 'locked');
  assert.equal((await pc.sync.run()).status, 'locked');
  assert.equal(pc.net.sent, before + 1, 'refused once, never again by itself');
  assert.equal(pc.store.outbox().length, 1);
  assert.deepEqual((await pc.sync.turnOn(c.code)).reason, 'wrong_code', 'the old code is dead');
  assert.equal((await pc.sync.turnOn(fresh.join(' '))).ok, true);
  await phone.sync.run();
  assert.deepEqual(names(phone), ['pc offline lunch']);
});

test('change interrupted before the server answered: old code still counts, "Try again" finishes it', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  await phone.sync.turnOn(c.code);
  phone.net.fail = (b) => b.op === 'rotate';
  const fresh = newCode();
  assert.deepEqual(await phone.sync.changeCode(fresh), { ok: false, reason: 'offline' });
  assert.equal(phone.sync.state().status, 'change_pending');
  phone.net.fail = null;
  assert.equal((await phone.sync.run()).status, 'change_pending', 'it knows: the old code still counts');
  assert.deepEqual(await phone.sync.retryChange(), { ok: true });
  const pc = device(c, 'pc');
  assert.equal((await pc.sync.turnOn(fresh.join(' '))).ok, true);
  assert.equal((await device(c, 'tab').sync.turnOn(c.code)).reason, 'wrong_code');
});

test('change done on the server but the answer was lost (app closed): the next run uses the new code by itself', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  phone.meals().put({ id: 'a', name: 'kept' });
  await phone.sync.turnOn(c.code);
  const fresh = newCode();
  let armed = true; // the server does the change, but its answer never arrives
  phone.net.fail = (b) => { if (b.op === 'rotate' && armed) { armed = false; phone.net.loseAnswer = true; } return false; };
  assert.equal((await phone.sync.changeCode(fresh)).ok, false);
  assert.equal(phone.sync.state().status, 'change_pending');
  const r = await phone.sync.run();
  assert.equal(r.status, 'ok');
  assert.equal(phone.sync.state().next, null);
  const pc = device(c, 'pc');
  await pc.sync.turnOn(fresh.join(' '));
  assert.deepEqual(names(pc), ['kept']);
});

test('app closed right after the new code was stored, before anything was sent: "Keep old code" goes on as before', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  await phone.sync.turnOn(c.code);
  const next = await deriveKeys(newCode(), KDF);
  phone.store.doc('core', 'sync', { local: true }).update((s) => ({ ...s, next }));
  assert.equal((await phone.sync.run()).status, 'change_pending');
  phone.sync.keepOldCode();
  assert.equal((await phone.sync.run()).status, 'ok');
});

test('two devices change the code at the same time: only one wins, the other must enter the current code', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  const pc = device(c, 'pc');
  await phone.sync.turnOn(c.code);
  await pc.sync.turnOn(c.code);
  const [a, b] = await Promise.all([phone.sync.changeCode(newCode()), pc.sync.changeCode(newCode())]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  const loser = a.ok ? pc : phone;
  assert.equal((a.ok ? b : a).reason, 'changed_elsewhere');
  assert.equal(loser.sync.state().status, 'locked');
  assert.equal(loser.sync.state().next, null);
});

test('delete cloud data: everything in the cloud goes, the other device stops by itself, all data stays on the devices', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  const pc = device(c, 'pc');
  phone.meals().put({ id: 'a', name: 'meal' });
  await phone.sync.turnOn(c.code);
  await pc.sync.turnOn(c.code);
  const r = await phone.sync.deleteCloud();
  assert.equal(r.ok, true);
  assert.deepEqual(c.blobs.keys(), ['auth']);
  assert.equal(phone.sync.isOn(), false);
  pc.meals().put({ id: 'b', name: 'after' });
  assert.equal((await pc.sync.run()).status, 'wiped');
  assert.equal(pc.sync.isOn(), false);
  assert.deepEqual(c.blobs.keys(), ['auth']);
  assert.deepEqual(names(pc), ['after', 'meal']);
  assert.deepEqual(names(phone), ['meal']);
});

test('many packages are packed into one; a device joining later still gets everything', async () => {
  const c = await cloud({ compactAt: 5, overlapMs: 0 });
  const phone = device(c, 'phone');
  await phone.sync.turnOn(c.code);
  for (let i = 0; i < 8; i++) { phone.meals().put({ id: `m${i}`, name: `meal ${i}` }); await phone.sync.run(); }
  assert.ok(c.blobs.keys().filter((k) => k.startsWith('p/')).length <= 5);
  const pc = device(c, 'pc');
  await pc.sync.turnOn(c.code);
  assert.equal(names(pc).length, 8);
});

test('too big: refused before sending, never sent again by itself', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  await phone.sync.turnOn(c.code);
  const noise = () => Array.from({ length: 300 }, () => Math.random().toString(36)).join('');
  for (let i = 0; i < 500; i++) phone.meals().put({ id: `b${i}`, name: noise() });
  const sent = phone.net.sent;
  assert.equal((await phone.sync.run()).status, 'too_big');
  assert.equal((await phone.sync.run()).status, 'too_big');
  assert.equal(phone.net.sent, sent);
  assert.equal(phone.sync.state().status, 'too_big');
});

test('auto: 20 s after a change, not while a workout runs, not for device-only changes, backoff when offline', async () => {
  const c = await cloud();
  const phone = device(c, 'phone');
  await phone.sync.turnOn(c.code);
  let t = 0;
  const pending = [];
  const timers = { setTimeout: (fn, ms) => { const id = { fn, at: t + ms }; pending.push(id); return id; }, clearTimeout: (id) => { const i = pending.indexOf(id); if (i >= 0) pending.splice(i, 1); } };
  const advance = async (ms) => { t += ms; for (const p of [...pending].sort((a, b) => a.at - b.at)) if (p.at <= t) { pending.splice(pending.indexOf(p), 1); await p.fn(); } };
  let busy = false;
  const runs = [];
  const sync = { ...phone.sync, run: async () => { runs.push(t); return phone.sync.run(); } };
  const auto = startAuto({ sync, store: phone.store, busy: () => busy, win: null, doc: null, now: () => t, timers });
  await advance(AUTO.firstMs);
  assert.equal(runs.length, 1, 'once at the start');
  phone.store.doc('training', 'activeWorkout', { local: true }).set({ running: true });
  await advance(AUTO.debounceMs * 2);
  assert.equal(runs.length, 1, 'device-only change: no sync');
  busy = true;
  phone.meals().put({ id: 'w', name: 'after workout' });
  await advance(AUTO.debounceMs);
  assert.equal(runs.length, 1, 'not during a workout');
  busy = false;
  await advance(AUTO.busyMs);
  assert.equal(runs.length, 2);
  phone.net.offline = true;
  phone.meals().put({ id: 'o', name: 'offline' });
  await advance(AUTO.debounceMs);
  assert.equal(runs.length, 3);
  phone.meals().put({ id: 'o2', name: 'offline 2' });
  await advance(AUTO.debounceMs);
  assert.equal(runs.length, 3, 'waits for the pause after a failure');
  await advance(AUTO.backoffMs[0]);
  assert.equal(runs.length, 4);
  auto.stop();
});
