// Pro Benchmark: comparison of a user's lifts with reference results, and the data preparation. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { userFromRanks, userFromForm, computeBenchmark, shareHistory } from '../js/modules/ranks/pro-benchmark.js';
import { computeRanks } from '../js/modules/ranks/logic.js';

// Fixture of spec D5, counts × 5 so the pool passes the n >= 20 limit. Synthetic test numbers, no real athletes.
const HIST = [[100, 5], [110, 10], [120, 5]]; // n 20, median 110
const source = (id) => ({ id, title: id, url: 'https://example.org', licence: 'test', licenceUrl: '', attribution: '', version: '1', from: '2022-01-01', to: '2026-12-25', filter: 'test' });
const group = (id, maxKg, extra = {}) => ({ id, label: id, maxKg, n: 20, squat: HIST, bench: HIST, deadlift: HIST, ...extra });
const DATA = {
  generated: '2026-12-31',
  sources: { opl: source('opl'), oplAll: source('oplAll') },
  powerlifting: {
    male: [group('m83', 83), group('m93', 93), group('m-over', null)],
    female: [group('f63', 63)],
  },
  powerliftingAll: {
    male: [group('all83', 83, { n: 40, squat: [[80, 10], [100, 20], [120, 10]] }), group('all-over', null)],
    female: [group('allf63', 63)],
  },
};

const form = (over = {}) => userFromForm({ sex: 'male', bodyweightKg: 80, lifts: { squat: { weightKg: 100, reps: 5 }, bench: { weightKg: 100, reps: 5 }, deadlift: { weightKg: 100, reps: 5 } }, ...over });
const run = (user, opts = {}) => computeBenchmark(user, { data: DATA, ...opts });
const by = (model, id) => model.comparisons.find((c) => c.id === id);

// ---------- normal input ----------
test('the six comparisons come in a fixed order with their sources', () => {
  const m = run(form());
  assert.equal(m.status, 'ok');
  assert.equal(m.source, 'form');
  assert.equal(m.sex, 'male');
  assert.deepEqual(m.comparisons.map((c) => c.id), ['all-squat', 'all-bench', 'all-deadlift', 'pl-squat', 'pl-bench', 'pl-deadlift']);
  assert.deepEqual(m.sources.map((s) => s.id), ['opl', 'oplAll']);
});

test('powerlifting: 100 kg × 5 against the fixture', () => {
  const c = by(run(form()), 'pl-squat');
  assert.equal(c.status, 'ok');
  assert.equal(c.reason, null);
  assert.equal(c.sourceId, 'opl');
  assert.deepEqual(c.user, { e1rmKg: 116.7, weightKg: 100, reps: 5, date: null, quality: 'estimated' });
  assert.deepEqual(c.reference, { label: 'm83', n: 20, from: '2022-01-01', to: '2026-12-25', p10: 100, p25: 107.5, median: 110, p75: 112.5, p90: 120, medianCi: [100, 120] });
  assert.equal(c.percentile, 75);
  assert.equal(c.percentOfMedian, 106.1);
  assert.equal(c.gapToMedian, -6.7);
  assert.deepEqual(c.nextMark, { id: 'p90', value: 120, gap: 3.3 });
});

test('all competitors: the same lift against the larger group', () => {
  const c = by(run(form()), 'all-squat');
  assert.deepEqual([c.status, c.pool, c.sourceId, c.lift], ['ok', 'competitors', 'oplAll', 'squat']);
  assert.deepEqual([c.reference.label, c.reference.n, c.percentile], ['all83', 40, 75]);
  assert.equal(by(run(form({ sex: 'female', bodyweightKg: 60 })), 'all-bench').reference.label, 'allf63');
});

test('data without the competitor group: no-data there, the elite comparison stays', () => {
  const { powerliftingAll, ...data } = DATA;
  const m = computeBenchmark(form(), { data });
  for (const id of ['all-squat', 'all-bench', 'all-deadlift']) assert.deepEqual([by(m, id).status, by(m, id).reason], ['no-reference', 'no-data'], id);
  assert.equal(by(m, 'pl-squat').status, 'ok');
});

test('percentile counts ties as half', () => {
  const at = (kg) => by(run(form({ lifts: { squat: { weightKg: kg, reps: 1 } } })), 'pl-squat').percentile;
  assert.equal(at(90), 0);
  assert.equal(at(110), 50);
  assert.equal(at(130), 100);
});

