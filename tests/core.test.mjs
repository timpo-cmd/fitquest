// Core tests (no dependencies): node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend, SCHEMA_VERSION } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { EVENTS, validateEvent } from '../js/core/contract.js';

const fixedClock = () => { let t = 1_700_000_000_000; return () => (t += 1000); };

test('store initialises meta with schema version and a device id', () => {
  const store = createStore({ backend: memoryBackend() });
  const meta = store.meta();
  assert.equal(meta.schemaVersion, SCHEMA_VERSION);
  assert.match(meta.deviceId, /^[a-z0-9-]{8,}$/);
});

test('collection.put adds id, timestamps and rev; get returns it', () => {
  const store = createStore({ backend: memoryBackend(), now: fixedClock() });
  const col = store.collection('nutrition', 'entries');
  const rec = col.put({ name: 'Oats', calories: 380 });
  assert.ok(rec.id);
  assert.equal(rec.rev, 1);
  assert.equal(rec.deletedAt, null);
  assert.equal(col.get(rec.id).name, 'Oats');
  const again = col.put({ ...rec, calories: 400 });
  assert.equal(again.rev, 2);
  assert.equal(again.createdAt, rec.createdAt);
  assert.ok(again.updatedAt > rec.updatedAt);
});

test('collection.remove tombstones; all() hides tombstones by default', () => {
  const store = createStore({ backend: memoryBackend() });
  const col = store.collection('training', 'plans');
  const a = col.put({ name: 'A' });
  col.put({ name: 'B' });
  col.remove(a.id);
  assert.deepEqual(col.all().map((r) => r.name), ['B']);
  assert.equal(col.all({ includeDeleted: true }).length, 2);
  assert.equal(col.get(a.id), null);
});

test('data survives a new store instance on the same backend', () => {
  const backend = memoryBackend();
  createStore({ backend }).collection('nutrition', 'entries').put({ id: 'x1', name: 'Egg' });
  const store2 = createStore({ backend });
  assert.equal(store2.collection('nutrition', 'entries').get('x1').name, 'Egg');
  store2.doc('nutrition', 'goals').set({ calories: 2200 });
  assert.equal(createStore({ backend }).doc('nutrition', 'goals').get().calories, 2200);
});

test('doc.get returns the default when unset', () => {
  const store = createStore({ backend: memoryBackend() });
  assert.deepEqual(store.doc('core', 'settings').get({ units: 'kg' }), { units: 'kg' });
});

test('unknown module namespace is rejected', () => {
  const store = createStore({ backend: memoryBackend() });
  assert.throws(() => store.collection('hacker', 'x'), /module/);
});

test('every write is appended to the sync outbox; ack removes up to seq', () => {
  const store = createStore({ backend: memoryBackend() });
  const col = store.collection('nutrition', 'entries');
  const r = col.put({ name: 'Rice' });
  col.put({ name: 'Beans' });
  col.remove(r.id); // compaction: replaces the earlier 'put' of r
  store.doc('nutrition', 'goals').set({ calories: 2000 });
  store.doc('core', 'eventLog', { local: true }).set([]); // local docs never sync
  const box = store.outbox();
  assert.deepEqual(box.map((c) => c.op), ['put', 'delete', 'put']);
  assert.deepEqual(box.map((c) => c.kind), ['collection', 'collection', 'doc']);
  assert.equal(box[1].id, r.id);
  assert.ok(box[0].seq < box[1].seq);
  store.ackOutbox(box[1].seq);
  assert.equal(store.outbox().length, 1);
});

test('migrations run once per module in version order', () => {
  const backend = memoryBackend();
  const calls = [];
  const migs = { 2: () => calls.push(2), 3: () => calls.push(3) };
  createStore({ backend }).migrate('training', migs);
  createStore({ backend }).migrate('training', migs);
  assert.deepEqual(calls, [2, 3]);
  assert.equal(createStore({ backend }).meta().modules.training, 3);
});

test('subscribe is notified about changes', () => {
  const store = createStore({ backend: memoryBackend() });
  const seen = [];
  const off = store.subscribe((c) => seen.push(`${c.module}/${c.name}/${c.op}`));
  store.collection('gamification', 'badges').put({ id: 'first' });
  off();
  store.collection('gamification', 'badges').put({ id: 'second' });
  assert.deepEqual(seen, ['gamification/badges/put']);
});

test('exportAll/importAll round-trips all data', () => {
  const a = createStore({ backend: memoryBackend() });
  a.collection('nutrition', 'entries').put({ id: 'e1', name: 'Apple' });
  const dump = a.exportAll();
  const b = createStore({ backend: memoryBackend() });
  b.importAll(dump);
  assert.equal(b.collection('nutrition', 'entries').get('e1').name, 'Apple');
});

test('contract: every event names an owner module and fields', () => {
  for (const [type, def] of Object.entries(EVENTS)) {
    assert.ok(['app', 'nutrition', 'training', 'gamification', 'profile', 'ranks'].includes(def.owner), type);
    assert.equal(type.split('.')[0], def.owner, type);
    assert.equal(typeof def.fields, 'object', type);
  }
});

