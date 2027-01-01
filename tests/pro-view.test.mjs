// Pro Benchmark page: the real calculation on a small made-up data set (not reference data), states and the form.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byText, fieldInput, installDom, type } from './fake-dom.mjs';

installDom();
const ui = await import('../js/core/ui.js');
const calc = await import('../js/modules/ranks/pro-benchmark.js');
const { EXAMPLE, PRO_HREF, renderProBenchmark, readForm } = await import('../js/modules/ranks/pro-view.js');
const { proEntry } = await import('../js/modules/ranks/views.js');

const hist = (base) => [[base, 25], [base + 10, 50], [base + 20, 25]];
const source = (id) => ({ id, title: `Test source ${id}`, url: `https://example.invalid/${id}`, licence: 'CC0', licenceUrl: 'https://example.invalid/l',
  attribution: 'Test data', version: '1', from: '2022-01-01', to: '2026-01-01', filter: 'none' });
const group = (label, base) => ({ id: label, label, maxKg: null, n: 100, squat: hist(base), bench: hist(base - 40), deadlift: hist(base + 30) });
const DATA = { generated: '2026-01-01', sources: { opl: source('opl'), oplAll: source('oplAll') },
  powerlifting: { male: [group('men', 180)], female: [group('women', 100)] },
  powerliftingAll: { male: [group('all men', 110)], female: [group('all women', 50)] } };
const apiFor = (data) => ({ ...calc, computeBenchmark: (u, o) => calc.computeBenchmark(u, { ...o, data }),
  shareHistory: (o) => calc.shareHistory({ ...o, data }) });

const lift = (standardId, weightKg, reps) => ({ standardId, bestE1rm: { weightKg, reps, date: '2026-05-01', e1rm: weightKg * (1 + reps / 30) } });

function page({ sex = 'male', kg = 80, exercises = [], units = 'kg', state = {}, data = DATA } = {}) {
  installDom();
  const root = document.createElement('div');
  const went = [];
  const ctx = { ui, settings: { get: () => ({ units }) }, navigate: (p) => went.push(p), back: (p) => went.push(p),
    profile: { get: () => (sex ? { sex } : null), bodyweightLog: () => (kg ? [{ date: '2026-01-01', weightKg: kg }] : []) } };
  renderProBenchmark(root, ctx, { view: { exercises }, state, api: apiFor(data) });
  return { root, state, went, text: () => root.textContent, button: (t) => byText(root, 'button', t) };
}

test('logged lifts: sentence, gap, next mark, sample size, source; a missing lift says so', () => {
  const p = page({ exercises: [lift('squat', 100, 5), lift('bench', 100, 5)], state: { pool: 'powerlifting' } });
  assert.match(p.text(), /Your squat is 61\.4\s% of the median elite lifter/);
  assert.match(p.text(), /below the median/);
  assert.match(p.text(), /n = |100 lifters/);
  assert.match(p.text(), /No deadlift logged yet/);
  assert.match(p.text(), /Sources and method/);
  assert.equal(p.root.querySelectorAll('.ranks-pro-strip').length, 2); // squat, bench
});

test('no profile and no lifts: each says what to do, the example still works and is labelled', async () => {
  const none = page({ sex: null, kg: null });
  assert.match(none.text(), /Profile needed/);
  await none.button('Open profile').click();
  assert.deepEqual(none.went, ['profile']);

  const empty = page();
  assert.match(empty.text(), /No squat, bench or deadlift yet/);
  await empty.button('See an example').click();
  assert.match(empty.text(), /Example numbers, not yours/);
  assert.match(empty.text(), /The example squat is/);
  assert.doesNotMatch(empty.text(), /Your squat is/);
  await empty.button('Back to my lifts').click();
  assert.match(empty.text(), /No squat, bench or deadlift yet/);
});

test('a set of more than 10 reps is called a rough estimate; above the 90th percentile is said', () => {
  const p = page({ exercises: [lift('squat', 200, 12)] });
  assert.match(p.text(), /Rough estimate: the set had 12 reps/);
  assert.match(p.text(), /At or above the 90th percentile/);
  assert.match(p.text(), /above the median/);
});

