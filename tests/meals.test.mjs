// Saved meals, undo, all-or-nothing writes, weekly overview. Owner: Nutrition Developer. node --test tests/
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import * as ui from '../js/core/ui.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';
import { createViews } from '../js/modules/nutrition/views.js';
import { itemValues } from '../js/modules/nutrition/meals.js';
import { addDays, mondayOf, weekFrom, weekOverview } from '../js/modules/nutrition/week.js';

const oats = { name: 'Oats', basis: '100g', per: { calories: 370, protein: 13, carbs: 59, fat: 7 } };
const egg = { name: 'Egg', basis: 'portion', per: { calories: 78, protein: 6.3, carbs: 0.6, fat: 5.3 } };

/** backend.failAfter(n, key): the n-th next write to a key that contains `key` fails, as if the storage were full. */
function fullBackend() {
  const m = memoryBackend();
  let left = Infinity;
  let part = '';
  return {
    ...m,
    set(k, v) { if (k.includes(part) && left-- <= 0) { left = Infinity; throw new Error('Not saved: the storage of this device is full or blocked.'); } m.set(k, v); },
    failAfter(n, key = '') { left = n; part = key; },
    dump: () => Object.fromEntries(m.keys().sort().map((k) => [k, m.get(k)])),
  };
}

function setup({ backend = fullBackend(), day = '2026-12-19' } = {}) {
  const state = { day };
  let t = 1000;
  const now = () => (t += 10);
  const store = createStore({ backend, now });
  const bus = createBus({});
  const events = [];
  bus.on('*', (e) => events.push(e));
  const db = { transaction: store.transaction, collection: (n, o) => store.collection('nutrition', n, o), doc: (n, o) => store.doc('nutrition', n, o) };
  const tracker = createTracker({ db, bus, today: () => state.day, now });
  return { store, bus, db, tracker, events, backend, state };
}
function withBreakfast(opts) {
  const s = setup(opts);
  s.tracker.logFood(oats, { amount: 60, mealGroup: 'breakfast' });
  s.tracker.logFood(egg, { amount: 2, mealGroup: 'breakfast' });
  s.meal = s.tracker.meals.create({ name: 'My breakfast', mealGroup: 'breakfast', entries: s.tracker.entries() });
  s.events.length = 0;
  return s;
}
const plain = (entries) => entries.map(({ name, calories, protein, carbs, fat, servings, mealGroup }) => ({ name, calories, protein, carbs, fat, servings, mealGroup }));

// ---------- storage.transaction ----------
test('transaction: a failure at any write restores every stored byte, tells nobody and lets the next write work', () => {
  for (let n = 0; n < 12; n += 1) {
    const backend = fullBackend();
    const store = createStore({ backend });
    const a = store.collection('nutrition', 'entries');
    const d = store.doc('nutrition', 'goals');
    a.put({ id: 'x', v: 1 });
    d.set({ calories: 1 });
    const before = backend.dump();
    const heard = [];
    store.subscribe((c) => heard.push(c));
    backend.failAfter(n);
    let failed = false;
    try { store.transaction(() => { a.put({ id: 'y', v: 2 }); a.remove('x'); d.set({ calories: 2 }); store.doc('nutrition', 'closed').set('z'); }); }
    catch (e) { failed = true; assert.match(e.message, /storage of this device is full/); }
    if (!failed) { assert.equal(n, 12, 'all writes of the transaction were tried'); continue; }
    assert.deepEqual(backend.dump(), before, `write ${n}`);
    assert.deepEqual(heard, []);
    a.put({ id: 'w', v: 3 });
    assert.equal(heard.length, 1);
    assert.equal(a.all().length, 2);
  }
});

test('a single put is all-or-nothing too (record and pending sync change)', () => {
  const backend = fullBackend();
  const store = createStore({ backend });
  const before = backend.dump();
  backend.failAfter(0, 'outbox');
  assert.throws(() => store.collection('nutrition', 'foods').put({ id: 'a' }));
  assert.deepEqual(backend.dump(), before);
});

