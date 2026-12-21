// importAll / clearAll go through the sync outbox. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createStore, memoryBackend, LOCAL_KEYS } from '../js/core/storage.js';
import { createSync } from '../js/core/sync.js';

const clock = (start) => { let t = start; return () => (t += 1); };
const json = (v) => JSON.parse(JSON.stringify(v));
const ops = (store) => store.outbox().map((c) => `${c.module}/${c.name}/${c.id ?? ''}:${c.op}`).sort();
const entries = (store) => store.collection('nutrition', 'entries');

function writeLocalDocs(store) {
  for (const key of LOCAL_KEYS) {
    const [, , module, name] = key.split(':');
    store.doc(module, name, { local: true }).set(module === 'core' ? [] : { mark: 'Secret' });
  }
}

function device(start) {
  const backend = memoryBackend();
  const store = createStore({ backend, now: clock(start) });
  return { backend, store };
}

test('every local-only name used in the app is known to the storage layer', () => {
  const root = fileURLToPath(new URL('../js', import.meta.url));
  const found = readdirSync(root, { recursive: true }).map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => f.endsWith('.js'))
    .flatMap((f) => [...readFileSync(`${root}/${f}`, 'utf8').matchAll(/\b(doc|collection)\((?:'\w+', )?'(\w+)', \{ local: true \}\)/g)]
      .map(([, kind, name]) => `fq:${kind[0]}:${f.startsWith('core/') ? 'core' : f.split('/')[1]}:${name}`));
  assert.deepEqual([...new Set(found)].sort(), [...LOCAL_KEYS].sort());
});

test('import puts every change into the outbox and keeps this device\'s identity and pending changes', () => {
  const source = device(1000).store;
  entries(source).put({ id: 'a', name: 'from backup' });
  entries(source).put({ id: 'b', name: 'same on both' });
  entries(source).put({ id: 'gone', name: 'deleted in backup' });
  entries(source).remove('gone');
  source.doc('nutrition', 'goals').set({ calories: 1800 });
  writeLocalDocs(source);

  const target = device(5000).store;
  // b is already on the device (it arrived with an earlier import)
  target.importAll({ app: 'fitquest', schemaVersion: 1, data: { 'fq:c:nutrition:entries': { b: entries(source).get('b') } } });
  entries(target).put({ id: 'a', name: 'on device' });
  entries(target).put({ id: 'gone', name: 'still here' });
  entries(target).put({ id: 'only-here', name: 'not in backup' });
  target.doc('core', 'settings').set({ units: 'lb' }); // not in the backup: stays pending
  target.ackOutbox(Infinity);
  target.doc('core', 'settings').set({ units: 'kg' });
  const { deviceId, outboxSeq } = target.meta();

  target.importAll(json(source.exportAll()));

  assert.equal(target.meta().deviceId, deviceId);
  assert.deepEqual(ops(target), [
    'core/settings/:put',
    'nutrition/entries/a:put',
    'nutrition/entries/gone:delete',
    'nutrition/entries/only-here:delete',
    'nutrition/goals/:put',
  ], 'unchanged b and local docs are not queued');
  const imported = target.outbox().filter((c) => c.name !== 'settings');
  assert.ok(imported.every((c) => c.seq > outboxSeq && c.deviceId === deviceId));
  assert.equal(new Set(imported.map((c) => c.seq)).size, imported.length);
  assert.equal(target.meta().outboxSeq, Math.max(...imported.map((c) => c.seq)));

  assert.deepEqual(entries(target).all().map((r) => r.name).sort(), ['from backup', 'same on both']);
  const a = entries(target).get('a');
  assert.ok(a.updatedAt > 5000 && a.rev === 2, 'the import is the newest write, so it wins a merge');
  assert.equal(target.doc('nutrition', 'goals').get().calories, 1800);
  assert.equal(target.doc('ranks', 'tiers').get().mark, 'Secret', 'local docs are still restored');

  const changes = createSync({ store: target }).pendingChanges();
  assert.ok(changes.find((c) => c.id === 'only-here').record.deletedAt);
});

