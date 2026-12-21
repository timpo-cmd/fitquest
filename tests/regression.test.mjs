// Regression tests for the findings of the "Ranks & Onboarding" user test. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile, readonlyProfile } from '../js/core/profile.js';
import * as ui from '../js/core/ui.js';
import training from '../js/modules/training/training.js';
import { createTraining } from '../js/modules/training/service.js';
import { createRanks } from '../js/modules/ranks/service.js';
import { matchStandard } from '../js/modules/ranks/standards.js';
import { parseForm, parseWeight } from '../js/modules/profile/logic.js';
import { createViews as createProfileViews } from '../js/modules/profile/views.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';
import { createViews as createNutritionViews } from '../js/modules/nutrition/views.js';

const tick = () => new Promise((r) => setImmediate(r));

function env({ weightKg = 64.5 } = {}) {
  const store = createStore({ backend: memoryBackend() });
  const bus = createBus({ store });
  const dbFor = (m) => ({ transaction: (fn) => store.transaction(fn), doc: (n, o) => store.doc(m, n, o), collection: (n, o) => store.collection(m, n, o) });
  const profile = createProfile({ store, bus });
  profile.logBodyweight(weightKg);
  profile.save({ sex: 'female', age: 29, heightCm: 168, activity: 'moderate', goal: 'cut', weeklyPaceKg: 0.5, completedAt: 1 });
  const log = [];
  bus.on('*', (e) => log.push(e));
  const ctx = (module) => ({
    ui, bus, db: dbFor(module), profile: module === 'profile' ? profile : readonlyProfile(profile),
    navigate() {}, settings: { get: () => ({ units: 'kg' }) },
  });
  return { store, bus, dbFor, profile, ctx, of: (t) => log.filter((e) => e.type === t) };
}

/** A running workout of one exercise on screen. */
function workoutScreen(name = 'Bankdrücken') {
  const document = installDom();
  const e = env();
  const ctx = e.ctx('training');
  const svc = createTraining({ db: ctx.db, bus: e.bus });
  const plan = svc.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name, sets: 3, reps: 8, restSec: 0 }] }] });
  svc.startWorkout(plan.id, plan.days[0].id);
  training.init(ctx);
  const root = document.createElement('section');
  training.mount(root, { ...ctx, params: ['workout'] });
  const input = (label) => root.querySelectorAll('input').find((i) => i.getAttribute('aria-label') === `${name} set ${label}`);
  const button = (label) => root.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === label);
  return { ...e, svc, root, document, input, check: (n) => button(`${name} set ${n} done`).click(), button, stop: () => training.unmount() };
}
const weights = (svc) => svc.active().exercises[0].sets.map((s) => s.weightKg);

// ---------- F1 decimal comma ----------
test('F1: number fields are text fields with a decimal keypad, and a comma is a decimal sign', () => {
  installDom();
  const el = ui.numberInput({ min: '0' });
  assert.equal(el.getAttribute('type'), 'text');
  assert.equal(el.getAttribute('inputmode'), 'decimal');
  for (const [text, value] of [['42,5', 42.5], ['42.5', 42.5], [' 7 ', 7], [',5', 0.5], ['12,', 12]]) assert.equal(ui.parseNumber(text), value, text);
  for (const text of ['', ' ', 'abc', '1,2,3', '1.800,5', '0x10', '1e3']) assert.ok(Number.isNaN(ui.parseNumber(text)), text);
  // whole-number fields (review D2): "2.000" kcal is two thousand, not 2
  for (const [text, value] of [['2.000', 2000], ["2'000", 2000], ['2 000', 2000], ['1,600', 1600], ['12.345.678', 12345678], ['2000', 2000], ['42,5', 42.5]]) {
    assert.equal(ui.parseNumber(text, { whole: true }), value, text);
  }
  assert.equal(ui.parseNumber('2.000'), 2, 'decimal fields keep the dot as decimal sign');
  assert.ok(Number.isNaN(ui.parseNumber('2.00.0', { whole: true })));
});

test('F1: "42,5" kg in a workout logs 42.5 kg, not 425', async () => {
  const s = workoutScreen();
  await type(s.input('1 weight in kg'), '42,5');
  await s.check(1);
  assert.equal(s.of('training.set.logged')[0].payload.weightKg, 42.5);
  s.stop();
});

test('F1: onboarding and bodyweight accept a comma', () => {
  assert.equal(parseWeight('64,5', 'kg').kg, 64.5);
  const draft = { name: '', sex: 'female', age: '29', birthDate: '', heightCm: '167,5', weight: '64,5', activity: 'light', goal: 'maintain', pace: 0 };
  const r = parseForm(draft, { units: 'kg' });
  assert.deepEqual([r.errors, r.patch.heightCm, r.weightKg], [[], 167.5, 64.5]);
  assert.match(parseForm({ ...draft, age: 'x' }, { units: 'kg' }).errors.join(), /whole age/);
});

