// Weight trend, forecast, goal weight and weights in lb. Owner: Onboarding Developer. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile } from '../js/core/profile.js';
import { GAP_DAYS, lineRuns } from '../js/core/chart.js';
import { addDays, todayKey } from '../js/core/ui.js';
import { parseForm, toDisplayWeight, toKg } from '../js/modules/profile/logic.js';
import { addMonths, aroundText, dayNumber, outlook, pacePerWeek, pointsIn, trendPoints } from '../js/modules/profile/trend.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} is not ${b}`);
/** Measurements `every` days apart, ending on `end`, changing by perWeek kg. */
const line = (end, { from = 80, perWeek = 0, every = 7, count = 5 } = {}) => Array.from({ length: count }, (_, i) => {
  const back = (count - 1 - i) * every;
  return { date: addDays(end, -back), weightKg: from + (perWeek / 7) * (i * every) };
});

// ---------- average ----------
test('the trend averages the last 7 calendar days, not the last 7 measurements', () => {
  const log = [['2026-03-01', 80], ['2026-03-04', 83], ['2026-03-07', 77], ['2026-03-08', 81], ['2026-03-30', 70]].map(([date, weightKg]) => ({ date, weightKg }));
  const t = trendPoints(log).map((p) => p.trend);
  near(t[0], 80);
  near(t[1], 81.5);
  near(t[2], 80); // 1 March is 6 days back: still counts
  near(t[3], (83 + 77 + 81) / 3); // 1 March is 7 days back: no longer
  near(t[4], 70); // a long gap: nothing old is mixed in
});

test('month, year and clock changes do not shift the days', () => {
  for (const [a, b] of [['2026-02-26', '2026-03-04'], ['2026-12-29', '2027-01-04'], ['2028-02-26', '2028-03-03'], ['2026-03-26', '2026-04-01'], ['2026-10-22', '2026-10-28'], ['2026-09-03', '2026-09-09']]) {
    assert.equal(dayNumber(b) - dayNumber(a), 6);
    near(trendPoints([{ date: a, weightKg: 80 }, { date: b, weightKg: 82 }])[1].trend, 81);
    near(trendPoints([{ date: a, weightKg: 80 }, { date: addDays(b, 1), weightKg: 82 }])[1].trend, 82);
  }
  assert.equal(addMonths('2026-03-31', -1), '2026-02-28');
  assert.equal(addMonths('2028-03-31', -1), '2028-02-29');
  assert.equal(addMonths('2026-01-15', -3), '2025-10-15');
  assert.equal(addMonths('2026-11-30', 3), '2027-02-28');
});

test('periods are counted back from the latest measurement; the average keeps what lies before', () => {
  const all = trendPoints(line('2026-06-30', { count: 200, every: 1, perWeek: 1 }));
  assert.equal(pointsIn(all, '1')[0].date, '2026-05-30');
  assert.equal(pointsIn(all, '3')[0].date, '2026-03-30');
  assert.equal(pointsIn(all, 'all').length, 200);
  assert.ok(pointsIn(all, '1')[0].trend < pointsIn(all, '1')[0].value, 'averaged with the days before the period');
  assert.deepEqual(pointsIn([], '1'), []);
});

// ---------- dashed gaps ----------
test('the line is dashed only where more than 14 days lie between two measurements', () => {
  assert.equal(GAP_DAYS, 14);
  assert.deepEqual(lineRuns([0, 7, 21, 36, 50, 51]), [{ from: 0, to: 2, gap: false }, { from: 2, to: 3, gap: true }, { from: 3, to: 5, gap: false }]);
  assert.deepEqual(lineRuns([0, 15, 30]), [{ from: 0, to: 1, gap: true }, { from: 1, to: 2, gap: true }]);
  assert.deepEqual(lineRuns([5]), []);
});

// ---------- pace ----------
test('pace: 5 measurements over 14 days or 4 over 21, within the last 4 weeks', () => {
  near(pacePerWeek(line('2027-01-10', { perWeek: -0.4, every: 7, count: 4 })), -0.4); // weekly over New Year
  near(pacePerWeek(line('2026-04-05', { perWeek: 0.3, every: 4, count: 5 })), 0.3); // 16 days, clock change
  assert.equal(pacePerWeek(line('2026-06-30', { every: 3, count: 5 })), null, '5 over 12 days');
  assert.equal(pacePerWeek(line('2026-06-30', { every: 6, count: 4 })), null, '4 over 18 days');
  assert.equal(pacePerWeek(line('2026-06-30', { every: 14, count: 10 })), null, 'only 2 in 4 weeks');
  assert.equal(pacePerWeek([]), null);
  for (let i = 0; i < 7; i += 1) near(pacePerWeek(line(addDays('2026-06-24', i), { perWeek: -0.5, every: 7, count: 12 })), -0.5);
});

