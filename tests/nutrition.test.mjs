// Nutrition module tests. Owner: Nutrition Developer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { sumMacros, calcGoals, scaleMacros, isBarcode, parseProduct } from '../js/modules/nutrition/logic.js';
import { createTracker, DEFAULT_GOALS } from '../js/modules/nutrition/tracker.js';
import { createOffClient, OffError } from '../js/modules/nutrition/off.js';

function setup({ day = '2026-12-19', backend = memoryBackend() } = {}) {
  let t = 1000;
  const state = { day };
  const store = createStore({ backend, now: () => ++t });
  const bus = createBus({ store });
  const events = [];
  bus.on('*', (e) => events.push(e));
  const db = {
    collection: (n, o) => store.collection('nutrition', n, o),
    doc: (n, o) => store.doc('nutrition', n, o),
    transaction: (fn) => store.transaction(fn),
  };
  const tracker = createTracker({ db, bus, today: () => state.day, now: () => ++t });
  return { tracker, bus, events, backend, state, of: (type) => events.filter((e) => e.type === type).map((e) => e.payload) };
}
const oats = { name: 'Oats', basis: '100g', per: { calories: 370, protein: 13, carbs: 59, fat: 7 } };

// ---------- logic ----------
test('sumMacros adds entries and rounds to one decimal', () => {
  assert.deepEqual(sumMacros([{ calories: 100.04, protein: 0.1, carbs: 1, fat: 2 }, { calories: 50, protein: 0.2, carbs: 1, fat: 0 }]),
    { calories: 150, protein: 0.3, carbs: 2, fat: 2 });
  assert.deepEqual(sumMacros([]), { calories: 0, protein: 0, carbs: 0, fat: 0 });
});

test('scaleMacros scales per-100g values by grams and per-portion values by count', () => {
  assert.deepEqual(scaleMacros(oats, 50), { calories: 185, protein: 6.5, carbs: 29.5, fat: 3.5, servings: 0.5 });
  assert.equal(scaleMacros({ basis: 'portion', per: oats.per }, 2).calories, 740);
});

const man = { sex: 'male', age: 30, weightKg: 80, heightCm: 180, activity: 'moderate' };

test('calcGoals: Mifflin-St Jeor x activity, adjusted by the weekly pace; protein per kg, fat share, rest carbs', () => {
  // BMR 1780, x1.55 = 2759; 0.5 kg/week = 550 kcal/day, 0.25 = 275
  assert.deepEqual(calcGoals({ ...man, goal: 'maintain', weeklyPaceKg: 0 }), { calories: 2760, protein: 128, carbs: 355, fat: 92 });
  assert.deepEqual(calcGoals({ ...man, goal: 'cut', weeklyPaceKg: 0.5 }), { calories: 2210, protein: 160, carbs: 255, fat: 61 });
  assert.deepEqual(calcGoals({ ...man, goal: 'bulk', weeklyPaceKg: 0.25 }), { calories: 3030, protein: 144, carbs: 425, fat: 84 });
  assert.equal(calcGoals({ ...man, goal: 'maintain', weeklyPaceKg: 1 }).calories, 2760, 'pace does not apply to maintain');
});

test('calcGoals keeps a minimum, caps protein at 40 % and gives under-18s no deficit', () => {
  assert.deepEqual(calcGoals({ sex: 'female', age: 60, weightKg: 45, heightCm: 150, activity: 'sedentary', goal: 'cut', weeklyPaceKg: 1.5 }),
    { calories: 1200, protein: 90, carbs: 136, fat: 33 });
  const heavy = calcGoals({ sex: 'male', age: 40, weightKg: 200, heightCm: 170, activity: 'sedentary', goal: 'cut', weeklyPaceKg: 1.5 });
  assert.equal(heavy.protein, 179);
  assert.ok(heavy.carbs > 0);
  const teen = { ...man, age: 16 };
  assert.equal(calcGoals({ ...teen, goal: 'cut', weeklyPaceKg: 1 }).calories, calcGoals({ ...teen, goal: 'maintain' }).calories);
});

test('calcGoals accepts the whole range of the shared profile and rejects anything else', () => {
  assert.ok(calcGoals({ sex: 'female', age: 13, weightKg: 25, heightCm: 100, activity: 'sedentary', goal: 'maintain' }).calories);
  assert.ok(calcGoals({ sex: 'male', age: 100, weightKg: 350, heightCm: 250, activity: 'athlete', goal: 'bulk', weeklyPaceKg: 1.5 }).calories);
  assert.throws(() => calcGoals({ ...man, age: null, goal: 'maintain' }), /age/i);
  assert.throws(() => calcGoals({ ...man, weightKg: NaN, goal: 'maintain' }), /weight/i);
});