test('importing the own backup again queues nothing', () => {
  const { store } = device(1000);
  entries(store).put({ id: 'a', name: 'x' });
  store.doc('nutrition', 'goals').set({ calories: 1800 });
  const dump = json(store.exportAll());
  store.ackOutbox(Infinity);
  store.importAll(dump);
  assert.deepEqual(store.outbox(), []);
});

test('a write failure at any point of an import restores the previous data', () => {
  const source = device(1000).store;
  entries(source).put({ id: 'a', name: 'x' });
  source.doc('nutrition', 'goals').set({ calories: 1 });
  const dump = json(source.exportAll());

  const inner = memoryBackend();
  let budget = Infinity;
  const backend = { ...inner, set: (k, v) => { if (budget-- === 0) throw new Error('quota'); inner.set(k, v); } };
  const store = createStore({ backend });
  entries(store).put({ id: 'b', name: 'keep' });
  const snapshot = () => JSON.stringify(inner.keys().sort().map((k) => [k, inner.get(k)]));
  const before = snapshot();
  const seq = store.meta().outboxSeq;
  for (let failAt = 0; failAt < 4; failAt += 1) {
    budget = failAt;
    assert.throws(() => store.importAll(dump), /quota/, `write ${failAt}`);
    assert.equal(snapshot(), before, `write ${failAt}`);
    assert.equal(store.meta().outboxSeq, seq);
  }
});

test('reset queues a delete per record, leaves no user content and keeps the device id', () => {
  const { backend, store } = device(1000);
  entries(store).put({ id: 'a', name: 'Secret meal' });
  entries(store).put({ id: 'b', name: 'Secret snack' });
  entries(store).remove('b');
  store.doc('nutrition', 'goals').set({ mark: 'Secret' });
  store.doc('core', 'settings').set({ units: 'lb' });
  writeLocalDocs(store);
  store.ackOutbox(Infinity);
  const { deviceId } = store.meta();

  store.clearAll();

  assert.equal(store.meta().deviceId, deviceId);
  assert.deepEqual(ops(store), ['core/settings/:delete', 'nutrition/entries/a:delete', 'nutrition/goals/:delete']);
  assert.doesNotMatch(backend.keys().map((k) => backend.get(k)).join(), /Secret|"lb"/);
  assert.ok(LOCAL_KEYS.every((k) => backend.get(k) === null));
  assert.deepEqual(entries(store).all(), []);
  assert.equal(entries(store).all({ includeDeleted: true }).length, 2);
  assert.equal(store.doc('nutrition', 'goals').get('unset'), 'unset');
  assert.deepEqual(store.doc('core', 'settings').get({}), {});

  const restarted = createStore({ backend });
  assert.equal(restarted.meta().deviceId, deviceId);
  restarted.doc('nutrition', 'goals').set({ calories: 1 });
  assert.equal(restarted.doc('nutrition', 'goals').get().calories, 1);
});

test('a backup made after a reset imports, and an older backup brings the data back', () => {
  const { store } = device(1000);
  entries(store).put({ id: 'a', name: 'x' });
  store.doc('core', 'settings').set({ units: 'lb' });
  const old = json(store.exportAll());
  store.clearAll();
  const empty = json(store.exportAll());

  store.importAll(old);
  assert.equal(entries(store).get('a').name, 'x');
  assert.equal(store.doc('core', 'settings').get().units, 'lb');
  assert.deepEqual(ops(store), ['core/settings/:put', 'nutrition/entries/a:put']);

  store.importAll(empty);
  assert.equal(entries(store).get('a'), null);
  assert.equal(store.doc('core', 'settings').get(null), null);
  assert.deepEqual(ops(store), ['core/settings/:delete', 'nutrition/entries/a:delete']);
});
