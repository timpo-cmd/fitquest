// Exercise detail page, chart, rank history, cached ranks and the way back. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile, readonlyProfile, bodyweightLookup } from '../js/core/profile.js';
import { createRouter } from '../js/core/router.js';
import * as ui from '../js/core/ui.js';
import { createTraining } from '../js/modules/training/service.js';
import trainingModule from '../js/modules/training/training.js';
import { computeRanks, tierIndex } from '../js/modules/ranks/logic.js';
import { createRanks } from '../js/modules/ranks/service.js';
import { dateLabels, niceTicks, progressChart } from '../js/modules/ranks/chart.js';
import ranksModule from '../js/modules/ranks/ranks.js';

const TODAY = '2026-12-20';
const HREF = (key) => `#/progress/${key}`;

/** Store, bus, profile, training and the ranks service on one device. */
function device({ units = 'kg' } = {}) {
  const document = installDom();
  document.documentElement.dataset.reducedMotion = 'false';
  let t = Date.parse(`${TODAY}T10:00:00`);
  const now = () => (t += 1000);
  const store = createStore({ backend: memoryBackend(), now });
  const bus = createBus({ store, now });
  const profile = createProfile({ store, bus, today: () => TODAY });
  const db = (module) => ({ doc: (n, o) => store.doc(module, n, o), collection: (n, o) => store.collection(module, n, o) });
  const training = createTraining({ db: db('training'), bus, now, bodyweightOn: (d) => profile.bodyweightOn(d) });
  const ranks = createRanks({ db: db('ranks'), bus, profile: readonlyProfile(profile) });
  const ctx = {
    ui, bus, db: db('ranks'), profile: readonlyProfile(profile), slots: { fx: document.getElementById('fx') },
    settings: { get: () => ({ units }), motionAllowed: ui.motionAllowed }, navigate(p) { ctx.went = p; }, back(p) { ctx.wentBack = p; },
  };
  let n = 0;
  /** A finished workout of the past, as training stores it: past('2026-01-05', { Squat: [[100, 5], [90, 8]] }). */
  const past = (date, exercises) => db('training').collection('workouts').put({
    id: `w-${n += 1}`, planName: 'P', dayName: 'A', date, startedAt: Date.parse(`${date}T18:00:00`), finishedAt: Date.parse(`${date}T19:00:00`),
    durationSec: 3600, setCount: 1, volumeKg: 1, prs: [],
    exercises: Object.entries(exercises).map(([name, sets]) => ({ exerciseId: `ex-${name.toLowerCase().replace(/\s+/g, '-')}`, name,
      sets: sets.map(([weightKg, reps], setIndex) => ({ setIndex, weightKg, reps })) })),
  });
  return { document, store, bus, profile, db, training, ranks, ctx, past };
}
function onboard({ profile }, log = { '2026-01-01': 80 }, sex = 'male') {
  for (const [date, kg] of Object.entries(log)) profile.logBodyweight(kg, { date });
  profile.save({ sex, age: 30, heightCm: 180, activity: 'moderate', goal: 'maintain', weeklyPaceKg: 0, completedAt: 1 });
}
const only = (view, name) => view.exercises.find((e) => e.name === name);