test('older measurements do not change the pace', () => {
  const recent = line('2026-06-30', { from: 70, perWeek: -0.5, every: 7, count: 4 });
  near(pacePerWeek([{ date: '2026-05-01', weightKg: 120 }, ...recent]), -0.5);
});

// ---------- outlook ----------
const base = { today: '2026-12-21', goal: 'cut', heightCm: 180, age: 30, goalWeightKg: 78 };
const at = (over, log) => outlook({ ...base, log: line('2026-12-21', { from: 82.4, perWeek: -0.4, count: 5 }), ...(log ? { log } : {}), ...over });

test('forecast: a span of the month, only the month beyond 3 months, no date beyond a year', () => {
  assert.equal(at({ goalWeightKg: 78 }).state, 'forecast'); // trend 80.8, 2.8 kg at 0.4 per week = 49 days
  assert.equal(at({ goalWeightKg: 78 }).around, 'early February');
  assert.equal(at({ goalWeightKg: 74 }).around, 'April 2027'); // 17 weeks
  assert.equal(at({ goalWeightKg: 59.9, heightCm: 170 }).state, 'far'); // 52.25 weeks
  assert.equal(at({ goalWeightKg: 60.2 }).state, 'forecast');
  assert.equal(aroundText('2027-03-10', '2026-12-21'), 'early March');
  assert.equal(aroundText('2027-03-11', '2026-12-21'), 'mid March');
  assert.equal(aroundText('2027-03-21', '2026-12-21'), 'late March');
  assert.equal(aroundText('2027-03-22', '2026-12-21'), 'March 2027');
  assert.equal(aroundText('2026-08-02', '2026-02-10'), 'August');
});

test('the forecast needs a measurement of the last 14 days; its date is never in the past', () => {
  const log = line('2026-12-07', { from: 80, perWeek: -0.4, count: 5 }); // trend 78.4
  assert.equal(at({ goalWeightKg: 77.8, today: '2026-12-21' }, log).state, 'forecast'); // 14 days old
  assert.equal(at({ goalWeightKg: 77.8, today: '2026-12-21' }, log).around, 'late December', 'reckoned for 18 December, which is over');
  const stale = at({ goalWeightKg: 77.8, today: '2026-12-22' }, log);
  assert.equal(stale.state, 'stale');
  assert.equal(stale.pace, null);
  assert.equal(at({ goalWeightKg: null, today: '2027-02-01' }, log).state, 'stale');
});

test('no date: too few data, flat, other direction', () => {
  assert.equal(at({}, line('2026-12-21', { from: 82, perWeek: -1, count: 3 })).state, 'fewData');
  assert.equal(at({ goalWeightKg: null }, line('2026-12-21', { count: 2 })).state, 'fewData');
  assert.equal(at({}, line('2026-12-21', { from: 82, perWeek: -0.09 })).state, 'flat');
  assert.equal(at({}, line('2026-12-21', { from: 82, perWeek: -0.1 })).state, 'forecast');
  assert.equal(at({ goalWeightKg: 80 }, line('2026-12-21', { from: 82, perWeek: 0.4 })).state, 'away');
  assert.equal(at({ goal: 'bulk', goalWeightKg: 90 }, line('2026-12-21', { from: 82, perWeek: -0.4 })).state, 'away');
  assert.equal(at({ goal: 'bulk', goalWeightKg: 84 }, line('2026-12-21', { from: 80, perWeek: 0.4 })).state, 'forecast');
  assert.equal(outlook({ ...base, log: [] }).state, 'empty');
  assert.equal(at({ goalWeightKg: null }).state, 'noGoal');
});

test('goal reached within 0.5 kg, or passed in the wanted direction', () => {
  const flat = (kg) => line('2026-12-21', { from: kg, count: 1 });
  assert.equal(at({}, flat(78.5)).state, 'reached');
  assert.equal(at({}, flat(77.5)).state, 'reached');
  assert.equal(at({}, flat(78.6)).state, 'fewData');
  assert.equal(at({}, flat(77)).state, 'passed');
  assert.equal(at({ goal: 'bulk' }, flat(79)).state, 'passed');
  assert.equal(at({ goal: 'maintain' }, flat(77)).state, 'fewData');
});