test('F1: "12,5" g protein in Quick add logs 12.5 g, not 125', async () => {
  const document = installDom();
  const e = env();
  const ctx = e.ctx('nutrition');
  const tracker = createTracker({ db: ctx.db, bus: e.bus });
  const views = createNutritionViews({ tracker, off: {}, db: ctx.db });
  const root = document.createElement('section');
  views.mount(root, ctx);
  await byText(root, 'button', 'Quick add').click();
  const sheets = document.getElementById('sheets');
  await type(fieldInput(sheets, 'Protein (g)'), '12,5');
  await byText(sheets, 'button', 'Add').click();
  assert.equal(tracker.entries()[0].protein, 12.5);
  views.unmount();
});

// ---------- F2 dumbbell names ----------
test('F2: dumbbell and other-equipment names never get a barbell rank', () => {
  for (const name of ['KH Bankdrücken', 'KH-Bankdrücken', 'KHBankdrücken', 'Bankdrücken KH', 'Bankdrücken mit KH', 'DB Bench Press',
    'Kurz Hantel Bankdrücken']) assert.equal(matchStandard(name)?.id, 'db-bench', name);
  for (const name of ['KH Schrägbankdrücken', 'KH Schulterdrücken', 'KH Kreuzheben', 'KH Kniebeugen', 'DB Deadlift',
    'Kettlebell Deadlift', 'SZ Bankdrücken', 'Smith Squat', 'Latrudern']) {
    assert.equal(matchStandard(name), null, name);
  }
});

test('F2: barbell spellings still match, also "LH Rudern" and "Tiefe Kniebeuge"', () => {
  for (const [name, id] of [['LH Bankdrücken', 'bench'], ['BB Bench Press', 'bench'], ['LH Rudern', 'row'], ['Tiefe Kniebeuge', 'squat'], ['Kniebeugen', 'squat']]) {
    assert.equal(matchStandard(name)?.id, id, name);
  }
});

// ---------- F3 removing single sets ----------
test('F3: an unchecked extra set can be removed during the workout', async () => {
  const s = workoutScreen();
  const remove = () => s.button('Remove last set of Bankdrücken');
  await remove().click();
  assert.equal(s.svc.active().exercises[0].sets.length, 2);
  await type(s.input('2 weight in kg'), '40');
  await s.check(2);
  assert.equal(remove().getAttribute('disabled'), '', 'a checked set is not removed');
  assert.throws(() => s.svc.removeSet(0), /unchecked/);
  s.stop();
});

test('F3: one set of a finished workout can be deleted; volume, records and ranks follow', () => {
  installDom();
  const e = env();
  const svc = createTraining({ db: e.dbFor('training'), bus: e.bus });
  const ranks = createRanks({ db: e.dbFor('ranks'), bus: e.bus, profile: readonlyProfile(e.profile) });
  const plan = svc.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Bankdrücken', sets: 2, reps: 8, restSec: 0 }] }] });
  const run = (...loads) => {
    svc.startWorkout(plan.id, plan.days[0].id);
    loads.forEach((weightKg, i) => svc.logSet(0, i, { weightKg, reps: 8 }));
    return svc.finishWorkout();
  };
  run(30, 30);
  const w = run(40, 200);
  const exerciseId = w.exercises[0].exerciseId;
  assert.equal(ranks.view().exercises[0].tier, 'grandmaster');
  assert.ok(w.prs.some((p) => p.value === 200));

  assert.equal(svc.deleteSet(w.id, exerciseId, 1), true);
  const after = svc.workout(w.id);
  assert.deepEqual([after.setCount, after.volumeKg], [1, 320]);
  assert.ok(after.prs.length && after.prs.every((p) => p.value !== 200), 'records are recomputed');
  assert.equal(ranks.view().exercises[0].best.weightKg, 40);
  assert.notEqual(ranks.view().exercises[0].tier, 'grandmaster');
  assert.equal(e.of('training.set.unlogged').length, 1);

  assert.equal(svc.deleteSet(w.id, exerciseId, 0), true);
  assert.equal(svc.workout(w.id), null, 'the last set takes the workout with it');
  assert.equal(e.of('training.workout.deleted').length, 1);
  assert.equal(svc.deleteSet(w.id, exerciseId, 0), false);
});

test('F3: a backup import that changes a workout re-ranks it on the next start', () => {
  installDom();
  const e = env();
  const boot = () => ({
    svc: createTraining({ db: e.dbFor('training'), bus: e.bus }),
    ranks: createRanks({ db: e.dbFor('ranks'), bus: e.bus, profile: readonlyProfile(e.profile) }),
  });
  const { svc, ranks } = boot();
  const plan = svc.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Bankdrücken', sets: 2, reps: 8, restSec: 0 }] }] });
  svc.startWorkout(plan.id, plan.days[0].id);
  svc.logSet(0, 0, { weightKg: 30, reps: 8 });
  svc.logSet(0, 1, { weightKg: 50, reps: 8 });
  const w = svc.finishWorkout();
  const backup = e.store.exportAll();
  svc.deleteSet(w.id, w.exercises[0].exerciseId, 1);
  assert.equal(ranks.view().exercises[0].best.weightKg, 30);
  e.store.importAll(backup);
  svc.reconcile();
  assert.equal(ranks.view().exercises[0].best.weightKg, 50);
  assert.equal(svc.reconcile(), 0, 'only once');
});