// ---------- calculation ----------
test('the last rank-up is always the rank of today and the best day its score (random histories)', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const names = ['Bankdrücken', 'Bench Press', 'Klimmzüge', 'Dips', 'KH Curls', 'Squat', 'Mein Gerät'];
  for (let round = 0; round < 60; round += 1) {
    const date = () => `2026-${String(1 + rnd(12)).padStart(2, '0')}-${String(1 + rnd(28)).padStart(2, '0')}`;
    const log = Array.from({ length: rnd(6) }, () => ({ date: date(), weightKg: 55 + rnd(60) })).sort((a, b) => a.date.localeCompare(b.date));
    const sets = Array.from({ length: 1 + rnd(80) }, (_, i) => {
      const name = names[rnd(names.length)];
      return { workoutId: `w${rnd(9)}`, exerciseId: `ex-${name}`, name, setIndex: i, reps: rnd(13), weightKg: rnd(300) / 2, date: date() };
    });
    const view = computeRanks({ sets, sex: rnd(2) ? 'male' : 'female', bodyweightOn: bodyweightLookup(log), latestBodyweight: () => log.at(-1) ?? null });
    for (const e of view.exercises) {
      assert.equal(e.rankUps[0]?.tier ?? 'unranked', e.tier ?? 'unranked', `${e.name}: timeline and rank agree`);
      const scores = e.history.filter((d) => d.score !== null).map((d) => d.score);
      assert.equal(scores.length ? Math.max(...scores) : null, e.score, `${e.name}: highest point = score of today`);
      assert.equal(e.history.reduce((n, d) => n + d.items.length, 0), e.setCount, 'every set is listed');
      assert.ok(e.rankUps.every((u, i, all) => !i || (u.date < all[i - 1].date && u.tierIndex < all[i - 1].tierIndex)), 'newest first, only upwards');
      assert.ok(e.rankUps.every((u) => tierIndex(u.previousTier) < u.tierIndex));
    }
    assert.equal(view.timeline.length, view.exercises.reduce((n, e) => n + e.rankUps.length, 0));
    assert.ok(view.timeline.every((u, i, all) => !i || u.date <= all[i - 1].date));
  }
});

test('old sets count with the bodyweight of their day; the best 1RM can be on another day than the best score', () => {
  const s = device();
  onboard(s, { '2026-02-01': 70, '2026-08-01': 90 });
  s.past('2026-01-10', { Squat: [[70, 1]] }); // before the first entry: 70 kg → 1.0 = Silver
  s.past('2026-03-10', { Squat: [[105, 1]] }); // 105 / 70 = 1.5 = Platinum
  s.past('2026-09-10', { Squat: [[120, 1]] }); // 120 / 90 = 1.33 = Gold
  s.training.reconcile();
  const e = only(s.ranks.view(), 'Squat');
  assert.deepEqual(e.rankUps.map((u) => [u.date, u.previousTier, u.tier]), [['2026-03-10', 'silver', 'platinum'], ['2026-01-10', 'unranked', 'silver']]);
  assert.equal(e.tier, 'platinum');
  assert.deepEqual([e.best.date, e.best.e1rm], ['2026-03-10', 105], 'the set behind the rank');
  assert.deepEqual([e.bestE1rm.date, e.bestE1rm.e1rm], ['2026-09-10', 120], 'the highest 1RM');
  const top = (k) => e.history.reduce((b, d) => (d[k] > b[k] ? d : b)).date;
  assert.deepEqual([top('score'), top('e1rm')], ['2026-03-10', '2026-09-10'], 'the two charts peak on different days');
});

test('heaviest set, sets per day in their order, and all names of one exercise together', () => {
  const s = device();
  onboard(s);
  s.past('2026-03-01', { Bankdrücken: [[60, 8], [70, 5], [70, 6]] });
  s.past('2026-04-01', { 'Bench Press': [[65, 10]] });
  s.training.reconcile();
  const { exercises } = s.ranks.view();
  assert.equal(exercises.length, 1);
  const [e] = exercises;
  assert.equal(e.name, 'Bench Press', 'the name used last');
  assert.deepEqual([e.heaviest.weightKg, e.heaviest.reps, e.heaviest.date], [70, 6, '2026-03-01'], 'same weight: more reps');
  assert.deepEqual(e.history.map((d) => [d.date, d.items.map((i) => i.weightKg)]), [['2026-04-01', [65]], ['2026-03-01', [60, 70, 70]]]);

  const live = device();
  onboard(live);
  const plan = live.training.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Squat', sets: 3, reps: 5, restSec: 0 }] }] });
  live.training.startWorkout(plan.id, plan.days[0].id);
  [50, 60, 70].forEach((weightKg, i) => live.training.logSet(0, i, { weightKg, reps: 5 }));
  live.training.unlogSet(0, 0);
  live.training.logSet(0, 0, { weightKg: 55, reps: 5 });
  assert.deepEqual(live.ranks.view().exercises[0].history[0].items.map((i) => i.weightKg), [55, 60, 70], 'a corrected set stays in its place');
});

