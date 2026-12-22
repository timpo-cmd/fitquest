// Merging the changes of other devices (store.applyRemote / syncState / wins). node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend, wins } from '../js/core/storage.js';

const clock = (start) => { let t = start; return () => (t += 1); };
const device = (start) => createStore({ backend: memoryBackend(), now: clock(start) });
const entries = (s) => s.collection('nutrition', 'entries');
const remote = (s) => s.syncState();

test('a newer record of another device wins, an older one does not', () => {
  const a = device(1000);
  const b = device(5000);
  entries(a).put({ id: 'x', name: 'old on A' });
  entries(b).put({ id: 'x', name: 'new on B' });
  assert.equal(a.applyRemote(remote(b)).applied, 1);
  assert.equal(entries(a).get('x').name, 'new on B');
  assert.equal(b.applyRemote(remote(a)).applied, 0);
  assert.equal(entries(b).get('x').name, 'new on B');
  assert.deepEqual(a.syncState(), b.syncState(), 'both devices hold the same');
});

test('merging is idempotent and sends nothing back (no echo)', () => {
  const a = device(1000);
  const b = device(5000);
  entries(b).put({ id: 'y', name: 'meal' });
  const before = a.outbox().length;
  a.applyRemote(remote(b));
  assert.equal(a.applyRemote(remote(b)).applied, 0);
  assert.equal(a.outbox().length, before);
});

test('a pending change of this device that lost is dropped from the outbox, a winning one stays', () => {
  const a = device(1000);
  const b = device(5000);
  entries(a).put({ id: 'lose', name: 'A' });
  entries(a).put({ id: 'keep', name: 'A' });
  entries(b).put({ id: 'lose', name: 'B newer' });
  a.applyRemote(remote(b));
  assert.deepEqual(a.outbox().map((c) => c.id), ['keep']);
});

test('a deletion wins over an older edit, a newer edit wins over an older deletion', () => {
  const a = device(1000);
  const b = device(1000);
  entries(a).put({ id: 'z', name: 'meal' });
  b.applyRemote(remote(a));
  entries(b).remove('z'); // later on B
  a.applyRemote(remote(b));
  assert.equal(entries(a).get('z'), null);
  const c = device(9000);
  c.applyRemote(remote(a));
  entries(c).put({ id: 'z', name: 'again' }); // newer than the tombstone
  a.applyRemote(remote(c));
  assert.equal(entries(a).get('z').name, 'again');
});

test('same time: higher rev, then the tombstone, then the larger text – the same on every device', () => {
  assert.equal(wins({ updatedAt: 5, rev: 2 }, { updatedAt: 5, rev: 1 }), true);
  assert.equal(wins({ updatedAt: 5, rev: 1, deletedAt: 5 }, { updatedAt: 5, rev: 1, deletedAt: null }), true);
  const x = { updatedAt: 5, rev: 1, name: 'a' };
  const y = { updatedAt: 5, rev: 1, name: 'b' };
  assert.notEqual(wins(x, y), wins(y, x));
});

test('docs merge too; device-only names and malformed entries are skipped', () => {
  const a = device(1000);
  const b = device(5000);
  b.doc('nutrition', 'goals').set({ calories: 2500 });
  const bad = [
    { kind: 'doc', module: 'training', name: 'activeWorkout', rec: { value: { secret: 1 }, updatedAt: 9e12, rev: 1 } },
    { kind: 'doc', module: 'core', name: 'sync', rec: { value: { token: 'x' }, updatedAt: 9e12, rev: 1 } },
    { kind: 'collection', module: 'nutrition', name: 'entries', id: 'q', rec: { id: 'other', updatedAt: 1 } },
    { kind: 'collection', module: 'evil', name: 'entries', id: 'q', rec: { id: 'q', updatedAt: 1 } },
    { kind: 'collection', module: 'nutrition', name: '../x', id: 'q', rec: { id: 'q', updatedAt: 1 } },
    { kind: 'collection', module: 'nutrition', name: 'entries', id: 'q', rec: { id: 'q', updatedAt: 'soon' } },
    { kind: 'doc', module: 'core', name: 'settings', rec: { value: 'not an object', updatedAt: 9e12 } },
    null, 'text',
  ];
  const r = a.applyRemote([...remote(b), ...bad]);
  assert.deepEqual(r, { applied: 1, modules: ['nutrition'] });
  assert.deepEqual(a.doc('nutrition', 'goals').get(), { calories: 2500 });
  assert.equal(a.doc('training', 'activeWorkout', { local: true }).get(), null);
  assert.equal(a.doc('core', 'sync', { local: true }).get(), null);
});

test('syncState leaves out device-only data and the sync settings', () => {
  const a = device(1000);
  a.doc('core', 'sync', { local: true }).set({ token: 'secret' });
  a.doc('training', 'activeWorkout', { local: true }).set({ running: true });
  entries(a).put({ id: 'e', name: 'meal' });
  entries(a).remove('e');
  const state = a.syncState();
  assert.deepEqual(state.map((c) => `${c.kind}:${c.module}:${c.name}`), ['collection:nutrition:entries']);
  assert.ok(state[0].rec.deletedAt, 'tombstones are part of it');
  assert.equal(JSON.stringify(a.exportAll()).includes('secret'), false, 'the sync key is never in a backup');
});

test('listeners hear of a merge once, with the modules it touched', () => {
  const a = device(1000);
  const b = device(5000);
  entries(b).put({ id: 'r1', name: 'a' });
  b.doc('profile', 'profile').set({ sex: 'male' });
  const heard = [];
  a.subscribe((c) => heard.push(c));
  a.applyRemote(remote(b));
  assert.equal(heard.length, 1);
  assert.deepEqual(heard[0].modules.sort(), ['nutrition', 'profile']);
});

test('a full storage during a merge changes nothing', () => {
  const backend = memoryBackend();
  const a = createStore({ backend, now: clock(1000) });
  entries(a).put({ id: 'k', name: 'mine' });
  const b = device(5000);
  entries(b).put({ id: 'k', name: 'theirs' });
  b.doc('nutrition', 'goals').set({ calories: 1 });
  const snap = () => JSON.stringify(Object.entries(a.exportAll().data).sort());
  const before = snap();
  const set = backend.set;
  let once = true;
  backend.set = (k, v) => { if (k === 'fq:c:nutrition:entries' && once) { once = false; throw new Error('full'); } set(k, v); };
  assert.throws(() => a.applyRemote(remote(b)));
  backend.set = set;
  assert.equal(snap(), before);
});

test('reset while sync is off forgets everything; keep spares the sync settings', () => {
  const a = device(1000);
  entries(a).put({ id: 'e', name: 'meal' });
  a.clearAll({ forget: true });
  assert.deepEqual(a.syncState(), []);
  assert.deepEqual(a.outbox(), []);
  const b = device(1000);
  b.doc('core', 'sync', { local: true }).set({ on: true });
  entries(b).put({ id: 'e', name: 'meal' });
  b.clearAll({ keep: ['fq:d:core:sync'] });
  assert.deepEqual(b.doc('core', 'sync', { local: true }).get(), { on: true });
  assert.ok(entries(b).all({ includeDeleted: true })[0].deletedAt);
  assert.equal(b.outbox().at(-1).op, 'delete');
});
