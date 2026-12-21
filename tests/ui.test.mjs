// Regression tests for UI fixes: toast tap-through, plan editor (no "null", draft kept), kcal input. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import * as ui from '../js/core/ui.js';
import training from '../js/modules/training/training.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';
import { createViews } from '../js/modules/nutrition/views.js';
import { parseProduct } from '../js/modules/nutrition/logic.js';

function context(store, module) {
  const bus = createBus({ store });
  return {
    ui, bus,
    db: { transaction: (fn) => store.transaction(fn), doc: (n, o) => store.doc(module, n, o), collection: (n, o) => store.collection(module, n, o) },
    navigate() {},
    settings: { get: () => ({ units: 'kg' }) },
  };
}
const tick = () => new Promise((r) => setImmediate(r));

// ---------- toasts must not swallow taps ----------
test('toasts let taps through to what is under them', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const css = ['css', 'js'].flatMap((dir) => readdirSync(`${root}/${dir}`, { recursive: true })
    .filter((f) => String(f).endsWith('.css'))
    .map((f) => readFileSync(`${root}/${dir}/${f}`, 'utf8'))).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector, body }));
  for (const cls of ['fq-toast', 'toast-stack']) {
    const values = rules.filter((r) => new RegExp(`\\.${cls}(?![\\w-])`).test(r.selector))
      .flatMap((r) => [...r.body.matchAll(/pointer-events\s*:\s*([\w-]+)/g)].map((m) => m[1]));
    assert.ok(values.length, `.${cls} sets pointer-events`);
    assert.deepEqual([...new Set(values)], ['none'], `.${cls}`);
  }
});

// ---------- plan editor ----------
function openEditor(store, ctx = context(store, 'training')) {
  const root = document.createElement('section');
  training.init(ctx);
  training.mount(root, { ...ctx, params: ['plan', 'new'] });
  return { root, ctx };
}

const sheets = () => document.getElementById('sheets');
const results = () => sheets().querySelectorAll('.training-picker__name').map((n) => n.textContent);
/** Opens the picker with a button of the editor, searches and taps a result. */
async function choose(root, button, query, name) {
  await (byText(root, 'button', button)).click();
  await type(sheets().querySelector('input'), query);
  await sheets().querySelectorAll('.training-picker__item').find((i) => i.querySelector('.training-picker__name').textContent === name).click();
}

test('the plan editor shows no "null" for the parts it leaves out', () => {
  installDom();
  const { root } = openEditor(createStore({ backend: memoryBackend() }));
  assert.ok(byText(root, 'button', 'Save plan'));
  assert.doesNotMatch(root.textContent, /null|undefined/);
});

test('an unsaved plan draft survives leaving the editor and a settings change; Cancel drops it', async () => {
  installDom();
  const store = createStore({ backend: memoryBackend() });
  const first = openEditor(store);
  await type(fieldInput(first.root, 'Plan name'), 'Push day');
  await choose(first.root, '+ Exercise', 'bench', 'Bench press');

  const name = fieldInput(first.root, 'Plan name');
  first.ctx.bus.emit('app.settings.changed', { reducedMotion: true, units: 'lb' });
  assert.equal(fieldInput(first.root, 'Plan name'), name, 'the form is not rebuilt under the user');
  training.unmount();

  const again = openEditor(store);
  assert.equal(fieldInput(again.root, 'Plan name').value, 'Push day');
  assert.equal(fieldInput(again.root, 'Exercise 1').textContent, 'Bench press');
  assert.match(again.root.textContent, /Unsaved changes restored/);

  await byText(again.root, 'button', 'Cancel').click();
  training.unmount();
  assert.equal(fieldInput(openEditor(store).root, 'Plan name').value, '');
  training.unmount();
});