// ---------- cache ----------
test('the cached ranks never show old values after a set or a bodyweight was changed or deleted', () => {
  const s = device();
  onboard(s, { '2026-01-01': 80, '2026-06-01': 100 });
  const first = s.past('2026-02-01', { Squat: [[80, 1], [100, 1]], Dips: [[20, 5]] });
  s.past('2026-07-01', { Squat: [[130, 1]] });
  s.training.reconcile();
  const fresh = () => createRanks({ db: s.db('ranks'), bus: createBus(), profile: readonlyProfile(s.profile) }).view();
  const squat = () => only(s.ranks.view(), 'Squat');
  const check = (what) => assert.deepEqual(s.ranks.view(), fresh(), what);
  s.ranks.refresh();
  check('start');
  assert.equal(s.ranks.view(), s.ranks.view(), 'unchanged data is not calculated again');
  assert.deepEqual(squat().rankUps.map((u) => u.tier), ['gold'], '100 / 80 = 1.25, 130 / 100 = 1.3');

  s.profile.logBodyweight(110, { date: '2026-01-01' }); // corrected: 100 / 110 = 0.91
  check('old bodyweight changed');
  assert.deepEqual(squat().rankUps.map((u) => [u.date, u.tier]), [['2026-07-01', 'gold'], ['2026-02-01', 'bronze']]);
  s.profile.logBodyweight(130, { date: '2026-06-01' }); // 130 / 130 = 1.0
  assert.equal(squat().tier, 'silver');
  s.profile.removeBodyweight('2026-06-01'); // 130 / 110 = 1.18
  check('bodyweight removed');
  assert.equal(squat().history[0].score, squat().score);

  const e = first.exercises.find((x) => x.name === 'Squat');
  s.training.deleteSet(first.id, e.exerciseId, 1);
  check('old set deleted');
  assert.deepEqual(squat().history[1].items.map((i) => i.weightKg), [80]);
  s.training.deleteWorkout(first.id);
  check('old workout deleted');
  assert.equal(squat().history.length, 1);
  assert.equal(only(s.ranks.view(), 'Dips'), undefined);

  const plan = s.training.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Squat', sets: 1, reps: 1, restSec: 0 }] }] });
  s.training.startWorkout(plan.id, plan.days[0].id);
  s.training.logSet(0, 0, { weightKg: 300, reps: 1 });
  check('set logged');
  assert.equal(squat().tier, 'master', '300 / 110 = 2.73, just below Grandmaster');
  s.training.unlogSet(0, 0);
  s.training.logSet(0, 0, { weightKg: 150, reps: 1 });
  check('set corrected');
  assert.equal(squat().heaviest.weightKg, 150);
  s.profile.save({ sex: 'female' });
  check('profile changed');
});

test('a backup import or another tab changes the data without an event: the cache notices', () => {
  const s = device();
  onboard(s);
  s.past('2026-02-01', { Squat: [[60, 1]] });
  s.training.reconcile();
  s.ranks.refresh();
  assert.equal(only(s.ranks.view(), 'Squat').tier, 'bronze');
  const backup = JSON.parse(JSON.stringify(s.store.exportAll()));
  for (const set of Object.values(backup.data['fq:d:ranks:ledger'].value.sets)) set.weightKg = 120;
  s.store.importAll(backup);
  assert.equal(only(s.ranks.view(), 'Squat').tier, 'platinum');
  backup.data['fq:c:profile:bodyweight']['bw-2026-01-01'].weightKg = 120;
  s.store.importAll(backup);
  assert.equal(only(s.ranks.view(), 'Squat').tier, 'silver');
});

test('the app is closed in the middle of the history catch-up: the next start brings the missing sets', () => {
  const s = device();
  onboard(s);
  for (const d of ['01', '02', '03']) s.past(`2026-02-${d}`, { Squat: [[100, 1]] });
  const emit = s.bus.emit;
  let left = 2;
  s.bus.emit = (...args) => { if (!left) throw new Error('closed'); left -= 1; return emit(...args); };
  assert.throws(() => s.training.reconcile(), /closed/);
  s.bus.emit = emit;
  assert.equal(s.training.reconcile(), 3);
  assert.equal(only(s.ranks.view(), 'Squat').setCount, 3, 'each set once');
  assert.equal(s.training.reconcile(), 0);
});