test('form: errors name the field, lb is converted, nothing but the state changes', async () => {
  const good = { sex: 'male', bodyweight: '80', lifts: { squat: { weight: '100', reps: '5' } } };
  assert.equal(readForm(ui, good).input.lifts.bench, null);
  assert.equal(readForm(ui, { ...good, bodyweight: '10' }).field, 'bodyweight');
  assert.equal(readForm(ui, { ...good, lifts: {} }).field, 'squat-weight');
  assert.equal(readForm(ui, { ...good, lifts: { squat: { weight: '100', reps: '' } } }).field, 'squat-reps');
  assert.equal(readForm(ui, { ...good, lifts: { squat: { weight: '501', reps: '5' } } }).field, 'squat-weight');
  assert.ok(Math.abs(readForm(ui, { ...good, bodyweight: '176.4' }, 'lb').input.bodyweightKg - 80) < 0.1);

  const p = page();
  const form = p.root.querySelector('form');
  await form.fire('submit');
  assert.match(p.text(), /Enter at least one lift/);
  const squat = p.root.querySelector('.ranks-pro-lift');
  await type(fieldInput(squat, 'Weight (kg)'), '150');
  await type(fieldInput(squat, 'Reps'), '1');
  await form.fire('submit');
  assert.match(p.text(), /Entered numbers, not your training log/);
  assert.match(p.text(), /The entered squat is/);
  assert.match(p.text(), /lifted once/);
});

test('empty reference data is a state, not a crash', () => {
  installDom();
  const root = document.createElement('div');
  const ctx = { ui, settings: { get: () => ({ units: 'kg' }) }, back() {}, navigate() {},
    profile: { get: () => ({ sex: 'male' }), bodyweightLog: () => [{ date: '2026-01-01', weightKg: 80 }] } };
  const empty = { generated: null, sources: {}, powerlifting: { male: [], female: [] } };
  renderProBenchmark(root, ctx, { view: { exercises: [lift('squat', 100, 5)] }, state: {}, api: apiFor(empty) });
  assert.match(root.textContent, /No reference data is available/);
});

// ---------- verdict ("At a glance") ----------
const verdict = (p) => p.root.querySelector('.ranks-pro-glance__verdict').textContent;
// medians of the fixture: squat 190, bench 150, deadlift 220; a single is its own 1RM

test('verdict: equal shares are balanced, no lift is called weakest or strongest', () => {
  const p = page({ exercises: [lift('squat', 114, 0), lift('bench', 90, 0), lift('deadlift', 132, 0)] });
  assert.match(verdict(p), /within 5 percentage points/);
  assert.doesNotMatch(verdict(p), /weakest of these lifts is|strongest the/);
});

test('verdict: a clear difference is named, with the kg that would close it', () => {
  const p = page({ exercises: [lift('squat', 95, 0), lift('deadlift', 132, 0)] });
  assert.match(verdict(p), /weakest of these lifts is the squat, the strongest the deadlift/);
  assert.match(verdict(p), /squat would need about \+19 kg/); // 60 % of 190 = 114, 114 − 95
});