test('contract: validateEvent accepts a valid workout.finished and rejects bad payloads', () => {
  const ok = {
    workoutId: 'w1', planId: 'p1', dayId: 'd1', startedAt: 1, finishedAt: 2, durationSec: 1,
    exerciseCount: 3, setCount: 9, volumeKg: 1234.5,
  };
  assert.deepEqual(validateEvent('training.workout.finished', ok), []);
  assert.ok(validateEvent('training.workout.finished', { ...ok, setCount: 'nine' }).length > 0);
  assert.ok(validateEvent('training.workout.finished', { workoutId: 'w1' }).length > 0);
  assert.ok(validateEvent('nope.event', {}).length > 0);
});

test('contract: enum and date fields are checked', () => {
  const meal = { entryId: 'e', date: '2026-12-19', mealGroup: 'lunch', name: 'Rice', calories: 300, protein: 6, carbs: 60, fat: 1 };
  assert.deepEqual(validateEvent('nutrition.meal.logged', meal), []);
  assert.ok(validateEvent('nutrition.meal.logged', { ...meal, mealGroup: 'brunch' }).length > 0);
  assert.ok(validateEvent('nutrition.meal.logged', { ...meal, date: '19.12.2026' }).length > 0);
});

test('bus: emit delivers an envelope to type and wildcard listeners', () => {
  const bus = createBus({ now: fixedClock() });
  const got = [];
  bus.on('training.pr.set', (e) => got.push(['typed', e.payload.value]));
  bus.on('*', (e) => got.push(['any', e.type]));
  const env = bus.emit('training.pr.set', {
    exerciseId: 'bench', exerciseName: 'Bench Press', kind: 'weight', value: 100, previous: 95, unit: 'kg', workoutId: 'w1',
  });
  assert.equal(env.type, 'training.pr.set');
  assert.equal(env.v, 2);
  assert.ok(env.id && env.ts);
  assert.deepEqual(got, [['typed', 100], ['any', 'training.pr.set']]);
});

test('bus: invalid payload throws and is not delivered', () => {
  const bus = createBus();
  let n = 0;
  bus.on('*', () => n++);
  assert.throws(() => bus.emit('training.pr.set', { value: 'x' }), /training\.pr\.set/);
  assert.throws(() => bus.emit('made.up', {}), /unknown/i);
  assert.equal(n, 0);
});

test('bus: a throwing listener does not stop other listeners', () => {
  const bus = createBus({ onListenerError: () => {} });
  let reached = false;
  bus.on('app.ready', () => { throw new Error('boom'); });
  bus.on('app.ready', () => { reached = true; });
  bus.emit('app.ready', { version: '1' });
  assert.equal(reached, true);
});

test('bus: off() unsubscribes; history() keeps recent envelopes', () => {
  const bus = createBus();
  let n = 0;
  const off = bus.on('app.ready', () => n++);
  bus.emit('app.ready', { version: '1' });
  off();
  bus.emit('app.ready', { version: '1' });
  assert.equal(n, 1);
  assert.equal(bus.history('app.ready').length, 2);
});

test('bus: persists event log to store when given one and restores history', () => {
  const backend = memoryBackend();
  const bus1 = createBus({ store: createStore({ backend }) });
  bus1.emit('app.ready', { version: '1' });
  const bus2 = createBus({ store: createStore({ backend }) });
  assert.equal(bus2.history('app.ready').length, 1);
});

import { parseHash } from '../js/core/router.js';
test('router: parseHash splits route and params, with default', () => {
  assert.deepEqual(parseHash('#/training/workout/w1', 'nutrition'), { route: 'training', params: ['workout', 'w1'] });
  assert.deepEqual(parseHash('', 'nutrition'), { route: 'nutrition', params: [] });
  assert.deepEqual(parseHash('#/', 'nutrition'), { route: 'nutrition', params: [] });
  assert.deepEqual(parseHash('#/progress/a%20b', 'x'), { route: 'progress', params: ['a b'] });
});

test('router: a bad percent escape is kept as typed instead of throwing', () => {
  assert.deepEqual(parseHash('#/training/%', 'x'), { route: 'training', params: ['%'] });
  assert.deepEqual(parseHash('#/%E0%A4%A/a%20b', 'x'), { route: '%E0%A4%A', params: ['a b'] });
});

import { readFileSync } from 'node:fs';
test('docs/CONTRACT.md documents every event type and every field', () => {
  const md = readFileSync(new URL('../docs/CONTRACT.md', import.meta.url), 'utf8');
  for (const [type, def] of Object.entries(EVENTS)) {
    assert.ok(md.includes('`' + type + '`'), `CONTRACT.md misses event ${type}`);
    for (const f of Object.keys(def.fields)) assert.ok(md.includes(f), `CONTRACT.md misses field ${type}.${f}`);
  }
});