test('a full storage for the event log does not keep an event from its listeners', () => {
  const backend = fullBackend();
  const errors = [];
  const bus = createBus({ store: createStore({ backend }), onListenerError: (e) => errors.push(e) });
  let heard = 0;
  bus.on('app.ready', () => { heard += 1; });
  backend.failAfter(0, 'eventLog');
  bus.emit('app.ready', { version: '1' });
  assert.equal(heard, 1);
  assert.equal(errors.length, 1);
});

// ---------- saving and logging ----------
test('a saved meal logs the same foods with the same values, one event each, after everything is stored', () => {
  const s = withBreakfast();
  const first = plain(s.tracker.entries());
  s.state.day = '2026-12-20';
  const seen = [];
  s.bus.on('nutrition.meal.logged', () => seen.push(s.tracker.entries().length));
  const added = s.tracker.logMeal(s.meal.id);
  assert.deepEqual(plain(added), first);
  assert.deepEqual(plain(added)[0], { name: 'Oats', calories: 222, protein: 7.8, carbs: 35.4, fat: 4.2, servings: 0.6, mealGroup: 'breakfast' });
  assert.deepEqual(seen, [2, 2], 'both were stored before the first listener heard of one');
  assert.equal(s.tracker.entries('2026-12-19').length, 2);
  assert.equal(s.tracker.logMeal(s.meal.id, { mealGroup: 'dinner' })[0].mealGroup, 'dinner');
});

test('a failure at any write of a meal leaves everything as it was and sends no event', () => {
  let tried = 0;
  for (let n = 0; n < 40; n += 1) {
    const s = withBreakfast();
    s.tracker.saveGoals({ calories: 400, protein: 20, carbs: 40, fat: 10 }); // the meal also reaches goals
    s.events.length = 0;
    const before = s.backend.dump();
    s.backend.failAfter(n);
    let failed = false;
    try { s.tracker.logMeal(s.meal.id); } catch { failed = true; }
    s.backend.failAfter(Infinity);
    if (!failed) { tried = n; break; }
    assert.deepEqual(s.backend.dump(), before, `write ${n}`);
    assert.equal(s.events.length, 0);
  }
  assert.ok(tried >= 9, `${tried} writes were made to fail`);
});

test('a photo with 4 foods is no longer logged by half', () => {
  const s = setup();
  s.backend.failAfter(2, 'nutrition:entries');
  assert.throws(() => s.tracker.logPhoto([1, 2, 3, 4].map((n) => ({ name: `f${n}`, calories: 100 })), { mealGroup: 'lunch' }), /full or blocked/);
  assert.equal(s.tracker.entries().length, 0);
  assert.equal(s.events.length, 0);
});

test('undo removes exactly the entries of that tap, also after other changes', () => {
  const s = withBreakfast();
  const first = s.tracker.logMeal(s.meal.id).map((e) => e.id);
  const second = s.tracker.logMeal(s.meal.id).map((e) => e.id);
  const other = s.tracker.quickAdd({ mealGroup: 'breakfast', calories: 50 });
  s.tracker.removeEntry(first[0]); // one of them already deleted by hand
  s.tracker.meals.remove(s.meal.id);
  s.events.length = 0;
  assert.equal(s.tracker.removeEntries(first), 1);
  assert.deepEqual(s.events.map((e) => e.payload.entryId), [first[1]]);
  const left = s.tracker.entries().map((e) => e.id);
  assert.equal(left.length, 5);
  assert.ok([...second, other.id].every((id) => left.includes(id)));
  assert.equal(s.tracker.removeEntries(first), 0);
});

test('changing or deleting a meal, or logging a food with new values, leaves entries and meals alone', () => {
  const s = withBreakfast();
  s.tracker.logMeal(s.meal.id);
  const before = JSON.stringify(s.tracker.entries());
  const [a, b] = s.meal.items;
  s.tracker.meals.update(s.meal.id, { name: 'Oat day', items: [{ id: a.id, amount: 100 }] });
  assert.equal(JSON.stringify(s.tracker.entries()), before);
  const now = s.tracker.meals.get(s.meal.id);
  assert.equal(now.name, 'Oat day');
  assert.deepEqual(itemValues(now.items[0]), { calories: 370, protein: 13, carbs: 59, fat: 7 });
  assert.ok(b && now.items.length === 1);
  s.state.day = '2026-12-20';
  s.tracker.logFood({ ...oats, per: { ...oats.per, calories: 999 } }, { amount: 10, mealGroup: 'lunch' });
  assert.equal(itemValues(s.tracker.meals.get(s.meal.id).items[0]).calories, 370);
  s.tracker.meals.remove(s.meal.id);
  assert.equal(JSON.stringify(s.tracker.entries('2026-12-19')), before);
  assert.throws(() => s.tracker.logMeal(s.meal.id), /no longer exists/);
});

