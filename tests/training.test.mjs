// Training module tests: PR logic, previous-session reference and emitted events.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { detectPRs, e1rm, exerciseIdFor, exerciseSeries, previousSets, toDisplayWeight, fromDisplayWeight, validatePlan } from '../js/modules/training/logic.js';
import { createTraining } from '../js/modules/training/service.js';

const s = (weightKg, reps) => ({ weightKg, reps });
const kinds = (prs) => prs.map((p) => p.kind).sort();

// ---------- PR logic ----------
test('e1rm: one rep is the weight itself, more reps use Epley, bodyweight is 0', () => {
  assert.equal(e1rm(100, 1), 100);
  assert.equal(e1rm(90, 10), 120);
  assert.equal(e1rm(0, 12), 0);
});

test('no PR without a previous session (baseline), not even for a heavier second set', () => {
  assert.deepEqual(detectPRs({ history: [], current: [], set: s(50, 5) }), []);
  assert.deepEqual(detectPRs({ history: [], current: [s(50, 5)], set: s(60, 5) }), []);
});

test('heavier weight is a weight and e1rm PR with the previous best', () => {
  const prs = detectPRs({ history: [[s(80, 8), s(80, 8)]], current: [], set: s(85, 8) });
  assert.deepEqual(kinds(prs), ['e1rm', 'weight']);
  const w = prs.find((p) => p.kind === 'weight');
  assert.deepEqual([w.value, w.previous, w.unit], [85, 80, 'kg']);
});

test('equal or weaker set is no PR', () => {
  assert.deepEqual(detectPRs({ history: [[s(80, 8), s(80, 8)]], current: [], set: s(80, 8) }), []);
  assert.deepEqual(detectPRs({ history: [[s(80, 8), s(80, 8)]], current: [], set: s(60, 8) }), []);
});

test('more reps than ever with the heaviest weight is a reps PR, with a lighter one it is not', () => {
  assert.deepEqual(kinds(detectPRs({ history: [[s(100, 3), s(80, 8)]], current: [], set: s(80, 9) })), []);
  const prs = detectPRs({ history: [[s(60, 12), s(80, 8)]], current: [], set: s(80, 9) });
  const r = prs.find((p) => p.kind === 'reps');
  assert.deepEqual([r.value, r.previous, r.unit], [9, 8, 'reps']);
  assert.ok(!kinds(prs).includes('weight'));
});

test('bodyweight exercises get reps PRs', () => {
  const prs = detectPRs({ history: [[s(0, 10)]], current: [], set: s(0, 12) });
  assert.deepEqual(kinds(prs), ['reps']);
});

test('earlier sets of the current workout count: the same record is not reported twice', () => {
  const history = [[s(80, 8)]];
  assert.deepEqual(detectPRs({ history, current: [s(85, 8)], set: s(85, 8) }).filter((p) => p.kind !== 'volume'), []);
});

test('volume PR fires once, on the set that passes the best previous session volume', () => {
  const history = [[s(50, 10), s(50, 10)]]; // 1000
  assert.ok(!kinds(detectPRs({ history, current: [s(50, 10)], set: s(50, 10) })).includes('volume'));
  const prs = detectPRs({ history, current: [s(50, 10), s(50, 10)], set: s(50, 2) });
  assert.deepEqual(kinds(prs), ['volume']);
  assert.deepEqual([prs[0].value, prs[0].previous], [1100, 1000]);
  assert.ok(!kinds(detectPRs({ history, current: [s(50, 10), s(50, 10), s(50, 2)], set: s(50, 5) })).includes('volume'));
});

// ---------- helpers ----------
test('exercise identity ignores case and spacing', () => {
  assert.equal(exerciseIdFor('  Bench  Press '), exerciseIdFor('bench press'));
  assert.notEqual(exerciseIdFor('Squat'), exerciseIdFor('Front Squat'));
  assert.ok(exerciseIdFor('***').length > 3);
});

test('lb display converts back to the same kg', () => {
  assert.equal(toDisplayWeight(fromDisplayWeight(100, 'lb'), 'lb'), 100);
  assert.equal(toDisplayWeight(80, 'kg'), 80);
  assert.equal(fromDisplayWeight(80, 'kg'), 80);
});

test('previousSets and exerciseSeries read finished workouts in time order', () => {
  const wk = (startedAt, sets) => ({ startedAt, date: '2026-12-01', exercises: [{ exerciseId: 'ex-a', name: 'A', sets }] });
  const list = [wk(2000, [s(60, 5), s(65, 3)]), wk(1000, [s(50, 5)])];
  assert.deepEqual(previousSets(list, 'ex-a'), [s(60, 5), s(65, 3)]);
  assert.deepEqual(previousSets(list, 'ex-none'), []);
  const series = exerciseSeries(list, 'ex-a');
  assert.deepEqual(series.map((p) => [p.weight, p.reps, p.volume]), [[50, 5, 250], [65, 5, 495]]);
});