test('verdict: a set of more than 10 reps is left out and said so', () => {
  const p = page({ exercises: [lift('squat', 100, 12), lift('bench', 90, 0), lift('deadlift', 180, 0)] });
  assert.match(verdict(p), /weakest of these lifts is the bench press, the strongest the deadlift/);
  assert.match(verdict(p), /Left out: squat \(more than 10 reps/);
  const only = page({ exercises: [lift('squat', 100, 12), lift('bench', 90, 0)] });
  assert.match(verdict(only), /No weakest or strongest lift/);
});

// ---------- units, wording ----------
test('switching kg and lb converts the typed numbers', () => {
  const state = {};
  const typed = (p) => p.root.querySelectorAll('input').map((i) => i.value);
  page({ kg: 95, state });
  state.form.lifts.squat = { weight: '100', reps: '5' };
  assert.deepEqual(typed(page({ kg: 95, units: 'lb', state })).slice(0, 3), ['209.4', '220.5', '5']);
  assert.deepEqual(typed(page({ kg: 95, state })).slice(0, 3), ['95', '100', '5']);
});

test('entered numbers say "not entered"; the limits name age and training years', async () => {
  const p = page();
  const squat = p.root.querySelector('.ranks-pro-lift');
  await type(fieldInput(squat, 'Weight (kg)'), '150');
  await type(fieldInput(squat, 'Reps'), '1');
  await p.root.querySelector('form').fire('submit');
  assert.match(p.text(), /No bench press entered/);
  assert.doesNotMatch(p.text(), /No bench press logged/);
  assert.match(p.text(), /age or training years/);
});

// ---------- two groups ----------
// all men: squat 110/120/130, bench 70/80/90, deadlift 140/150/160 (25/50/25); elite 70 kg higher
const card = (p, name) => p.root.querySelector(`.ranks-pro-${name}`);
const bars = (p) => card(p, 'standing').querySelectorAll('li').map((li) => li.textContent.replace(/\s+/g, ' '));

test('where you stand: both groups per lift, on top of the page', () => {
  const p = page({ exercises: [lift('squat', 120, 0), lift('bench', 150, 0)] });
  assert.deepEqual(bars(p), ['All competitors50 %', 'Elite< 1 %', 'All competitors> 99 %', 'Elite50 %']);
  assert.match(card(p, 'standing').textContent, /Share of each group you are stronger than, same sex and bodyweight group\./);
  assert.doesNotMatch(card(p, 'standing').textContent, /Deadlift/);
  assert.ok(p.text().indexOf('Where you stand') < p.text().indexOf('At a glance'));
  assert.match(p.text(), /No deadlift logged yet/);
});

test('example numbers show both groups and are called the example', async () => {
  const p = page();
  assert.equal(card(p, 'standing'), null);
  await p.button('See an example').click();
  assert.equal(bars(p).length, 6);
  assert.match(p.text(), /Where the example stands/);
  assert.match(p.text(), /the example is stronger than/);
  assert.doesNotMatch(card(p, 'standing').textContent, /\byou\b/);
});

test('the powerlifting card starts with all competitors; the choice changes group and source and survives a redraw', async () => {
  const state = {};
  const exercises = [lift('squat', 120, 0)];
  const p = page({ exercises, state });
  const pool = () => p.root.querySelectorAll('.ranks-pro-pool')[0].textContent;
  assert.match(pool(), /Your squat is stronger than about 50\s% of 100 competitors in this bodyweight group\./);
  assert.match(pool(), /all men · 100 competitors/);
  assert.match(pool(), /Test source oplAll/);
  assert.equal(p.button('All competitors').getAttribute('aria-pressed'), 'true');
  await p.button('Elite').click();
  assert.match(pool(), /Your squat is 63\.2\s% of the median elite lifter/);
  assert.match(pool(), /Test source opl\b/);
  assert.doesNotMatch(pool(), /Test source oplAll/);
  assert.equal(p.button('Elite').getAttribute('aria-pressed'), 'true');
  assert.match(page({ exercises, state }).root.querySelectorAll('.ranks-pro-pool')[0].textContent, /median elite lifter/);
});

test('the percentile stands once per lift; an interval without width is not shown', () => {
  const pool = (pool, data = DATA) => page({ exercises: [lift('squat', 120, 0)], state: { pool }, data }).root.querySelector('.ranks-pro-pool').textContent;
  assert.equal(pool('competitors').match(/Stronger than about/gi).length, 1);
  assert.match(pool('powerlifting'), /Percentile/);
  const wide = Array.from({ length: 100 }, (_, i) => [150 + i, 1]);
  assert.match(pool('powerlifting', { ...DATA, powerlifting: { male: [{ ...group('men', 180), squat: wide }], female: [] } }), /95\s% interval of the median: 189 kg to 210 kg/);
  assert.doesNotMatch(pool('competitors'), /interval of the median/);
});

test('below 1 % and above 99 % the sentence uses words', () => {
  assert.match(page({ exercises: [lift('squat', 50, 0)] }).text(), /Your squat is weaker than almost everyone in this group\./);
  assert.match(page({ exercises: [lift('squat', 200, 0)] }).text(), /Your squat is stronger than almost everyone in this group\./);
});

test('women see both groups', () => {
  const p = page({ sex: 'female', kg: 60, exercises: [lift('squat', 60, 0)] });
  assert.deepEqual(bars(p), ['All competitors50 %', 'Elite< 1 %']);
  assert.match(p.text(), /all women · 100 competitors/);
});

test('lb: the competitor card shows pounds, the shares stay the same', () => {
  const p = page({ units: 'lb', exercises: [lift('squat', 120, 0)] });
  assert.deepEqual(bars(p), ['All competitors50 %', 'Elite< 1 %']);
  assert.match(p.root.querySelectorAll('.ranks-pro-pool')[0].textContent, /264\.6 lb/);
});

test('at a glance stays with the elite median, whatever group is chosen', () => {
  const exercises = [lift('squat', 95, 0), lift('deadlift', 132, 0)];
  const text = (pool) => page({ exercises, state: { pool } }).root.querySelector('.ranks-pro-glance__verdict').textContent;
  assert.match(text('competitors'), /squat would need about \+19 kg/);
  assert.equal(text('competitors'), text('powerlifting'));
});

test('the card in the Ranks tab leads to the page', () => {
  const entry = proEntry(ui);
  assert.match(entry.textContent, /powerlifting competitors and the elite/);
  assert.equal(entry.querySelector('a').getAttribute('href'), PRO_HREF);
});

test('the limits say who competitors are; the method names the 10-rep rule', () => {
  const text = page().text();
  assert.match(text, /Competitors are people who enter meets, not average gym-goers; all ages are included\./);
  assert.match(text, /up to 10 reps.*90\s%/);
  assert.doesNotMatch(text, /the same one the Ranks tab shows/);
});

test('shipped data: the example is far apart in the two groups', () => {
  const m = calc.computeBenchmark(calc.userFromForm(EXAMPLE));
  const share = (id) => m.comparisons.find((c) => c.id === id).percentile;
  // squat: 79.4 and 13.9 % are strictly weaker; the many who lifted exactly 220 kg count half
  for (const [id, expected] of [['all-squat', 80.7], ['all-bench', 91.2], ['all-deadlift', 89.7], ['pl-squat', 15.2], ['pl-bench', 35.8], ['pl-deadlift', 27.9]]) {
    assert.equal(share(id), expected, id);
  }
});

// ---------- "Your share over time" ----------
/** sets = [date, kg] singles, newest first; median squat 190, bench 150 */
const overTime = (standardId, sets) => {
  const days = sets.map(([date, weightKg]) => ({ date, items: [{ date, weightKg, reps: 1, e1rm: weightKg }] }));
  return { standardId, history: days, bestE1rm: days.map((d) => d.items[0]).reduce((b, s) => (s.e1rm > b.e1rm ? s : b)) };
};
const squats = overTime('squat', [['2026-06-01', 152], ['2026-05-01', 133]]);
const benches = overTime('bench', [['2026-06-03', 120], ['2026-04-03', 90]]);
const overTimeCard = (p) => p.root.querySelector('.ranks-pro-history');

test('share over time: chart with the latest month, the group of today is named', () => {
  const card = overTimeCard(page({ exercises: [squats] }));
  assert.match(card.textContent, /Your share over time/);
  assert.match(card.textContent, /80\s%/);
  assert.match(card.textContent, /today’s bodyweight group \(men\)/);
  assert.equal(card.querySelector('.fq-segmented'), null); // one lift: nothing to choose
});

test('share over time: the lift can be switched and the choice survives a redraw', async () => {
  const p = page({ exercises: [squats, benches, overTime('deadlift', [['2026-06-01', 200]])] });
  const buttons = () => overTimeCard(p).querySelector('.fq-segmented').querySelectorAll('button');
  assert.deepEqual([...buttons()].map((b) => b.textContent), ['Squat', 'Bench press']); // deadlift: one month only
  await [...buttons()][1].click();
  assert.equal(p.state.historyLift, 'bench');
  assert.match(overTimeCard(p).textContent, /3 Jun 2026|Jun 3, 2026/);
  await p.button('Elite').click();
  assert.equal([...buttons()][1].getAttribute('aria-pressed'), 'true');
});

test('share over time: no card for one month, for missing groups and for typed numbers', async () => {
  assert.equal(overTimeCard(page({ exercises: [overTime('squat', [['2026-05-20', 150], ['2026-05-01', 140]])] })), null);
  assert.equal(overTimeCard(page({ exercises: [squats], data: { ...DATA, powerlifting: { male: [], female: [] } } })), null);
  const p = page({ exercises: [squats] });
  await p.button('Use example numbers').click();
  assert.equal(overTimeCard(p), null);
  await p.button('Back to my lifts').click();
  assert.ok(overTimeCard(p));
});