test('amounts can go down and up again without losing precision', () => {
  const s = withBreakfast();
  const id = s.meal.items[0].id;
  const values = itemValues(s.meal.items[0]);
  for (const amount of [1, 0.5, 333.3, 60]) s.tracker.meals.update(s.meal.id, { name: 'x', items: [{ id, amount }] });
  assert.deepEqual(itemValues(s.tracker.meals.get(s.meal.id).items[0]), values);
});

test('an invalid change is refused as a whole', () => {
  const s = withBreakfast();
  s.tracker.meals.create({ name: 'Lunch', mealGroup: 'lunch', entries: s.tracker.entries() });
  const [a, b] = s.meal.items;
  const before = s.backend.dump();
  const keep = [{ id: a.id, amount: 10 }, { id: b.id, amount: 1 }];
  for (const bad of [
    { name: ' ', items: keep }, { name: 'lunch', items: keep }, { name: 'x', items: [] },
    { name: 'x', items: [keep[0], { id: b.id, amount: 0 }] }, { name: 'x', items: [keep[0], { id: b.id, amount: NaN }] }, { name: 'x', items: [{ id: b.id, amount: 9999 }] },
  ]) assert.throws(() => s.tracker.meals.update(s.meal.id, bad), RangeError);
  assert.throws(() => s.tracker.meals.create({ name: 'Empty', mealGroup: 'lunch', entries: [] }));
  assert.deepEqual(s.backend.dump(), before);
  assert.equal(s.tracker.meals.freeName('My breakfast'), 'My breakfast 2');
});

test('entries from before this version (no basis and amount) keep grams and portions', () => {
  const s = setup();
  const food = s.store.collection('nutrition', 'foods').put({ ...oats, id: 'f1' });
  const col = s.store.collection('nutrition', 'entries');
  const old = [col.put({ date: '2026-12-19', mealGroup: 'lunch', name: 'Oats', calories: 222, protein: 7.8, carbs: 35.4, fat: 4.2, servings: 0.6, foodId: food.id }),
    col.put({ date: '2026-12-19', mealGroup: 'lunch', name: 'Photo', calories: 100, protein: 1, carbs: 1, fat: 1, servings: 1 }),
    col.put({ date: '2026-12-19', mealGroup: 'lunch', name: 'Pinch', calories: 1, protein: 0, carbs: 0, fat: 0, servings: 0 })];
  const meal = s.tracker.meals.create({ name: 'Old', mealGroup: 'lunch', entries: old });
  assert.deepEqual(meal.items.map((i) => [i.basis, i.amount]), [['100g', 60], ['portion', 1], ['portion', 1]]);
  assert.deepEqual(s.tracker.logMeal(meal.id).map((e) => e.calories), [222, 100, 1]);
});

// ---------- backup ----------
test('backup: meals are exported and imported; an old backup keeps the meals; a damaged meal is not offered', () => {
  const s = withBreakfast();
  const dump = JSON.parse(JSON.stringify(s.store.exportAll()));
  const other = setup();
  other.store.importAll(dump);
  assert.deepEqual(plain(other.tracker.logMeal(s.meal.id)), plain(s.tracker.entries()));

  const old = JSON.parse(JSON.stringify(dump));
  delete old.data['fq:c:nutrition:meals'];
  for (const e of Object.values(old.data['fq:c:nutrition:entries'])) { delete e.basis; delete e.amount; }
  s.store.importAll(old);
  assert.equal(s.tracker.meals.list().length, 1);
  assert.equal(s.tracker.entries().length, 2);

  dump.data['fq:c:nutrition:meals'].bad = { id: 'bad', name: 'Bad', mealGroup: 'lunch', items: [{ id: 'i1', name: 'x', amount: 1 }], createdAt: 1 };
  other.store.importAll(dump);
  assert.deepEqual(other.tracker.meals.list().map((m) => m.name), ['My breakfast']);
});