// ---------- rank-up screen ----------
test('the rank-up screen appears only for a set just logged: not on the detail page, not after an import, not for another exercise', async () => {
  const s = device();
  s.ranks.stop(); // the module has its own service on this bus
  ranksModule.init(s.ctx);
  const screens = () => s.ctx.slots.fx.querySelectorAll('.ranks-rankup');
  onboard(s);
  s.past('2026-02-01', { Squat: [[100, 1]], Bankdrücken: [[100, 1]] });
  s.training.reconcile(); // = first start after an import
  s.bus.emit('app.ready', { version: 'test' });
  await Promise.resolve();
  const root = document.createElement('section');
  for (const params of [[], ['ex-squat'], ['ex-bench-press'], []]) ranksModule.mount(root, { ...s.ctx, params });
  s.profile.logBodyweight(60, { date: '2026-01-01' });
  assert.equal(screens().length, 0);

  // a backfill still in flight and a live set in the same moment: only the live one is celebrated
  s.past('2026-03-01', { Deadlift: [[200, 1]] });
  s.training.reconcile();
  const plan = s.training.savePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Squat', sets: 2, reps: 1, restSec: 0 }] }] });
  s.training.startWorkout(plan.id, plan.days[0].id);
  s.training.logSet(0, 0, { weightKg: 50, reps: 1 });
  assert.equal(screens().length, 0, 'a lighter set is no rank-up');
  s.training.logSet(0, 1, { weightKg: 160, reps: 1 });
  assert.equal(screens().length, 1);
  assert.match(screens()[0].textContent, /Squat/);
  ranksModule.unmount();
});

// ---------- screens ----------
function pages(s) {
  s.ranks.stop();
  ranksModule.init(s.ctx);
  const root = document.createElement('section');
  return (...params) => { ranksModule.mount(root, { ...s.ctx, params }); return root; };
}
const sets = (root) => root.querySelectorAll('.ranks-sets').map((d) => d.childNodes.map((c) => c.textContent));
const listRow = (root, title) => root.querySelectorAll('.fq-list-item').find((li) => li.querySelector('.fq-list-item__title').textContent === title)?.textContent;
const axisTexts = (root) => root.querySelectorAll('.ranks-chart__axis').map((t) => t.textContent);

test('detail page of pull-ups: added weight, 1RM with bodyweight, rank and score as in the Ranks tab', async () => {
  const s = device();
  onboard(s);
  s.past('2026-11-01', { Klimmzüge: [[0, 8], [0, 6]] });
  s.past('2026-12-01', { 'Pull ups': [[10, 8], [0, 9]] });
  s.training.reconcile();
  const open = pages(s);
  const head = (root) => root.querySelector('.ranks-ex__head').textContent;
  const inTab = head(open());
  assert.equal(open().querySelector('.ranks-ex__head').getAttribute('href'), HREF('ex-pull-up'));
  const root = open('ex-pull-up');
  assert.equal(head(root), inTab, 'same name, rank and score');
  assert.deepEqual(sets(root), [['+10 kg × 8', 'bodyweight × 9'], ['bodyweight × 8', 'bodyweight × 6']]);
  assert.match(listRow(root, 'Heaviest set'), /1 Dec 2026\+10 kg × 8/);
  assert.match(listRow(root, 'Best est. 1RM incl. bodyweight'), /1 Dec 2026114 kg/);
  assert.match(root.querySelector('.ranks-chart__last').textContent, /^\d{3}$/);
  await byText(root, 'button', 'Est. 1RM').click();
  assert.equal(root.querySelector('.ranks-chart__last').textContent, '114 kg');
  s.bus.emit('app.settings.changed', { units: 'kg', reducedMotion: false });
  assert.equal(root.querySelector('.ranks-chart__last').textContent, '114 kg', 'a redraw keeps the chosen chart');
  assert.match(root.textContent, /Rank-ups/);
  await byText(root, 'button', 'Back').click();
  assert.equal(s.ctx.wentBack, 'progress');
  ranksModule.unmount();
});