test('exercise picker: search, pick, change, own exercise, cancel', async () => {
  installDom();
  const store = createStore({ backend: memoryBackend() });
  const { root } = openEditor(store);
  await byText(root, 'button', 'Save plan').click();
  assert.match(root.textContent, /Give the plan a name/);
  await type(fieldInput(root, 'Plan name'), 'Pull');

  await choose(root, '+ Exercise', 'klimmz', 'Pull-up');
  assert.equal(sheets().childNodes.length, 0, 'the sheet closes after a pick');
  assert.equal(fieldInput(root, 'Exercise 1').textContent, 'Pull-up');
  assert.match(root.textContent, /Rank · Upper back, Biceps/);

  await byText(root, 'button', '+ Exercise').click();
  await sheets().querySelector('.icon-btn').click(); // ✕
  assert.equal(fieldInput(root, 'Exercise 2'), null, 'closing the picker adds nothing');

  // own exercise: only offered when the library does not know the name
  await byText(root, 'button', '+ Exercise').click();
  await type(sheets().querySelector('input'), 'Bankdrücken');
  assert.equal(results()[0], 'Bench press');
  assert.doesNotMatch(sheets().textContent, /as your own exercise/);
  await type(sheets().querySelector('input'), ' <b>Sled</b>  push ');
  assert.match(sheets().textContent, /No exercise found/);
  await byText(sheets(), 'button', 'Add “<b>Sled</b> push” as your own exercise').click();
  assert.equal(fieldInput(root, 'Exercise 2').textContent, '<b>Sled</b> push', 'shown as text');
  assert.match(root.textContent, /Own exercise, no rank/);

  await choose(root, '<b>Sled</b> push', 'kh bank', 'Dumbbell bench press'); // change it
  assert.equal(fieldInput(root, 'Exercise 2').textContent, 'Dumbbell bench press');
  await byText(root, 'button', '+ Exercise').click();
  await type(sheets().querySelector('input'), 'sled drag');
  await byText(sheets(), 'button', 'Add “sled drag” as your own exercise').click();
  await byText(root, 'button', 'Save plan').click();
  training.unmount();

  const [plan] = store.collection('training', 'plans').all();
  assert.deepEqual(plan.days[0].exercises.map((e) => [e.name, e.exerciseId, e.sets]),
    [['Pull-up', 'ex-pull-up', 3], ['Dumbbell bench press', 'ex-dumbbell-bench-press', 3], ['sled drag', 'ex-sled-drag', 3]]);
  const next = openEditor(store);
  await byText(next.root, 'button', '+ Exercise').click();
  assert.equal(results()[0], 'sled drag', 'own exercises are found again, on top');
  training.unmount();
});

test('an old plan with free text keeps its names and shows what they were assigned to', () => {
  installDom();
  const store = createStore({ backend: memoryBackend() });
  const plan = store.collection('training', 'plans').put({ name: 'Alt', days: [{ id: 'd1', name: 'A', exercises: [
    { exerciseId: 'ex-bankdrücken', name: 'Bankdrücken', sets: 3, reps: 8, restSec: 90 }, { exerciseId: 'ex-mein-gerät', name: 'Mein Gerät', sets: 3, reps: 8, restSec: 90 }] }] });
  const ctx = context(store, 'training');
  training.init(ctx);
  const root = document.createElement('section');
  training.mount(root, { ...ctx, params: ['plan', plan.id] });
  assert.equal(fieldInput(root, 'Exercise 1').textContent, 'Bankdrücken');
  assert.match(root.textContent, /Bench press · Rank · Chest, Triceps, Shoulders/);
  assert.match(root.textContent, /Own exercise, no rank/);
  training.unmount();
});

// ---------- missing kcal ----------
test('a product without energy data asks for the calories before logging', async () => {
  installDom();
  const store = createStore({ backend: memoryBackend() });
  const ctx = context(store, 'nutrition');
  const tracker = createTracker({ db: ctx.db, bus: ctx.bus });
  const food = parseProduct({ code: '1', product_name: 'Bar', nutriments: { proteins_100g: 20 } });
  const views = createViews({ tracker, off: { search: async () => [food] }, db: ctx.db });
  const root = document.createElement('section');
  const sheets = document.getElementById('sheets');
  views.mount(root, ctx);

  await byText(root, 'button', 'Search').click();
  await type(sheets.querySelector('input'), 'bar');
  await byText(sheets, 'button', 'Search').click();
  await tick();
  await sheets.querySelector('.nutrition-food').click();

  const kcal = fieldInput(sheets, 'Calories per 100 g (kcal)');
  assert.ok(kcal, 'there is a field for the calories');
  await type(fieldInput(sheets, 'Amount (g)'), '50');
  await byText(sheets, 'button', 'Add').click();
  assert.equal(tracker.entries().length, 0, 'not logged as 0 kcal');
  assert.match(document.getElementById('toasts').textContent, /calorie/i);

  await type(kcal, '330');
  assert.match(sheets.querySelector('.nutrition-preview').textContent, /^165 kcal/);
  await byText(sheets, 'button', 'Add').click();
  assert.equal(tracker.totals().calories, 165);
  views.unmount();
});