test('validatePlan rejects empty and duplicate entries', () => {
  const ex = { name: 'Squat', sets: 3, reps: 5, restSec: 90 };
  assert.deepEqual(validatePlan({ name: 'P', days: [{ name: 'A', exercises: [ex] }] }), []);
  assert.ok(validatePlan({ name: ' ', days: [] }).length >= 2);
  assert.ok(validatePlan({ name: 'P', days: [{ name: 'A', exercises: [] }] }).length);
  assert.ok(validatePlan({ name: 'P', days: [{ name: 'A', exercises: [ex, { ...ex, name: 'squat ' }] }] }).length);
  assert.ok(validatePlan({ name: 'P', days: [{ name: 'A', exercises: [{ ...ex, sets: 0 }] }] }).length);
});

// ---------- service + events ----------
function setup(backend = memoryBackend(), options = {}) {
  let t = 1_700_000_000_000;
  const clock = { now: () => t, tick: (sec) => { t += sec * 1000; } };
  const store = createStore({ backend, now: clock.now });
  const bus = createBus({ store, now: clock.now });
  const events = [];
  bus.on('*', (e) => events.push(e));
  const db = {
    collection: (n, o) => store.collection('training', n, o),
    doc: (n, o) => store.doc('training', n, o),
  };
  const svc = createTraining({ db, bus, now: clock.now, ...options });
  const of = (type) => events.filter((e) => e.type === type).map((e) => e.payload);
  return { svc, clock, of, events, backend, store };
}
const PLAN = { name: 'Push', days: [{ name: 'Day A', exercises: [{ name: 'Bench press', sets: 2, reps: 8, restSec: 90 }] }] };

function doWorkout(env, plan, sets) {
  env.svc.startWorkout(plan.id, plan.days[0].id);
  sets.forEach((set, i) => env.svc.logSet(0, i, set));
  env.clock.tick(600);
  return env.svc.finishWorkout();
}

test('savePlan stores ids, emits training.plan.saved, edit keeps the id', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  assert.ok(plan.id && plan.days[0].id);
  assert.equal(plan.days[0].exercises[0].exerciseId, exerciseIdFor('Bench press'));
  env.svc.savePlan({ ...plan, name: 'Push 2' });
  assert.equal(env.svc.plans().length, 1);
  assert.deepEqual(env.of('training.plan.saved').map((p) => [p.planId, p.name, p.dayCount]),
    [[plan.id, 'Push', 1], [plan.id, 'Push 2', 1]]);
  assert.throws(() => env.svc.savePlan({ name: '', days: [] }));
});

test('full workout: events, rest timer, history and previous-session prefill', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  const active = env.svc.startWorkout(plan.id, plan.days[0].id);
  assert.equal(env.of('training.workout.started')[0].workoutId, active.workoutId);
  assert.equal(active.exercises[0].sets.length, 2);
  assert.equal(active.exercises[0].sets[0].reps, 8);

  env.svc.logSet(0, 0, s(60, 8));
  assert.equal(env.svc.active().restEndsAt, env.clock.now() + 90_000);
  env.svc.logSet(0, 1, s(60, 7));
  assert.deepEqual(env.of('training.set.logged').map((p) => [p.setIndex, p.reps, p.weightKg, p.exerciseName]),
    [[0, 8, 60, 'Bench press'], [1, 7, 60, 'Bench press']]);
  env.clock.tick(600);
  const done = env.svc.finishWorkout();
  const f = env.of('training.workout.finished')[0];
  assert.deepEqual([f.workoutId, f.planId, f.durationSec, f.exerciseCount, f.setCount, f.volumeKg],
    [done.id, plan.id, 600, 1, 2, 900]);
  assert.equal(env.svc.active(), null);
  assert.equal(env.of('training.pr.set').length, 0);

  const next = env.svc.startWorkout(plan.id, plan.days[0].id);
  assert.deepEqual(next.exercises[0].sets.map((x) => [x.weightKg, x.reps]), [[60, 8], [60, 7]]);
  assert.deepEqual(next.exercises[0].previous, [s(60, 8), s(60, 7)]);
});