test('no forecast for a goal in the underweight range or under 18', () => {
  assert.equal(at({ goalWeightKg: 59.93, heightCm: 180 }).state, 'underweightGoal');
  assert.equal(at({ goalWeightKg: 59.94, heightCm: 180 }).state, 'forecast', '18.5 itself is not underweight');
  assert.equal(at({ age: 17 }).state, 'underAge');
  assert.equal(at({ age: 18 }).state, 'forecast');
});

// ---------- lb ----------
test('every weight in lb with one decimal shows the same after storing; kg are stored as before', () => {
  for (let v = 600; v <= 7700; v += 1) assert.equal(toDisplayWeight(toKg(v / 10, 'lb'), 'lb'), v / 10);
  for (let v = 250; v <= 3500; v += 1) assert.equal(toKg(v / 10, 'kg'), v / 10);
  assert.equal(toKg(80.44, 'kg'), 80.4, 'kg are still rounded to 0.1');
  assert.equal(toKg(171, 'lb'), 77.56);
});

test('171 lb survive reload, export and import; old entries stay byte for byte', () => {
  const backend = memoryBackend();
  const old = { 'bw-2026-01-01': { id: 'bw-2026-01-01', date: '2026-01-01', weightKg: 77.6, createdAt: 1, updatedAt: 1, rev: 1, deletedAt: null } };
  backend.set('fq:c:profile:bodyweight', JSON.stringify(old));
  const open = (b) => { const store = createStore({ backend: b }); return { store, profile: createProfile({ store, bus: createBus({}) }) }; };
  open(backend).profile.logBodyweight(toKg(171, 'lb'), { date: '2026-01-02' });
  const again = open(backend);
  assert.equal(toDisplayWeight(again.profile.latestBodyweight().weightKg, 'lb'), 171);
  assert.deepEqual(JSON.parse(backend.get('fq:c:profile:bodyweight'))['bw-2026-01-01'], old['bw-2026-01-01']);
  const other = open(memoryBackend());
  other.store.importAll(JSON.parse(JSON.stringify(again.store.exportAll())));
  assert.equal(toDisplayWeight(other.profile.latestBodyweight().weightKg, 'lb'), 171);
  assert.equal(other.profile.bodyweightOn('2026-01-01').weightKg, 77.6);
});

// ---------- goal weight in the profile ----------
const filled = { name: '', sex: 'male', age: '30', birthDate: '', heightCm: '180', weight: '80', activity: 'light', goal: 'cut', pace: 0.5 };

test('goal weight: optional, checked in the unit of the user, empty removes it', () => {
  assert.equal(parseForm({ ...filled, goalWeight: '171' }, { units: 'lb' }).patch.goalWeightKg, 77.56);
  assert.equal(parseForm({ ...filled, goalWeight: '77,5' }, { units: 'kg' }).patch.goalWeightKg, 77.5);
  assert.equal(parseForm({ ...filled, goalWeight: ' ' }, { units: 'kg' }).patch.goalWeightKg, null);
  assert.match(parseForm({ ...filled, goalWeight: 'abc' }, { units: 'lb' }).errors.join(), /goal weight: 55\.1–771\.6 lb, or leave it empty/);
  assert.equal(parseForm({ ...filled, goalWeight: '9' }, { units: 'kg' }).errors.length, 1);
});

test('a goal weight never changes the daily goals, and an old profile without one stays complete', () => {
  const store = createStore({ backend: memoryBackend() });
  const bus = createBus({});
  const profile = createProfile({ store, bus });
  const db = { transaction: store.transaction, collection: (n) => store.collection('nutrition', n), doc: (n) => store.doc('nutrition', n) };
  const tracker = createTracker({ db, bus, profile });
  profile.logBodyweight(80);
  profile.save({ sex: 'male', age: 30, heightCm: 180, activity: 'light', goal: 'cut', weeklyPaceKg: 0.5, completedAt: 1 });
  assert.equal(profile.isComplete(), true);
  tracker.saveGoals({ calories: 2345, protein: 150, carbs: 200, fat: 60 }); // edited by hand
  let updates = 0;
  bus.on('nutrition.goals.updated', () => { updates += 1; });
  profile.save({ goalWeightKg: 75 });
  profile.save({ goalWeightKg: 60 });
  profile.save({ goalWeightKg: null });
  assert.equal(updates, 0);
  assert.equal(tracker.goals().calories, 2345);
  assert.ok(!('goalWeightKg' in profile.get()));
  assert.throws(() => profile.save({ goalWeightKg: 10 }), /goal weight/);
});

