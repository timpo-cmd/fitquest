// Regression tests for review findings L1 (serve.js), L2 (backup import), L4 (missing kcal). Owner: Robustness Developer.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { parseProduct } from '../js/modules/nutrition/logic.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';

// ---------- L1: malformed URLs ----------
test('serve.js answers 400 on a null byte or bad escape and keeps running', async (t) => {
  const probe = net.createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../serve.js', import.meta.url)), String(port)], { stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  await once(child.stdout, 'data');
  const status = (path) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  for (const bad of ['/%00', '/index.html%00.png', '/js/%00/', '/%', '/%E0%A4%A']) assert.equal(await status(bad), 400, bad);
  assert.equal(await status('/index.html'), 200);
});

// ---------- L2: backup import ----------
function filled() {
  const backend = memoryBackend();
  const store = createStore({ backend });
  store.doc('nutrition', 'goals').set({ calories: 2000 });
  store.collection('nutrition', 'entries').put({ id: 'e1', date: '2026-12-19' });
  store.doc('core', 'settings').set({ units: 'lb' });
  createBus({ store }).emit('app.ready', { version: '1' });
  return { backend, store };
}
const snapshot = (backend) => JSON.stringify(backend.keys().sort().map((k) => [k, backend.get(k)]));
const backup = (data) => ({ app: 'fitquest', schemaVersion: 1, data });

test('malformed backups are rejected and nothing is overwritten', () => {
  const good = { 'fq:d:nutrition:goals': { value: { calories: 1 }, updatedAt: 1, rev: 1 } };
  const bad = {
    'empty meta': backup({ ...good, 'fq:meta': {} }),
    'meta modules not an object': backup({ 'fq:meta': { schemaVersion: 1, deviceId: 'd', modules: null, outboxSeq: 0 } }),
    'data is null': backup(null),
    'data is an array': backup([]),
    'no data': { app: 'fitquest', schemaVersion: 1 },
    'unknown key': backup({ ...good, 'fq:zzz': 1 }),
    'unknown module': backup({ ...good, 'fq:d:other:x': { value: 1 } }),
    'collection is a list': backup({ ...good, 'fq:c:nutrition:entries': [1] }),
    'record is null': backup({ ...good, 'fq:c:nutrition:entries': { a: null } }),
    'record id differs': backup({ ...good, 'fq:c:nutrition:entries': { a: { id: 'b' } } }),
    'doc without value': backup({ ...good, 'fq:d:core:settings': { rev: 1 } }),
    'event log not a list': backup({ ...good, 'fq:d:core:eventLog': { value: {} } }),
    'outbox not a list': backup({ ...good, 'fq:outbox': {} }),
    'bad schema version': { ...backup(good), schemaVersion: 'x' },
  };
  for (const [name, dump] of Object.entries(bad)) {
    const { backend, store } = filled();
    const before = snapshot(backend);
    assert.throws(() => store.importAll(dump), /FitQuest/, name);
    assert.equal(snapshot(backend), before, name);
  }
});

test('a real export still imports', () => {
  const dump = JSON.parse(JSON.stringify(filled().store.exportAll()));
  const target = createStore({ backend: memoryBackend() });
  target.importAll(dump);
  assert.equal(target.collection('nutrition', 'entries').get('e1').date, '2026-12-19');
  assert.equal(target.doc('core', 'settings').get().units, 'lb');
});

test('a write failure during import (storage full) restores the previous data', () => {
  const dump = JSON.parse(JSON.stringify(filled().store.exportAll()));
  const inner = memoryBackend();
  let budget = Infinity;
  const backend = { ...inner, set: (k, v) => { if (budget-- === 0) throw new Error('quota'); inner.set(k, v); } };
  const store = createStore({ backend });
  store.doc('nutrition', 'goals').set({ calories: 1234 });
  const before = snapshot(inner);
  budget = 2;
  assert.throws(() => store.importAll(dump), /quota/);
  assert.equal(snapshot(inner), before);
});

test('a device already holding broken data still starts', () => {
  const backend = memoryBackend();
  backend.set('fq:meta', '{}');
  backend.set('fq:d:core:eventLog', JSON.stringify({ value: {} }));
  backend.set('fq:outbox', '{}');
  const store = createStore({ backend });
  assert.doesNotThrow(() => store.migrate('core', {}));
  assert.ok(store.meta().deviceId);
  assert.doesNotThrow(() => createBus({ store }).emit('app.ready', { version: '1' }));
  assert.doesNotThrow(() => store.doc('core', 'settings').set({}));
});

// ---------- L4: missing kcal ----------
const noKcal = () => parseProduct({ code: '1', product_name: 'Bar', nutriments: { proteins_100g: 20, carbohydrates_100g: 40, fat_100g: 10 } });

test('a product without energy data has unknown calories, not 0', () => {
  assert.equal(noKcal().per.calories, null);
  assert.equal(parseProduct({ code: '2', nutriments: { 'energy-kcal_100g': 0 } }).per.calories, 0, 'a real 0 stays 0');
});

test('logFood refuses unknown calories until a value is given', () => {
  const store = createStore({ backend: memoryBackend() });
  const tracker = createTracker({
    db: { transaction: (fn) => store.transaction(fn), collection: (n) => store.collection('nutrition', n), doc: (n) => store.doc('nutrition', n) },
    bus: createBus({ store }),
  });
  const food = noKcal();
  assert.throws(() => tracker.logFood(food, { amount: 100, mealGroup: 'lunch' }), /calorie/i);
  assert.equal(tracker.entries().length, 0);
  assert.equal(tracker.recents().length, 0);
  tracker.logFood({ ...food, per: { ...food.per, calories: 330 } }, { amount: 50, mealGroup: 'lunch' });
  assert.equal(tracker.totals().calories, 165);
});

test('empty or null energy fields count as unknown, not 0', () => {
  for (const empty of ['', null]) {
    const food = parseProduct({ code: '3', nutriments: { 'energy-kcal_100g': empty, proteins_100g: 5 } });
    assert.equal(food.per.calories, null, JSON.stringify(empty));
  }
});