test('PR in the second workout is emitted right after the set and stored in history', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  doWorkout(env, plan, [s(60, 8)]);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  const { prs } = env.svc.logSet(0, 0, s(65, 8));
  assert.deepEqual(kinds(prs), ['e1rm', 'volume', 'weight']);
  const types = env.events.map((e) => e.type);
  assert.ok(types.lastIndexOf('training.pr.set') > types.lastIndexOf('training.set.logged'));
  const w = env.of('training.pr.set').find((p) => p.kind === 'weight');
  assert.deepEqual([w.value, w.previous, w.unit, w.exerciseName], [65, 60, 'kg', 'Bench press']);
  assert.equal(env.svc.finishWorkout().prs.length, 3);
});

test('unchecking a set emits set.unlogged; re-checking announces set and PR afresh', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  doWorkout(env, plan, [s(60, 8)]);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.logSet(0, 0, s(65, 8));
  const counts = () => [env.of('training.set.logged').length, env.of('training.pr.set').length, env.of('training.set.unlogged').length];
  const [sets, prs] = counts();
  env.svc.unlogSet(0, 0);
  env.svc.unlogSet(0, 0); // already unchecked: nothing
  assert.equal(env.svc.active().exercises[0].sets[0].done, false);
  assert.deepEqual(env.of('training.set.unlogged')[0], { workoutId: env.svc.active().workoutId, exerciseId: 'ex-bench-press', setIndex: 0 });
  env.svc.logSet(0, 0, s(65, 8));
  assert.deepEqual(counts(), [sets + 1, prs + 3, 1]);
});

test('an unchecked set does not stay in the stored PRs', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  doWorkout(env, plan, [s(60, 8)]);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.logSet(0, 0, s(600, 8)); // typo
  env.svc.unlogSet(0, 0);
  env.svc.logSet(0, 1, s(60, 8));
  assert.deepEqual(env.svc.finishWorkout().prs, []);
});

test('invalid sets are rejected and emit nothing', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  for (const bad of [s(60, 0), s(60, 2.5), s(-1, 5), s(NaN, 5)]) assert.throws(() => env.svc.logSet(0, 0, bad));
  assert.equal(env.of('training.set.logged').length, 0);
});

test('finish needs at least one set; discard emits no finished event', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  assert.throws(() => env.svc.finishWorkout());
  env.svc.discardWorkout();
  assert.equal(env.svc.active(), null);
  assert.equal(env.of('training.workout.finished').length, 0);
});

test('a running workout and the history survive a reload; starting again does not overwrite it', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.logSet(0, 0, s(60, 8));
  env.svc.setDraft(0, 1, s(62.5, 6));
  const again = setup(env.backend);
  assert.equal(again.svc.active().exercises[0].sets[0].done, true);
  assert.equal(again.svc.active().exercises[0].sets[1].weightKg, 62.5);
  assert.throws(() => again.svc.startWorkout(plan.id, plan.days[0].id));
  again.svc.finishWorkout();
  const third = setup(env.backend);
  assert.equal(third.svc.workouts().length, 1);
  assert.equal(third.svc.plans().length, 1);
});

test('addSet appends a set; deletePlan and deleteWorkout tombstone', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.addSet(0);
  assert.equal(env.svc.active().exercises[0].sets.length, 3);
  env.svc.logSet(0, 2, s(40, 5));
  const w = env.svc.finishWorkout();
  assert.equal(w.exercises[0].sets[0].setIndex, 2);
  env.svc.deleteWorkout(w.id);
  env.svc.deletePlan(plan.id);
  assert.deepEqual([env.svc.workouts().length, env.svc.plans().length], [0, 0]);
});

// ---------- history backfill for ranks (reconcile on boot) ----------
test('reconcile announces finished workouts the event stream never saw, once, with their date', () => {
  const env = setup();
  env.store.collection('training', 'workouts').put({
    id: 'w-old', startedAt: 1_600_000_000_000, finishedAt: 1_600_000_600_000, date: '2020-09-13', durationSec: 600,
    setCount: 2, volumeKg: 900, exercises: [{ exerciseId: 'ex-squat', name: 'Squat', sets: [{ setIndex: 0, reps: 5, weightKg: 100 }, { setIndex: 2, reps: 4, weightKg: 100 }] }],
  });
  env.svc.reconcile();
  assert.deepEqual(env.of('training.set.logged').map((p) => [p.workoutId, p.exerciseName, p.setIndex, p.weightKg, p.date, p.backfill]),
    [['w-old', 'Squat', 0, 100, '2020-09-13', true], ['w-old', 'Squat', 2, 100, '2020-09-13', true]]);
  env.svc.reconcile();
  setup(env.backend).svc.reconcile();
  assert.equal(env.of('training.set.logged').length, 2, 'never announced twice, also not after a reload');
});