test('median interval uses the order statistics of spec D3', () => {
  // n = 100: ranks floor(50 - 9.8) = 40 and ceil(51 + 9.8) = 61
  const squat = Array.from({ length: 100 }, (_, i) => [i + 1, 1]);
  const data = { ...DATA, powerlifting: { male: [group('m', null, { n: 100, squat })], female: [] } };
  assert.deepEqual(by(computeBenchmark(form(), { data }), 'pl-squat').reference.medianCi, [40, 61]);
});

test('below the reference: positive gaps and the first mark above', () => {
  const c = by(run(form({ lifts: { squat: { weightKg: 90, reps: 1 } } })), 'pl-squat');
  assert.equal(c.gapToMedian, 20);
  assert.deepEqual(c.nextMark, { id: 'p10', value: 100, gap: 10 });
});

test('above p90 there is no next mark', () => {
  assert.equal(by(run(form({ lifts: { squat: { weightKg: 200, reps: 1 } } })), 'pl-squat').nextMark, null);
});

test('bodyweight group: the upper limit is inclusive', () => {
  const label = (bodyweightKg) => by(run(form({ bodyweightKg })), 'pl-squat').reference.label;
  assert.equal(label(83), 'm83');
  assert.equal(label(83.1), 'm93');
  assert.equal(label(93.1), 'm-over');
  assert.equal(label(30), 'm83');
  assert.equal(label(300), 'm-over');
});

// ---------- logged lifts ----------
const logged = (sets, { sex = 'male', log = [{ date: '2026-01-01', weightKg: 80 }] } = {}) => {
  const bodyweightOn = (date) => log.filter((e) => e.date <= date).at(-1) ?? log[0] ?? null;
  const { exercises } = computeRanks({ sets, sex, bodyweightOn, latestBodyweight: () => log.at(-1) ?? null });
  return userFromRanks({ exercises, sex, bodyweightOn, latestBodyweightKg: log.at(-1)?.weightKg ?? null });
};
const set = (name, weightKg, reps, date = '2026-06-01') => ({ workoutId: 'w1', exerciseId: name, name, setIndex: 0, reps, weightKg, date });

test('logged: two names of one lift count as one, the best one wins', () => {
  const user = logged([set('Deadlift', 100, 5), set('Sumo Deadlift', 140, 3, '2026-07-01'), set('Kreuzheben', 120, 1), set('Curls', 300, 1)]);
  assert.equal(user.source, 'logged');
  assert.deepEqual(user.lifts.deadlift, { weightKg: 140, reps: 3, date: '2026-07-01', bodyweightKg: 80, e1rmKg: 154 });
  assert.equal(user.lifts.squat, null);
  assert.equal(user.lifts.bench, null);
});

test('logged: the powerlifting group is the bodyweight on the day of the set', () => {
  const user = logged([set('Squat', 120, 1, '2026-02-01')], { log: [{ date: '2026-01-01', weightKg: 90 }, { date: '2026-05-01', weightKg: 80 }] });
  assert.equal(user.bodyweightKg, 80);
  assert.equal(user.lifts.squat.bodyweightKg, 90);
  assert.equal(by(run(user), 'pl-squat').reference.label, 'm93');
});

test('logged: front squat or dumbbell bench do not stand in for squat and bench', () => {
  const m = run(logged([set('Front Squat', 100, 5), set('Dumbbell Bench Press', 40, 5)]));
  assert.equal(m.status, 'no-lifts');
});

test('logged: a set of up to 10 reps counts if it reaches 90 % of the highest estimate', () => {
  const pick = (...sets) => { const l = logged(sets).lifts.squat; return [l.weightKg, l.reps, l.e1rmKg]; };
  assert.deepEqual(pick(set('Squat', 100, 12), set('Squat', 125, 3, '2026-07-01')), [125, 3, 137.5]);
  assert.deepEqual(pick(set('Squat', 100, 12), set('Squat', 126, 1)), [126, 1, 126]); // exactly 90 % of 140
  assert.deepEqual(pick(set('Squat', 100, 12), set('Squat', 125.5, 1)), [100, 12, 140]);
  assert.deepEqual(pick(set('Squat', 100, 12), set('Squat', 60, 5)), [100, 12, 140]);
  assert.equal(by(run(logged([set('Squat', 100, 12), set('Squat', 60, 5)])), 'pl-squat').user.quality, 'rough');
  assert.deepEqual(pick(set('Squat', 100, 12), set('Squat', 105, 10)), [105, 10, 140]);
  assert.deepEqual(pick(set('Squat', 130, 3), set('Squat', 125, 3)), [130, 3, 143]);
});

test('logged: the rule looks across all names of a lift; of equal sets the first one counts', () => {
  assert.equal(logged([set('Deadlift', 100, 12), set('Sumo Deadlift', 125, 3, '2026-07-01')]).lifts.deadlift.weightKg, 125);
  assert.equal(logged([set('Squat', 125, 3, '2026-05-01'), set('Squat', 125, 3, '2026-07-01')]).lifts.squat.date, '2026-05-01');
});