// ---------- week ----------
test('weeks start on Monday, over months, years, leap days and clock changes', () => {
  for (let i = 0; i < 1200; i += 1) {
    const day = ui.addDays('2025-12-01', i);
    assert.equal(addDays('2025-12-01', i), day);
    const [y, m, d] = day.split('-').map(Number);
    const back = (new Date(y, m - 1, d, 12).getDay() + 6) % 7;
    assert.equal(mondayOf(day), ui.addDays(day, -back), day);
  }
  assert.equal(mondayOf('2027-01-01'), '2026-12-28');
  assert.equal(mondayOf('1969-12-31'), '1969-12-29');
  assert.equal(weekFrom('2026-12-16', '2026-12-21'), '2026-12-14');
  for (const bad of [undefined, 'x', '2026-13-40', '2026-02-30', '2099-01-01']) assert.equal(weekFrom(bad, '2026-12-23'), '2026-12-21', String(bad));
});

test('the average counts finished days with entries only', () => {
  const e = (date, calories) => ({ date, calories, protein: calories / 10, carbs: 1, fat: 1 });
  const entries = [e('2026-12-28', 2000), e('2026-12-28', 500), e('2026-12-31', 1500), e('2027-01-01', 9999), e('2026-12-27', 7777)];
  const w = weekOverview({ monday: '2026-12-28', today: '2027-01-01', entries });
  assert.deepEqual(w.days.map((d) => d.state), ['logged', 'none', 'none', 'logged', 'today', 'future', 'future']);
  assert.deepEqual(w.average, { calories: 2000, protein: 200, carbs: 1.5, fat: 1.5 });
  assert.equal(w.counted, 2);
  assert.equal(w.days[1].totals, null);
  assert.equal(weekOverview({ monday: '2026-12-28', today: '2026-12-28', entries: [e('2026-12-28', 100)] }).average, null);
});

// ---------- screen ----------
function openScreen(s, params = []) {
  const document = installDom();
  const root = document.createElement('section');
  const views = createViews({ tracker: s.tracker, off: {}, db: s.db });
  const went = [];
  views.mount(root, { ui, bus: s.bus, db: s.db, params, navigate: (p, o) => went.push([p, o]), back() {} });
  return { root, views, went, sheets: document.getElementById('sheets'), toasts: document.getElementById('toasts') };
}
const labelled = (root, label) => root.querySelectorAll('button').find((b) => b.getAttribute('aria-label') === label);

test('screen: save a meal, log it with one tap, a double tap counts once, undo', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 19, 9) });
  try {
    const s = setup({ day: ui.todayKey() });
    s.tracker.logFood(oats, { amount: 60, mealGroup: 'breakfast' });
    s.tracker.logFood(egg, { amount: 2, mealGroup: 'breakfast' });
    const { root, sheets, toasts } = openScreen(s);
    await labelled(root, 'Save Breakfast as meal').click();
    assert.equal(fieldInput(sheets, 'Name').value, 'My breakfast');
    await byText(sheets, 'button', 'Save meal').click();
    await byText(root, 'button', 'Meals').click();
    const row = () => root.querySelectorAll('.nutrition-food')[0];
    assert.match(row().textContent, /^My breakfast2 foods · 378 kcal/);
    await row().click();
    await row().click(); // the second tap of a double tap, on the redrawn row
    assert.equal(s.tracker.entries().length, 4);
    assert.match(toasts.textContent, /My breakfast added to Breakfast\. The Undo button follows/);
    const undo = labelled(root, 'Undo adding My breakfast');
    assert.equal(undo.textContent, 'Undo');
    assert.equal(undo.parentNode.parentNode.parentNode, row().parentNode.parentNode, 'in the list, right after the meal');

    mock.timers.tick(5000);
    s.tracker.quickAdd({ mealGroup: 'lunch', calories: 10 });
    await labelled(root, 'Undo adding My breakfast').click();
    assert.equal(s.tracker.entries().length, 3);
    assert.equal(labelled(root, 'Undo adding My breakfast'), undefined);

    await row().click();
    mock.timers.tick(700);
    await row().click(); // later: on purpose
    assert.equal(s.tracker.entries().length, 7);

    // from "+ Add" into another meal; the undo shows there while the tab with the meals is not open
    mock.timers.tick(700);
    await byText(root, 'button', 'Recent').click();
    await labelled(root, 'Add to Dinner').click();
    await sheets.querySelector('.nutrition-food').click();
    assert.equal(s.tracker.entries().filter((e) => e.mealGroup === 'dinner').length, 2);
    assert.ok(labelled(root.querySelector('.nutrition-meal--dinner'), 'Undo adding My breakfast'));
  } finally { mock.timers.reset(); }
});