test('isBarcode accepts 8-14 digits only', () => {
  assert.ok(isBarcode('3017620422003'));
  assert.ok(isBarcode('12345678'));
  for (const bad of ['1234567', '123456789012345', '12345abc', '../x', '']) assert.equal(isBarcode(bad), false, bad);
});

test('parseProduct maps OFF data, converts kJ, and returns null without nutrition', () => {
  const p = parseProduct({ code: '123', product_name: 'Skyr', brands: ['A', 'B'], serving_quantity: '150',
    nutriments: { 'energy-kcal_100g': 62, proteins_100g: 11, carbohydrates_100g: 4, fat_100g: 0.5 } });
  assert.deepEqual(p, { id: 'off-123', barcode: '123', name: 'Skyr (A)', basis: '100g', servingGrams: 150,
    per: { calories: 62, protein: 11, carbs: 4, fat: 0.5 } });
  assert.equal(parseProduct({ code: '1', brands: 'X, Y', nutriments: { 'energy-kj_100g': 418.4 } }).per.calories, 100);
  assert.equal(parseProduct({ code: '1', product_name: 'Empty', nutriments: {} }), null);
});

// ---------- tracker ----------
test('quickAdd stores the entry, emits meal.logged and survives a reload', () => {
  const s = setup();
  const e = s.tracker.quickAdd({ mealGroup: 'lunch', calories: 500, protein: 30 });
  assert.deepEqual(s.of('nutrition.meal.logged'), [{ entryId: e.id, date: '2026-12-19', mealGroup: 'lunch', name: 'Quick add',
    calories: 500, protein: 30, carbs: 0, fat: 0, servings: 1, viaQuickAdd: true }]);
  const again = setup({ backend: s.backend });
  assert.equal(again.tracker.entries('2026-12-19').length, 1);
  assert.equal(again.tracker.totals('2026-12-19').calories, 500);
});

test('quickAdd rejects empty, negative and unknown meal group without storing', () => {
  const s = setup();
  for (const bad of [{ mealGroup: 'lunch' }, { mealGroup: 'lunch', calories: -1 }, { mealGroup: 'brunch', calories: 5 }]) {
    assert.throws(() => s.tracker.quickAdd(bad));
  }
  assert.equal(s.tracker.entries('2026-12-19').length, 0);
});

test('logFood scales, records a recent food with foodId, and named quick adds become recents', () => {
  const s = setup();
  s.tracker.logFood(oats, { amount: 50, mealGroup: 'breakfast' });
  s.tracker.logFood(oats, { amount: 100, mealGroup: 'breakfast' });
  s.tracker.quickAdd({ mealGroup: 'snack', name: 'Bar', calories: 200 });
  s.tracker.quickAdd({ mealGroup: 'snack', calories: 10 });
  const recents = s.tracker.recents();
  assert.deepEqual(recents.map((f) => f.name), ['Bar', 'Oats']);
  assert.equal(recents[1].lastAmount, 100);
  assert.equal(s.of('nutrition.meal.logged')[0].foodId, recents[1].id);
});

test('favorites can be toggled and persist', () => {
  const s = setup();
  s.tracker.logFood(oats, { amount: 50, mealGroup: 'breakfast' });
  const [food] = s.tracker.recents();
  s.tracker.toggleFavorite(food.id);
  s.tracker.logFood(food, { amount: 50, mealGroup: 'breakfast' });
  assert.deepEqual(setup({ backend: s.backend }).tracker.favorites().map((f) => f.name), ['Oats']);
  s.tracker.toggleFavorite(food.id);
  assert.equal(s.tracker.favorites().length, 0);
});

test('removeEntry emits meal.removed once', () => {
  const s = setup();
  const e = s.tracker.quickAdd({ mealGroup: 'dinner', calories: 100 });
  s.tracker.removeEntry(e.id);
  s.tracker.removeEntry(e.id);
  assert.deepEqual(s.of('nutrition.meal.removed'), [{ entryId: e.id, date: '2026-12-19' }]);
  assert.equal(s.tracker.totals('2026-12-19').calories, 0);
});

test('goals: defaults, save emits goals.updated, invalid goals are rejected', () => {
  const s = setup();
  assert.deepEqual(s.tracker.goals(), DEFAULT_GOALS);
  const g = { calories: 2000, protein: 150, carbs: 200, fat: 60 };
  s.tracker.saveGoals(g);
  assert.deepEqual(s.of('nutrition.goals.updated'), [g]);
  assert.deepEqual(setup({ backend: s.backend }).tracker.goals(), g);
  assert.throws(() => s.tracker.saveGoals({ ...g, protein: 0 }));
});