test('detail page in lb: typed weights come back unchanged; dumbbells are marked as one dumbbell', async () => {
  const s = device({ units: 'lb' });
  onboard(s);
  s.past('2026-12-01', { 'KH Bankdrücken': [[61.235, 5]] }); // 135 lb
  s.training.reconcile();
  const root = pages(s)('ex-dumbbell-bench-press');
  assert.deepEqual(sets(root), [['135 lb × 5']]);
  assert.match(listRow(root, 'Best est. 1RM per dumbbell'), /157\.5 lb/);
  assert.match(root.textContent, /Weight of one dumbbell/);
  await byText(root, 'button', 'Est. 1RM').click();
  assert.equal(root.querySelector('.ranks-chart__last').textContent, '157.5 lb');
  assert.doesNotMatch(root.textContent, /\bkg\b/);
  ranksModule.unmount();
});

test('own exercise: only the 1RM chart, no rank-ups; its name is shown as text', () => {
  const s = device();
  onboard(s);
  s.past('2026-12-01', { '<img src=x> Gerät/2 %': [[40, 10]] });
  s.training.reconcile();
  const open = pages(s);
  const href = open().querySelector('.ranks-ex__head').getAttribute('href');
  const root = open(decodeURIComponent(href.slice('#/progress/'.length)));
  assert.equal(root.querySelector('h1').textContent, '<img src=x> Gerät/2 %');
  assert.equal(root.querySelectorAll('img').length, 0);
  assert.equal(byText(root, 'button', 'Strength score'), undefined);
  assert.equal(root.querySelector('.ranks-chart__last').textContent, '53.3 kg');
  assert.doesNotMatch(root.textContent, /Rank-ups|undefined|null|NaN/);
  ranksModule.unmount();
});

test('detail page without data: no chart but a hint; unknown exercise; no profile', () => {
  const s = device();
  s.past('2026-12-01', { Squat: [[0, 10]], Klimmzüge: [[0, 5]], Bankdrücken: [[60, 5]] });
  s.training.reconcile();
  const open = pages(s);
  assert.match(open('ex-squat').textContent, /No sets with weight yet/);
  assert.match(open('ex-pull-up').textContent, /Add your bodyweight in the profile/);
  assert.match(open('ex-bench-press').textContent, /Add sex and bodyweight/);
  assert.equal(open('ex-bench-press').querySelector('.ranks-chart__last').textContent, '70 kg');
  const unknown = open('ex-nope');
  assert.match(unknown.textContent, /No sets logged/);
  assert.ok(byText(unknown, 'button', 'Back'));
  onboard(s);
  const zero = open('ex-squat').textContent;
  assert.match(zero, /No sets with weight yet/);
  assert.match(zero, /No rank reached yet/);
  assert.doesNotMatch(zero, /Top rank|undefined|null|NaN/);
  ranksModule.unmount();
});

test('an open detail page follows a deleted set and a corrected bodyweight at once', () => {
  const s = device();
  onboard(s);
  const w = s.past('2026-11-01', { Squat: [[80, 1], [160, 1]] });
  s.training.reconcile();
  const root = pages(s)('ex-squat');
  const last = () => root.querySelector('.ranks-chart__last').textContent;
  const before = last();
  s.profile.logBodyweight(100, { date: '2026-01-01' });
  assert.notEqual(last(), before);
  s.training.deleteSet(w.id, w.exercises[0].exerciseId, 1);
  assert.deepEqual(sets(root), [['80 kg × 1']]);
  assert.match(root.querySelector('.ranks-ups').textContent, /Bronze/);
  ranksModule.unmount();
});