test('screen: a failed tap says so and offers no undo', async () => {
  const s = withBreakfast({ day: ui.todayKey() });
  const { root, toasts } = openScreen(s);
  s.backend.failAfter(1, 'nutrition:entries');
  await root.querySelector('.nutrition-food').click();
  assert.match(toasts.textContent, /Not saved: the storage of this device is full or blocked/);
  assert.equal(s.tracker.entries().length, 2);
  assert.equal(labelled(root, 'Undo adding My breakfast'), undefined);
});

test('screen: rename, change an amount, remove a food, delete after a question', async () => {
  const s = withBreakfast({ day: ui.todayKey() });
  const { root, sheets } = openScreen(s);
  await labelled(root, 'Edit My breakfast').click();
  await type(fieldInput(sheets, 'Name'), '<b>Oats</b>');
  await type(fieldInput(sheets, 'Oats (g)'), '80,5');
  await labelled(sheets, 'Remove Egg from the meal').click();
  assert.match(sheets.querySelector('.nutrition-preview').textContent, /^298 kcal/);
  await byText(sheets, 'button', 'Save changes').click();
  const [meal] = s.tracker.meals.list();
  assert.deepEqual([meal.name, meal.items.length, meal.items[0].amount], ['<b>Oats</b>', 1, 80.5]);
  assert.equal(root.querySelectorAll('b').length, 0);

  await labelled(root, 'Edit <b>Oats</b>').click();
  const asked = byText(sheets, 'button', 'Delete meal').click();
  assert.equal(s.tracker.meals.list().length, 1, 'asks first');
  await byText(sheets, 'button', 'Delete').click();
  await asked;
  assert.equal(s.tracker.meals.list().length, 0);
  assert.equal(s.tracker.entries().length, 2);
});

test('screen: week page shows no entries, today and the current goal, and pages back', async () => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 1, 12) });
  try {
    const s = setup();
    for (const day of ['2026-12-20', '2026-12-28', '2027-01-01']) { s.state.day = day; s.tracker.quickAdd({ mealGroup: 'lunch', calories: 1000, protein: 50 }); }
    s.tracker.saveGoals({ calories: 2000, protein: 100, carbs: 200, fat: 60 });
    const { root, went } = openScreen(s, ['week', '2026-12-28']);
    assert.equal(root.querySelector('h2').textContent, '28 Dec 2026 – 3 Jan 2027');
    assert.match(root.textContent, /From 1 day with entries, without today/);
    assert.match(root.querySelector('table').textContent, /AverageCurrent goalCalories1\D?000 kcal2\D?000 kcalProtein50 g100 g/);
    const days = root.querySelectorAll('.nutrition-week__day').map((d) => d.textContent);
    assert.match(days[0], /1\D?000 kcal/);
    assert.match(days[1], /No entries/);
    assert.match(days[4], /Today, so far.*1\D?000 kcal/);
    assert.match(days[5], /–$/);
    assert.equal(labelled(root, 'Next week').getAttribute('disabled'), '');
    await labelled(root, 'Previous week').click();
    assert.deepEqual(went, [['nutrition/week/2026-12-21', { replace: true }]]);
    const first = openScreen(s, ['week', '2026-12-14']);
    assert.equal(labelled(first.root, 'Previous week').getAttribute('disabled'), '', 'nothing logged before');
    assert.match(first.root.textContent, /From 1 day with entries(?!, without)/);
    assert.doesNotMatch(root.textContent, /streak/i);
  } finally { mock.timers.reset(); }
});