test('logged: without a history the best estimate counts as it is', () => {
  const lift = (reps) => userFromRanks({ exercises: [{ standardId: 'squat', bestE1rm: { weightKg: 100, reps, e1rm: 140, date: '2026-06-01' } }], sex: 'male', bodyweightOn: () => null, latestBodyweightKg: 80 }).lifts.squat;
  assert.deepEqual(lift(12), { weightKg: 100, reps: 12, date: '2026-06-01', bodyweightKg: 80, e1rmKg: 140 });
});

// ---------- missing input ----------
test('no sex or no bodyweight: needs-profile without comparisons', () => {
  for (const over of [{ sex: null }, { sex: 'x' }, { bodyweightKg: null }, { bodyweightKg: 0 }, { bodyweightKg: -80 }, { bodyweightKg: NaN }, { bodyweightKg: '80' }, { bodyweightKg: Infinity }]) {
    const m = run(form(over));
    assert.equal(m.status, 'needs-profile', JSON.stringify(over));
    assert.deepEqual(m.comparisons, []);
    assert.equal(m.sources.length, 2);
  }
  assert.equal(run(logged([set('Squat', 100, 5)], { sex: null })).status, 'needs-profile');
  assert.equal(run(logged([set('Squat', 100, 5)], { log: [] })).status, 'needs-profile');
});

test('no lifts at all: no-lifts', () => {
  assert.equal(run(form({ lifts: {} })).status, 'no-lifts');
  assert.equal(run(form({ lifts: undefined })).status, 'no-lifts');
  assert.equal(run(logged([])).status, 'no-lifts');
  assert.equal(run(userFromRanks({ exercises: [], sex: 'male', bodyweightOn: () => null, latestBodyweightKg: 80 })).status, 'no-lifts');
});

const EMPTY = { user: null, reference: null, percentile: null, percentOfMedian: null, gapToMedian: null, nextMark: null };
const numbers = (c) => Object.fromEntries(Object.keys(EMPTY).map((k) => [k, c[k]]));

test('one lift only: the others say no-lift and carry no numbers', () => {
  const m = run(form({ lifts: { squat: { weightKg: 100, reps: 5 } } }));
  assert.equal(by(m, 'pl-squat').status, 'ok');
  for (const id of ['all-bench', 'all-deadlift', 'pl-bench', 'pl-deadlift']) {
    assert.equal(by(m, id).status, 'no-lift', id);
    assert.equal(by(m, id).reason, null, id);
    assert.deepEqual(numbers(by(m, id)), EMPTY, id);
  }
});

test('fewer than 20 lifters or no data: no comparison', () => {
  const few = { male: [group('m', null, { n: 19 })], female: [] };
  const small = { ...DATA, powerlifting: few, powerliftingAll: few };
  const s = computeBenchmark(form(), { data: small });
  for (const c of s.comparisons) assert.deepEqual([c.status, c.reason, numbers(c)], ['no-reference', 'small-sample', EMPTY], c.id);
  const none = { ...DATA, powerlifting: { male: [], female: [] }, powerliftingAll: { male: [], female: [] } };
  const n = computeBenchmark(form(), { data: none });
  for (const c of n.comparisons) assert.deepEqual([c.status, c.reason], ['no-reference', 'no-data'], c.id);
});

// ---------- extreme input ----------
test('invalid lifts count as missing', () => {
  for (const lift of [{ weightKg: 0, reps: 5 }, { weightKg: -100, reps: 5 }, { weightKg: NaN, reps: 5 }, { weightKg: Infinity, reps: 5 }, { weightKg: '100', reps: 5 },
    { weightKg: 100, reps: 0 }, { weightKg: 100, reps: -1 }, { weightKg: 100, reps: 2.5 }, { weightKg: 100 }, {}]) {
    assert.equal(form({ lifts: { squat: lift } }).lifts.squat, null, JSON.stringify(lift));
  }
});

test('quality: 1 rep measured, up to 10 estimated, above that rough', () => {
  const quality = (reps) => by(run(form({ lifts: { squat: { weightKg: 100, reps } } })), 'pl-squat').user.quality;
  assert.equal(quality(1), 'measured');
  assert.equal(quality(2), 'estimated');
  assert.equal(quality(10), 'estimated');
  assert.equal(quality(11), 'rough');
  assert.equal(quality(12), 'rough');
  assert.equal(quality(1000), 'rough');
});