test('goal.reached fires once per day and macro, also after remove and re-add', () => {
  const s = setup();
  s.tracker.saveGoals({ calories: 1000, protein: 50, carbs: 200, fat: 60 });
  const e = s.tracker.quickAdd({ mealGroup: 'lunch', calories: 600, protein: 60 });
  assert.deepEqual(s.of('nutrition.goal.reached'), [{ date: '2026-12-19', macro: 'protein', value: 60, goal: 50 }]);
  s.tracker.removeEntry(e.id);
  s.tracker.quickAdd({ mealGroup: 'lunch', calories: 1200, protein: 60 });
  assert.deepEqual(s.of('nutrition.goal.reached').map((p) => p.macro), ['protein', 'calories']);
});

test('closeDay summarizes the previous logged day exactly once', () => {
  const s = setup({ day: '2026-12-17' });
  s.tracker.saveGoals({ calories: 1000, protein: 50, carbs: 200, fat: 60 });
  s.tracker.quickAdd({ mealGroup: 'lunch', calories: 1100, protein: 20 });
  s.tracker.closeDay();
  assert.equal(s.of('nutrition.day.closed').length, 0, 'same day is not closed');
  s.state.day = '2026-12-19';
  s.tracker.closeDay();
  s.tracker.closeDay();
  assert.deepEqual(s.of('nutrition.day.closed'), [{ date: '2026-12-17', calories: 1100, protein: 20, carbs: 0, fat: 0, goalsMet: ['calories'] }]);
});

// ---------- Open Food Facts client ----------
const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const hit = { code: '3017620422003', product_name: 'Spread', nutriments: { 'energy-kcal_100g': 539 } };
function client(handler, extra = {}) {
  const calls = [];
  let t = 0;
  const off = createOffClient({ fetch: async (url, opts) => { calls.push({ url: new URL(url), opts }); return handler(url); },
    now: () => t, isOnline: () => true, ...extra });
  return { off, calls, tick: (ms) => { t += ms; } };
}
const code = (c) => (e) => e instanceof OffError && e.code === c;

test('OFF search sends only the term, without cookies or referrer, and drops products without nutrition', async () => {
  const { off, calls } = client(() => reply({ hits: [hit, { code: '2', nutriments: {} }] }));
  const res = await off.search('  nut spread ');
  assert.deepEqual(res.map((r) => r.name), ['Spread']);
  assert.equal(calls[0].url.origin, 'https://search.openfoodfacts.org');
  assert.deepEqual([...calls[0].url.searchParams.keys()].sort(), ['fields', 'page_size', 'q']);
  assert.equal(calls[0].url.searchParams.get('q'), 'nut spread');
  assert.equal(calls[0].opts.credentials, 'omit');
  assert.equal(calls[0].opts.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].opts.headers, undefined);
});

test('OFF barcode lookup: found, unknown, invalid', async () => {
  const { off, calls } = client((url) => (url.includes('3017620422003') ? reply({ status: 1, product: hit }) : reply({ status: 0 }, 404)));
  assert.equal((await off.lookup('3017620422003')).name, 'Spread');
  await assert.rejects(off.lookup('12345678'), code('not-found'));
  await assert.rejects(off.lookup('abc'), code('invalid'));
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url.pathname, '/api/v2/product/3017620422003.json');
});

test('OFF client throttles to the published limits and caches repeats', async () => {
  const { off, calls, tick } = client(() => reply({ hits: [hit] }));
  for (let i = 0; i < 10; i++) await off.search(`q${i}`);
  await off.search('q0'); // cached, no request
  assert.equal(calls.length, 10);
  await assert.rejects(off.search('q10'), code('rate-limit'));
  tick(60_000);
  await off.search('q10');
  assert.equal(calls.length, 11);
});

test('OFF client maps offline, network failure, 429 and server errors', async () => {
  const off1 = client(() => reply({}), { isOnline: () => false });
  await assert.rejects(off1.off.search('milk'), code('offline'));
  assert.equal(off1.calls.length, 0);
  await assert.rejects(client(() => { throw new TypeError('failed'); }).off.search('milk'), code('network'));
  await assert.rejects(client(() => reply({}, 429)).off.search('milk'), code('rate-limit'));
  await assert.rejects(client(() => reply({}, 503)).off.search('milk'), code('server'));
});

test('parseProduct strips the language prefix of brand tags', () => {
  assert.equal(parseProduct({ code: '1', product_name: 'Skyr', brands: ['xx:arla'], nutriments: { proteins_100g: 10 } }).name, 'Skyr (arla)');
});

test('two products with the same name stay separate; favorite is not inherited', () => {
  const s = setup();
  s.tracker.logFood({ ...oats, id: 'off-1' }, { amount: 50, mealGroup: 'lunch' });
  s.tracker.toggleFavorite('off-1');
  s.tracker.logFood({ ...oats, id: 'off-2' }, { amount: 50, mealGroup: 'lunch' });
  assert.deepEqual(s.tracker.favorites().map((f) => f.id), ['off-1']);
  assert.equal(s.tracker.recents().length, 2);
});