test('rank history in the Ranks tab: newest first, five entries, the rest on demand, each opens its exercise', async () => {
  const s = device();
  onboard(s);
  [60, 80, 100, 120, 140, 180, 220].forEach((kg, i) => s.past(`2026-0${i + 1}-05`, { Squat: [[kg, 1]] }));
  s.past('2026-08-05', { Bankdrücken: [[80, 1]] });
  s.training.reconcile();
  const root = pages(s)();
  const rows = () => root.querySelector('.ranks-timeline').querySelectorAll('li').map((li) => li.textContent);
  assert.equal(rows().length, 5);
  assert.match(rows()[0], /Bankdrücken5 Aug 2026Unranked→Gold/);
  assert.match(rows()[1], /Squat5 Jul 2026Master→Grandmaster/);
  assert.equal(root.querySelector('.ranks-ups__row').getAttribute('href'), HREF('ex-bench-press'));
  await byText(root, 'button', 'Show all 8').click();
  assert.equal(rows().length, 8);
  await byText(root, 'button', 'Show less').click();
  assert.equal(rows().length, 5);
  ranksModule.unmount();
});

test('training history: the exercise name and "Details" open the detail page', () => {
  const s = device();
  onboard(s);
  const w = s.past('2026-12-01', { Bankdrücken: [[60, 5]], 'Mein Gerät': [[20, 5]] });
  s.training.reconcile();
  const key = encodeURIComponent(only(s.ranks.view(), 'Mein Gerät').exerciseId);
  const ctx = { ...s.ctx, db: s.db('training') };
  trainingModule.init(ctx);
  const root = document.createElement('section');
  trainingModule.mount(root, { ...ctx, params: ['history', w.id] });
  assert.deepEqual(root.querySelectorAll('a').map((a) => [a.textContent, a.getAttribute('href')]), [
    ['Bankdrücken', HREF('ex-bench-press')], ['Details', HREF('ex-bench-press')], ['Mein Gerät', HREF(key)], ['Details', HREF(key)]]);
  trainingModule.unmount();
});

// ---------- chart ----------
const chart = (points) => progressChart(ui, points, { title: 'Score', axis: String, text: (v) => `${v} kg` });

test('the chart explains itself: value axis, dates, last value; one point works', () => {
  installDom();
  const box = chart([{ date: '2026-01-05', value: 101 }, { date: '2026-06-01', value: 140 }, { date: '2026-12-20', value: 122 }]);
  assert.deepEqual(axisTexts(box), ['100', '120', '140', '5 Jan', '1 Jun', '20 Dec']);
  assert.equal(box.querySelector('.ranks-chart__last').textContent, '122 kg');
  assert.match(box.querySelector('.ranks-chart__readout').textContent, /Latest · 20 Dec 2026122 kg/);
  assert.equal(box.querySelectorAll('.ranks-chart__dot').length, 3);
  assert.deepEqual(axisTexts(chart([{ date: '2025-12-31', value: 1 }, { date: '2026-12-20', value: 2 }])).slice(-2), ['31 Dec 25', '20 Dec 26']);

  const one = chart([{ date: '2026-12-20', value: 70 }]);
  assert.equal(one.querySelectorAll('.ranks-chart__line').length, 0);
  assert.equal(one.querySelector('.ranks-chart__last').textContent, '70 kg');
  assert.ok(axisTexts(one).includes('20 Dec'));
  assert.doesNotMatch(one.querySelectorAll('circle').map((c) => `${c.getAttribute('cx')} ${c.getAttribute('cy')}`).join(), /NaN|Infinity|undefined/);
});

test('the chart is one Tab stop and the arrow keys reach every point', async () => {
  installDom();
  const box = chart(['05', '06', '07'].map((d, i) => ({ date: `2026-01-${d}`, value: 100 + i })));
  const svg = box.querySelector('svg');
  assert.deepEqual([svg.getAttribute('tabindex'), svg.getAttribute('role'), svg.getAttribute('aria-label')], ['0', 'slider', 'Score']);
  const press = async (key) => { await svg.fire('keydown', { key }); return svg.getAttribute('aria-valuetext'); };
  assert.equal(svg.getAttribute('aria-valuetext'), '7 Jan 2026: 102 kg');
  assert.equal(await press('ArrowLeft'), '6 Jan 2026: 101 kg');
  assert.equal(await press('ArrowLeft'), '5 Jan 2026: 100 kg');
  assert.equal(await press('ArrowLeft'), '5 Jan 2026: 100 kg', 'stops at the first');
  assert.match(box.querySelector('.ranks-chart__readout').textContent, /5 Jan 2026100 kg/);
  assert.equal(await press('End'), '7 Jan 2026: 102 kg');
  assert.equal(await press('Home'), '5 Jan 2026: 100 kg');
});