test('very small and very large lifts give finite numbers inside the limits', () => {
  for (const [weightKg, reps] of [[0.5, 1], [500, 30], [5000, 1]]) {
    const m = run(form({ lifts: { squat: { weightKg, reps }, bench: { weightKg, reps }, deadlift: { weightKg, reps } } }));
    for (const c of m.comparisons) {
      assert.ok(c.percentile >= 0 && c.percentile <= 100, `${c.id} ${weightKg}`);
      assert.ok([c.user.e1rmKg, c.percentOfMedian, c.gapToMedian].every(Number.isFinite), `${c.id} ${weightKg}`);
    }
  }
});

test('the input is not changed and the same input gives the same result', () => {
  const user = form();
  const copy = structuredClone(user);
  const data = structuredClone(DATA);
  assert.deepEqual(run(user), run(user));
  computeBenchmark(user, { data });
  assert.deepEqual(user, copy);
  assert.deepEqual(data, DATA);
});

// ---------- share over time ----------
/** An exercise as computeRanks() returns it: days newest first. sets = [date, kg, reps] in any order. */
const trained = (standardId, sets) => {
  const items = sets.map(([date, weightKg, reps]) => ({ date, weightKg, reps, e1rm: reps === 1 ? weightKg : weightKg * (1 + reps / 30) }));
  const days = [...new Set(items.map((s) => s.date))].sort().reverse();
  return { standardId, bestE1rm: items.reduce((b, s) => (s.e1rm > b.e1rm ? s : b)), history: days.map((date) => ({ date, items: items.filter((s) => s.date === date) })) };
};
const share = (exercises, over = {}) => shareHistory({ exercises, sex: 'male', bodyweightKg: 80, data: DATA, ...over });

test('share over time: one point per month, its best set, oldest first', () => {
  const h = share([trained('squat', [['2026-06-02', 110, 1], ['2026-05-20', 99, 1], ['2026-05-04', 88, 1]])]);
  assert.equal(h.groupLabel, 'm83');
  assert.deepEqual(h.lifts, { squat: [{ date: '2026-05-20', value: 90 }, { date: '2026-06-02', value: 100 }], bench: [], deadlift: [] }); // median 110
});

test('share over time: a set of more than 10 reps does not count, one of 10 does', () => {
  const h = share([trained('bench', [['2026-05-01', 66, 1], ['2026-05-02', 100, 12], ['2026-06-01', 100, 12], ['2026-07-01', 82.5, 10]])]);
  assert.deepEqual(h.lifts.bench, [{ date: '2026-05-01', value: 60 }, { date: '2026-07-01', value: 100 }]);
});

test('share over time: every point uses the group of today, so a new class makes no jump', () => {
  const data = { ...DATA, powerlifting: { male: [group('m83', 83), group('m93', 93, { squat: [[200, 20]] })], female: [] } };
  const exercises = [trained('squat', [['2026-05-01', 100, 1], ['2026-06-01', 100, 1]])];
  assert.deepEqual(share(exercises, { data, bodyweightKg: 90 }).lifts.squat.map((p) => p.value), [50, 50]);
  assert.deepEqual(share(exercises, { data, bodyweightKg: 83 }).lifts.squat.map((p) => p.value), [90.9, 90.9]);
});

test('share over time: several exercises of one standard are one line; the same month of two years is two points', () => {
  const h = share([trained('deadlift', [['2025-05-01', 55, 1]]), trained('deadlift', [['2026-05-01', 110, 1]]), trained('other', [['2026-04-01', 300, 1]])]);
  assert.deepEqual(h.lifts.deadlift, [{ date: '2025-05-01', value: 50 }, { date: '2026-05-01', value: 100 }]);
});

test('share over time: no group, no profile or no history gives no points and no crash', () => {
  const exercises = [trained('squat', [['2026-05-01', 100, 1], ['2026-06-01', 100, 1]])];
  const none = { groupLabel: null, lifts: { squat: [], bench: [], deadlift: [] } };
  assert.deepEqual(share(exercises, { sex: null }), none);
  assert.deepEqual(share(exercises, { bodyweightKg: null }), none);
  assert.deepEqual(share(exercises, { sex: 'female', bodyweightKg: 90 }), none);
  assert.deepEqual(share(exercises, { data: { ...DATA, powerlifting: { male: [group('tiny', null, { n: 19 })], female: [] } } }), none);
  assert.deepEqual(share([]).lifts, none.lifts);
  assert.deepEqual(share([{ standardId: 'squat', bestE1rm: null, history: [{ date: '2026-05-01', items: [{ date: '2026-05-01', weightKg: 0, reps: 5, e1rm: null }] }] }, { standardId: 'bench', bestE1rm: null }]).lifts, none.lifts);
});