// ---------- F4 weight of the next set ----------
test('F4: the next open sets take the weight over, follow a correction and keep typed values', async () => {
  const s = workoutScreen();
  await type(s.input('1 weight in kg'), '42,5');
  await s.check(1);
  assert.deepEqual(weights(s.svc), [42.5, 42.5, 42.5]);
  assert.equal(s.input('2 weight in kg').value, '42.5');

  await s.check(1); // uncheck, correct
  await type(s.input('1 weight in kg'), '40');
  await s.check(1);
  assert.deepEqual(weights(s.svc), [40, 40, 40]);

  await type(s.input('3 weight in kg'), '45');
  await s.check(2);
  assert.deepEqual(weights(s.svc), [40, 40, 45]);
  s.stop();
});

test('F4: checking a set without a weight says that it counts as bodyweight', async () => {
  const s = workoutScreen('Liegestütze');
  await s.check(1);
  assert.match(s.document.getElementById('toasts').textContent, /bodyweight \(0 kg\)/);
  assert.equal(s.of('training.set.logged')[0].payload.weightKg, 0);
  s.stop();
});

test('pull-ups: an empty weight is normal (bodyweight), the screen asks for the added weight only', async () => {
  const s = workoutScreen('Klimmzüge');
  assert.match(s.root.textContent, /Added weight only, empty = bodyweight/);
  assert.equal(s.input('1 weight in kg').getAttribute('placeholder'), '+kg');
  await s.check(1);
  assert.equal(s.document.getElementById('toasts').textContent.includes('No weight entered'), false);
  assert.equal(s.of('training.set.logged')[0].payload.weightKg, 0);
  s.stop();
  const db = workoutScreen('KH Bankdrücken');
  assert.match(db.root.textContent, /Weight per dumbbell/);
  db.stop();
  const bar = workoutScreen('Bankdrücken');
  assert.doesNotMatch(bar.root.textContent, /per dumbbell|Added weight/);
  bar.stop();
});

// ---------- F5 plausibility ----------
test('F5: a weight above 4 x bodyweight is only logged after a confirmation', async () => {
  const s = workoutScreen();
  const sheets = () => s.document.getElementById('sheets');
  await type(s.input('1 weight in kg'), '425');
  let done = s.check(1);
  await tick();
  await byText(sheets(), 'button', 'Cancel').click();
  await done;
  assert.equal(s.of('training.set.logged').length, 0);

  done = s.check(1);
  await tick();
  await byText(sheets(), 'button', 'Log it').click();
  await done;
  assert.equal(s.of('training.set.logged').length, 1);
  await s.check(2); // the same weight again is not asked a second time
  assert.equal(s.of('training.set.logged').length, 2);
  s.stop();
});

// ---------- F6 / F7 profile and settings controls ----------
test('F6: the weekly pace options are in ascending order', () => {
  const document = installDom();
  const e = env();
  const views = createProfileViews();
  const root = document.createElement('section');
  views.mount(root, e.ctx('profile'));
  const select = root.querySelectorAll('select').find((el) => el.textContent.includes('per week') && !el.textContent.includes('workouts'));
  assert.deepEqual(select.childNodes.map((o) => o.getAttribute('value')), ['0.25', '0.5', '0.75', '1']);
  views.unmount();
});

test('F7: a button group is not wrapped in a <label>, so tapping its caption changes nothing', () => {
  installDom();
  const group = ui.segmented({ label: 'Weight unit', value: 'lb', options: [{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }] });
  assert.equal(ui.field({ label: 'Weight unit', input: group }).tagName, 'DIV');
  assert.equal(ui.field({ label: 'Name', input: ui.input() }).tagName, 'LABEL');
});

// ---------- F11 / F13 ----------
test('F11: dates are shown in the language of the app', () => {
  assert.equal(ui.fmtDate('2026-12-20', { day: 'numeric', month: 'long' }), '20 December');
});

test('F13: every exercise marked "Rank" in the picker has a strength standard', async () => {
  const document = installDom();
  const e = env();
  const ctx = e.ctx('training');
  training.init(ctx);
  const root = document.createElement('section');
  training.mount(root, { ...ctx, params: ['plan', 'new'] });
  await byText(root, 'button', '+ Exercise').click();
  const items = document.getElementById('sheets').querySelectorAll('.training-picker__item');
  assert.ok(items.length >= 70);
  const nameOf = (i) => i.querySelector('.training-picker__name').textContent;
  const ranked = items.filter((i) => i.querySelector('.fq-chip'));
  assert.ok(ranked.length >= 16);
  for (const i of items) assert.equal(!!matchStandard(nameOf(i)), ranked.includes(i), nameOf(i));
  training.unmount();
});