test('reconcile skips workouts finished live and reports workouts that vanished without an event', () => {
  const env = setup();
  const plan = env.svc.savePlan(PLAN);
  const w = doWorkout(env, plan, [s(60, 8)]);
  env.svc.reconcile();
  assert.equal(env.of('training.set.logged').length, 1, 'only the live set.logged');
  env.store.collection('training', 'workouts').remove(w.id); // e.g. a backup import without this workout
  env.svc.reconcile();
  assert.deepEqual(env.of('training.workout.deleted'), [{ workoutId: w.id, backfill: true }]);
  env.svc.reconcile();
  assert.equal(env.of('training.workout.deleted').length, 1);
  const w2 = doWorkout(env, plan, [s(60, 8)]);
  env.svc.deleteWorkout(w2.id);
  env.svc.reconcile();
  assert.equal(env.of('training.workout.deleted').length, 2, 'a normal delete is not reported again');
});

// ---------- exercise library: old free-text names and library names share one history ----------
const planOf = (...names) => ({ name: 'P', days: [{ name: 'A', exercises: names.map((name) => ({ name, sets: 2, reps: 8, restSec: 0 })) }] });

test('"Bankdrücken" and "Bench press" share previous sets, records and chart; stored data stays as it was', () => {
  const env = setup();
  doWorkout(env, env.svc.savePlan(planOf('Bankdrücken')), [s(60, 8)]);
  const stored = JSON.stringify(env.svc.workouts());
  const lib = env.svc.savePlan(planOf('Bench press'));
  const a = env.svc.startWorkout(lib.id, lib.days[0].id);
  assert.deepEqual(a.exercises[0].previous, [s(60, 8)]);
  assert.deepEqual(kinds(env.svc.logSet(0, 0, s(65, 8)).prs), ['e1rm', 'volume', 'weight']);
  env.svc.finishWorkout();
  assert.equal(JSON.stringify(env.svc.workouts().slice(1)), stored, 'the old workout is not rewritten');
  assert.equal(env.svc.workouts()[1].exercises[0].exerciseId, 'ex-bankdrücken');
  assert.deepEqual(exerciseSeries(env.svc.workouts(), 'ex-bench-press').map((p) => p.weight), [60, 65]);
});

test('a plan day with both names of one lift can still be started, logged and saved', () => {
  const env = setup();
  const plan = env.svc.savePlan(planOf('Bankdrücken', 'Bench press'));
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.logSet(0, 0, s(60, 8));
  env.svc.logSet(1, 0, s(40, 8));
  assert.equal(env.svc.finishWorkout().setCount, 2);
  assert.ok(env.svc.savePlan(env.svc.plan(plan.id)));
});

test('a workout that was running during the update goes on', () => {
  const env = setup();
  const plan = env.svc.savePlan(planOf('Klimmzüge'));
  env.svc.startWorkout(plan.id, plan.days[0].id);
  env.svc.logSet(0, 0, s(0, 8));
  const again = setup(env.backend, { bodyweightOn: () => ({ weightKg: 80 }) }); // reload with the new version
  again.svc.logSet(0, 1, s(5, 6));
  const w = again.svc.finishWorkout();
  assert.deepEqual(w.exercises[0].sets.map((x) => [x.weightKg, x.reps]), [[0, 8], [5, 6]]);
});

test('pull-ups: the 1RM counts the bodyweight; gaining bodyweight alone is no record', () => {
  let kg = 80;
  const env = setup(memoryBackend(), { bodyweightOn: () => ({ weightKg: kg }) });
  const plan = env.svc.savePlan(planOf('Klimmzüge'));
  doWorkout(env, plan, [s(0, 9)]);
  assert.equal(exerciseSeries(env.svc.workouts(), 'ex-pull-up', (d) => env.svc.baseKg('Klimmzüge', d))[0].e1rm, 104);
  assert.equal(env.svc.baseKg('Bench press', '2026-12-01'), 0);
  kg = 90;
  env.svc.startWorkout(plan.id, plan.days[0].id);
  assert.deepEqual(env.svc.logSet(0, 0, s(0, 9)).prs, []);
  const { prs } = env.svc.logSet(0, 1, s(10, 9));
  const est = prs.find((p) => p.kind === 'e1rm');
  assert.deepEqual([est.value, est.previous], [130, 117]);
});

test('exerciseNames lists the names of plans and history', () => {
  const env = setup();
  const plan = env.svc.savePlan(planOf('Mein Gerät'));
  doWorkout(env, plan, [s(20, 8)]);
  env.svc.deletePlan(plan.id);
  env.svc.savePlan(planOf('Squat'));
  assert.deepEqual([...new Set(env.svc.exerciseNames())].sort(), ['Mein Gerät', 'Squat']);
});
