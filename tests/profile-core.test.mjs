// Shared profile + bodyweight log (js/core/profile.js). Owner: Architect. node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile, validateProfile, ageOn, readonlyProfile } from '../js/core/profile.js';

function setup({ today = '2026-12-20', backend = memoryBackend() } = {}) {
  let t = 1_000_000;
  const store = createStore({ backend, now: () => (t += 1000) });
  const bus = createBus({ store });
  const events = [];
  bus.on('*', (e) => events.push(e));
  const profile = createProfile({ store, bus, today: () => today });
  return { store, bus, events, profile, backend };
}
const LENA = { name: 'Lena', sex: 'female', age: 29, heightCm: 168, activity: 'moderate', goal: 'cut', weeklyPaceKg: 0.5 };

test('a fresh device has no profile and is not onboarded', () => {
  const { profile } = setup();
  assert.equal(profile.get(), null);
  assert.equal(profile.isComplete(), false);
  assert.equal(profile.latestBodyweight(), null);
});

test('save keeps the fields in the synced profile/profile doc and emits profile.updated when complete', () => {
  const { profile, store, events } = setup();
  profile.logBodyweight(64.5, { source: 'onboarding' });
  const saved = profile.save({ ...LENA, completedAt: 5 });
  assert.equal(saved.sex, 'female');
  assert.equal(saved.ageAsOf, '2026-12-20', 'a plain age remembers the day it was given');
  assert.deepEqual(store.doc('profile', 'profile').get(), saved);
  assert.ok(store.outbox().some((c) => c.module === 'profile' && c.name === 'profile'), 'profile goes to the sync outbox');
  assert.equal(profile.isComplete(), true);
  const ev = events.filter((e) => e.type === 'profile.updated').at(-1);
  assert.equal(ev.payload.age, 29);
  assert.equal(ev.payload.weightKg, 64.5);
  assert.equal(ev.payload.goal, 'cut');
});

test('partial saves are allowed but do not emit; invalid values throw and change nothing', () => {
  const { profile, events } = setup();
  profile.save({ sex: 'male' });
  assert.equal(events.filter((e) => e.type === 'profile.updated').length, 0);
  assert.throws(() => profile.save({ heightCm: 20 }), /height/i);
  assert.throws(() => profile.save({ goal: 'shred' }), /goal/i);
  assert.throws(() => profile.save({ birthDate: '2030-01-01' }), /birth/i);
  assert.deepEqual(profile.get(), { sex: 'male' });
});

test('validateProfile lists what is missing for onboarding', () => {
  assert.deepEqual(validateProfile({ ...LENA }), []);
  const errs = validateProfile({ sex: 'female' }, { requireAll: true });
  assert.ok(errs.some((e) => /height/i.test(e)));
  assert.ok(errs.some((e) => /birth date or age/i.test(e)));
});

test('age comes from the birth date, or from a given age plus the time since', () => {
  assert.equal(ageOn({ birthDate: '1997-06-15' }, '2026-12-20'), 29);
  assert.equal(ageOn({ birthDate: '1997-12-21' }, '2026-12-20'), 28);
  assert.equal(ageOn({ age: 29, ageAsOf: '2025-12-01' }, '2026-12-20'), 30);
  assert.equal(ageOn({}, '2026-12-20'), null);
});

test('bodyweight log: one entry per day, latest wins, history by date, tombstoned on remove', () => {
  const { profile, events, store } = setup();
  profile.logBodyweight(66, { date: '2026-12-01' });
  profile.logBodyweight(65.2, { date: '2026-12-10' });
  profile.logBodyweight(65, { date: '2026-12-10' }); // same day: replaced
  assert.equal(profile.bodyweightLog().length, 2);
  assert.deepEqual(profile.latestBodyweight(), profile.bodyweightLog().at(-1));
  assert.equal(profile.latestBodyweight().weightKg, 65);
  assert.equal(profile.bodyweightOn('2026-12-05').weightKg, 66);
  assert.equal(profile.bodyweightOn('2026-11-01').weightKg, 66, 'before the first entry: the earliest known');
  assert.equal(events.filter((e) => e.type === 'profile.bodyweight.logged').length, 3);
  assert.equal(profile.removeBodyweight('2026-12-10'), true);
  assert.equal(profile.latestBodyweight().weightKg, 66);
  assert.ok(store.collection('profile', 'bodyweight').all({ includeDeleted: true }).some((r) => r.deletedAt));
  assert.equal(events.at(-1).type, 'profile.bodyweight.removed');
  assert.throws(() => profile.logBodyweight(5), /weight/i);
});

test('the read-only view used by other modules cannot write', () => {
  const { profile } = setup();
  const ro = readonlyProfile(profile);
  assert.equal(typeof ro.get, 'function');
  assert.equal(typeof ro.bodyweightOn, 'function');
  assert.equal(ro.save, undefined);
  assert.equal(ro.logBodyweight, undefined);
  assert.ok(Object.isFrozen(ro));
});

test('the old local nutrition calculator profile is carried over once (not marked complete)', () => {
  const backend = memoryBackend();
  const old = createStore({ backend });
  old.doc('nutrition', 'profile', { local: true }).set({ sex: 'male', age: 40, heightCm: 180, weightKg: 90, activity: 'light', goal: 'lose' });
  const { profile } = setup({ backend });
  assert.equal(profile.get().goal, 'cut');
  assert.equal(profile.get().heightCm, 180);
  assert.equal(profile.latestBodyweight().weightKg, 90);
  assert.equal(profile.isComplete(), false, 'onboarding still asks to confirm');
  profile.removeBodyweight(profile.latestBodyweight().date);
  const again = createProfile({ store: createStore({ backend }), bus: createBus({}), today: () => '2026-12-21' });
  assert.equal(again.latestBodyweight(), null, 'migration runs only once');
});