test('axis values are round and enclose the data; date labels keep their distance', () => {
  for (const [lo, hi] of [[1, 1000], [463, 463], [0, 0], [99.8, 100.1], [55, 212.5], [0.5, 3]]) {
    const t = niceTicks(lo, hi);
    assert.ok(t.length >= 2 && t.length <= 6, `${lo}-${hi}: ${t}`);
    assert.ok(t[0] <= lo && t.at(-1) >= hi && t[0] >= 0, `${lo}-${hi}: ${t}`);
  }
  assert.deepEqual(dateLabels([10], 50), [0]);
  assert.deepEqual(dateLabels([10, 30], 50), [1]);
  assert.deepEqual(dateLabels([10, 20, 300], 50), [0, 2]);
  assert.deepEqual(dateLabels([10, 150, 300], 50), [0, 1, 2]);
});

// ---------- the way back ----------
/** A browser tab with a history: location.hash, history.state/back, hashchange, scroll position. */
function tab(hash, entries = null) {
  installDom();
  const listeners = [];
  const stack = entries ?? [{ hash, state: null }];
  let at = stack.length - 1;
  window.scrollY = 0;
  window.addEventListener = (type, fn) => { if (type === 'hashchange') listeners.push(fn); };
  const changed = () => listeners.forEach((fn) => fn());
  globalThis.location = { get hash() { return stack[at].hash; }, set hash(h) { stack.splice(at + 1); stack.push({ hash: h, state: null }); at += 1; changed(); } };
  const moves = [];
  globalThis.history = {
    get state() { return stack[at].state; },
    replaceState(state, _, url) { stack[at] = { hash: url ?? stack[at].hash, state }; },
    back() { moves.push(() => { at -= 1; changed(); }); },
  };
  const shown = [];
  const router = createRouter({ routes: ['training', 'progress'], defaultRoute: 'training',
    onChange: (r) => { shown.push([r.route, ...r.params].join('/')); window.scrollY = r.scrollY; } });
  router.start();
  return { router, stack, shown, settle: () => { while (moves.length) moves.shift()(); }, now: () => [shown.at(-1), window.scrollY] };
}

test('Back returns to the screen and the scroll position it was opened from', () => {
  const t = tab('#/progress');
  window.scrollY = 900;
  location.hash = '#/progress/ex-squat'; // a tapped link
  assert.deepEqual(t.now(), ['progress/ex-squat', 0], 'a new screen starts at the top');
  window.scrollY = 300;
  t.router.back('progress');
  t.router.back('progress'); // double tap
  t.settle();
  assert.deepEqual(t.now(), ['progress', 900]);

  t.router.navigate('training/history/w-1');
  window.scrollY = 120;
  location.hash = '#/progress/ex-squat';
  history.back(); // the phone's own back gesture
  t.settle();
  assert.deepEqual(t.now(), ['training/history/w-1', 120]);
  location.hash = '#/progress/ex-dip';
  t.router.back('progress');
  t.settle();
  assert.deepEqual(t.now(), ['training/history/w-1', 120], 'works again after a round trip');
});

test('Back after a reload goes to the previous screen; from a direct link to the Ranks tab', () => {
  const first = tab('#/training/history/w-1');
  location.hash = '#/progress/ex-squat';
  const reloaded = tab(null, first.stack);
  reloaded.router.back('progress');
  reloaded.settle();
  assert.deepEqual(reloaded.now(), ['training/history/w-1', 0]);

  const direct = tab('#/progress/ex-squat');
  direct.router.back('progress');
  assert.deepEqual(direct.now(), ['progress', 0]);
  assert.equal(direct.stack.length, 1, 'the link is replaced, so the browser button does not lead into a loop');
});