// ---------- the real app ----------
const document = installDom();
const today = todayKey();
const seedLog = (entries) => Object.fromEntries(entries.map((e) => [`bw-${e.date}`, { id: `bw-${e.date}`, ...e, createdAt: 1, updatedAt: 1, rev: 1, deletedAt: null }]));
for (const [key, value] of [
  ['fq:d:profile:profile', { value: { sex: 'male', age: 30, heightCm: 180, activity: 'light', goal: 'cut', weeklyPaceKg: 0.5, completedAt: 1 } }],
  ['fq:c:profile:bodyweight', seedLog([{ date: addDays(today, -80), weightKg: 86 }, ...line(today, { from: 82, perWeek: -0.4 })])],
]) globalThis.localStorage.setItem(key, JSON.stringify(value));
let onHashChange = null;
globalThis.window.addEventListener = (kind, fn) => { if (kind === 'hashchange') onHashChange = fn; };
await import('../js/app.js');
const { store, profile } = globalThis.window.__fitquest;
const screen = () => document.getElementById('screen');
const sheets = () => document.getElementById('sheets');
const go = (hash) => { globalThis.location.hash = hash; onHashChange(); };
const tick = () => new Promise((r) => setImmediate(r));
const outlookOf = () => screen().querySelector('.profile-outlook').textContent;

test('profile screen: chart, periods, pace, and a forecast once a goal weight is saved', async () => {
  go('#/profile');
  assert.match(outlookOf(), /^−0[.,]4 kg per week · last 4 weeks/);
  assert.match(outlookOf(), /Add a goal weight/);
  assert.equal(screen().querySelectorAll('.fq-chart__point').length, 6);
  assert.equal(screen().querySelectorAll('.fq-chart__line--gap').length, 1);
  assert.match(screen().querySelector('.profile-legend').textContent, /Over 14 days/);
  await byText(screen(), 'button', '1 month').click();
  assert.equal(screen().querySelectorAll('.fq-chart__point').length, 5);
  assert.equal(screen().querySelectorAll('.fq-chart__line--gap').length, 0);

  await type(fieldInput(screen(), 'Goal weight (kg, optional)'), '78');
  await byText(screen(), 'button', 'Save changes').click();
  assert.equal(profile.get().goalWeightKg, 78);
  assert.match(outlookOf(), /At this pace: 78 kg around (early|mid|late) \w+/);
  assert.equal(screen().querySelectorAll('.fq-chart__point').length, 5, 'the period stays');
});

test('in lb the same goal shows as lb and saving the form again does not change it', async () => {
  store.doc('core', 'settings').set({ units: 'lb' });
  go('#/profile');
  assert.equal(fieldInput(screen(), 'Goal weight (lb, optional)').value, '172');
  assert.match(outlookOf(), /^−0[.,]9 lb per week.*At this pace: 172 lb/);
  await byText(screen(), 'button', 'Save changes').click();
  assert.equal(profile.get().goalWeightKg, 78);
  store.doc('core', 'settings').set({ units: 'kg' });
});

test('with an old last weigh-in the chart stays and the forecast is replaced by a hint', () => {
  const log = store.collection('profile', 'bodyweight');
  for (const e of log.all()) if (e.date > addDays(today, -15)) log.remove(e.id);
  go('#/profile');
  assert.match(outlookOf(), /^Log your weight to update the forecast\.$/);
  assert.ok(screen().querySelectorAll('.fq-chart__point').length > 0);
});

test('backup: the goal weight is in it; the question before an import names the profile; an old backup empties the goal weight', async () => {
  const dump = JSON.parse(JSON.stringify(store.exportAll()));
  assert.equal(dump.data['fq:d:profile:profile'].value.goalWeightKg, 78);
  delete dump.data['fq:d:profile:profile'].value.goalWeightKg; // as an older version wrote it

  await document.getElementById('settings-btn').click();
  let picker = null;
  const create = document.createElement;
  document.createElement = (tag) => { const el = create(tag); if (tag === 'input') { picker = el; el.click = () => {}; } return el; };
  try { await byText(sheets(), 'button', 'Import backup').click(); } finally { document.createElement = create; }
  picker.files = [{ text: async () => JSON.stringify(dump) }];
  picker.fire('change');
  await tick();
  assert.match(sheets().textContent, /Your profile on this device is replaced by the one in the backup/);
  assert.equal(profile.get().goalWeightKg, 78, 'nothing happens before the answer');
  await byText(sheets(), 'button', 'Import').click();
  await tick();
  assert.equal(profile.get().goalWeightKg, undefined);
  assert.equal(profile.isComplete(), true);
});
