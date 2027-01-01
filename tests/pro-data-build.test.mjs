// Pro Benchmark data preparation: filters, one result per lifter, groups. Synthetic rows. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCsvLine, powerliftingCollector, pickPeriod, buildData, renderModule } from '../scripts/build-pro-data.mjs';
import { computeBenchmark, userFromForm } from '../js/modules/ranks/pro-benchmark.js';
import { PRO_DATA } from '../js/modules/ranks/pro-data.js';

test('CSV: quoted fields with commas and quotes stay one field', () => {
  assert.deepEqual(parseCsvLine('1,"Beckham, Jr.",WR'), ['1', 'Beckham, Jr.', 'WR']);
  assert.deepEqual(parseCsvLine('a,"say ""hi""",,'), ['a', 'say "hi"', '', '']);
});

const meet = (over = {}) => ({ Name: 'Lifter A', Sex: 'M', Event: 'SBD', Equipment: 'Raw', Division: 'Open', Federation: 'IPF', Place: '1', Sanctioned: 'Yes',
  Date: '2024-05-01', BodyweightKg: '82.5', Best3SquatKg: '200', Best3BenchKg: '140', Best3DeadliftKg: '240', ...over });
const collect = (rows, since = '2022-01-01', options = {}) => { const c = powerliftingCollector({ since, ...options }); rows.forEach((r) => c.add(r)); return c.result(); };
const groupOf = (res, sex, id) => res[sex].find((g) => g.id === id);

test('powerlifting: a qualifying row lands in its bodyweight group with all three lifts', () => {
  const res = collect([meet()]);
  assert.equal(res.male.length, 8);
  assert.equal(res.female.length, 8);
  assert.deepEqual(groupOf(res, 'male', 'm83'), { id: 'm83', label: 'Men up to 83 kg', maxKg: 83, n: 1, squat: [[200, 1]], bench: [[140, 1]], deadlift: [[240, 1]] });
  assert.equal(res.male.at(-1).maxKg, null);
  assert.equal(res.male.at(-1).label, 'Men over 120 kg');
  assert.equal(res.female.at(-1).label, 'Women over 84 kg');
  assert.equal(res.to, '2024-05-01');
});

test('powerlifting: the upper limit of a group is inclusive', () => {
  const res = collect([meet({ Name: 'a', BodyweightKg: '83' }), meet({ Name: 'b', BodyweightKg: '83.01' }), meet({ Name: 'c', Sex: 'F', BodyweightKg: '130' })]);
  assert.equal(groupOf(res, 'male', 'm83').n, 1);
  assert.equal(groupOf(res, 'male', 'm93').n, 1);
  assert.equal(groupOf(res, 'female', 'f84plus').n, 1);
});

test('powerlifting: every filter drops its row and counts it', () => {
  const bad = { Federation: 'USAPL', Event: 'B', Equipment: 'Wraps', Place: 'DQ', Sanctioned: 'No', Sex: 'Mx', BodyweightKg: '', Best3SquatKg: '-200',
    Best3BenchKg: '', Best3DeadliftKg: '0', Date: '2021-12-31', Division: 'Juniors' };
  const res = collect(Object.entries(bad).map(([k, v]) => meet({ Name: k, [k]: v })));
  assert.equal([...res.male, ...res.female].reduce((s, g) => s + g.n, 0), 0);
  assert.equal(Object.values(res.dropped).reduce((s, n) => s + n, 0), Object.keys(bad).length);
  assert.deepEqual(res.dropped, { federation: 1, event: 1, equipment: 1, division: 1, place: 1, sanctioned: 1, sex: 1, values: 4, date: 1 });
  assert.equal(res.to, null);
});

test('powerlifting: one result per lifter, the most recent meet, not the best one', () => {
  const rows = [meet({ Date: '2024-06-01', Best3SquatKg: '190' }), meet({ Date: '2023-01-01', Best3SquatKg: '230' })];
  for (const list of [rows, [...rows].reverse()]) {
    const g = groupOf(collect(list), 'male', 'm83');
    assert.equal(g.n, 1);
    assert.deepEqual(g.squat, [[190, 1]]);
  }
  const sameDay = [meet({ Best3SquatKg: '190' }), meet({ Best3SquatKg: '195' })];
  for (const list of [sameDay, [...sameDay].reverse()]) assert.deepEqual(groupOf(collect(list), 'male', 'm83').squat, [[195, 1]]);
});

test('powerlifting: histograms are ascending with counts', () => {
  const res = collect([meet({ Name: 'a', Best3SquatKg: '210' }), meet({ Name: 'b', Best3SquatKg: '197.5' }), meet({ Name: 'c', Best3SquatKg: '210' })]);
  assert.deepEqual(groupOf(res, 'male', 'm83').squat, [[197.5, 1], [210, 2]]);
});

test('all competitors: other federations and divisions count, every other filter stays', () => {
  const juniors = [meet({ Federation: 'USAPL', Division: 'Juniors' })];
  assert.equal(groupOf(collect(juniors), 'male', 'm83').n, 0);
  const all = groupOf(collect(juniors, '2022-01-01', { pool: 'all' }), 'male', 'm83');
  assert.deepEqual([all.n, all.squat], [1, [[200, 1]]]);
  const bad = { Event: 'B', Equipment: 'Wraps', Place: 'DQ', Sanctioned: 'No', Sex: 'Mx', BodyweightKg: '', Date: '2021-12-31' };
  const res = collect(Object.entries(bad).map(([k, v]) => meet({ Name: k, [k]: v })), '2022-01-01', { pool: 'all' });
  assert.deepEqual(res.dropped, { event: 1, equipment: 1, place: 1, sanctioned: 1, sex: 1, values: 1, date: 1 });
  assert.equal([...res.male, ...res.female].reduce((s, g) => s + g.n, 0), 0);
});

test('binKg rounds the lifts of the histogram, and only then', () => {
  const rows = [meet({ Name: 'a', Best3SquatKg: '191' }), meet({ Name: 'b', Best3SquatKg: '190' }), meet({ Name: 'c', Best3SquatKg: '192.5' })];
  assert.deepEqual(groupOf(collect(rows, '2022-01-01', { binKg: 2.5 }), 'male', 'm83').squat, [[190, 2], [192.5, 1]]);
  assert.deepEqual(groupOf(collect(rows), 'male', 'm83').squat, [[190, 1], [191, 1], [192.5, 1]]);
  // two results on one day: the higher total before rounding
  const sameDay = [meet({ Best3SquatKg: '191' }), meet({ Best3SquatKg: '190', Best3BenchKg: '140.5' })];
  for (const list of [sameDay, [...sameDay].reverse()]) assert.deepEqual(groupOf(collect(list, '2022-01-01', { binKg: 2.5 }), 'male', 'm83').bench, [[140, 1]]);
});

test('the built data works with the calculation and names its sources', () => {
  const rows = Array.from({ length: 20 }, (_, i) => meet({ Name: `l${i}` }));
  const opl = { date: '2026-12-26', revision: 'abc', since: '2022-01-01', elite: collect(rows), all: collect(rows, '2022-01-01', { pool: 'all', binKg: 2.5 }) };
  const data = buildData(opl);
  assert.deepEqual(Object.keys(data.sources), ['opl', 'oplAll']);
  const user = userFromForm({ sex: 'male', bodyweightKg: 80, lifts: { squat: { weightKg: 200, reps: 1 }, bench: { weightKg: 100, reps: 1 } } });
  const model = computeBenchmark(user, { data });
  assert.equal(model.comparisons.find((c) => c.id === 'pl-squat').percentile, 50);
  assert.equal(model.comparisons.find((c) => c.id === 'all-bench').percentile, 0);
});

test('period: the longer one is used only if more than 2 groups have fewer than 20 lifters', () => {
  const res = (small) => ({ male: Array.from({ length: 8 }, (_, i) => ({ n: i < small ? 19 : 20 })), female: [] });
  const long = res(0);
  assert.equal(pickPeriod(res(2), long) === long, false);
  assert.equal(pickPeriod(res(3), long) === long, true);
});

test('the generated module contains the data it was given', async () => {
  const data = { generated: '2026-12-31', sources: {}, powerlifting: { male: [], female: [] } };
  const { PRO_DATA: out } = await import(`data:text/javascript,${encodeURIComponent(renderModule(data))}`);
  assert.deepEqual(out, data);
});

// ---------- the shipped data ----------
test('shipped data: all sources are documented', () => {
  for (const id of ['opl', 'oplAll']) {
    const s = PRO_DATA.sources[id];
    assert.ok(s, id);
    for (const key of ['title', 'url', 'licence', 'licenceUrl', 'attribution', 'version', 'from', 'to', 'filter']) assert.ok(s[key], `${id}.${key}`);
    assert.equal(s.id, id);
    assert.match(s.url, /^https:\/\//);
    assert.match(s.licenceUrl, /^https:\/\//);
  }
});

test('shipped data: group sizes match the histograms, values are plausible, no names', () => {
  const groups = [...PRO_DATA.powerlifting.male, ...PRO_DATA.powerlifting.female];
  assert.equal(groups.length, 16);
  const all = [...PRO_DATA.powerliftingAll.male, ...PRO_DATA.powerliftingAll.female];
  assert.deepEqual(all.map((g) => g.id), groups.map((g) => g.id));
  const check = (hist, n, lo, hi, label) => {
    assert.equal(hist.reduce((s, [, c]) => s + c, 0), n, label);
    assert.ok(hist.every(([v, c], i) => v >= lo && v <= hi && Number.isInteger(c) && c > 0 && (i === 0 || v > hist[i - 1][0])), label);
  };
  for (const g of groups) for (const lift of ['squat', 'bench', 'deadlift']) check(g[lift], g.n, 20, 550, `${g.id} ${lift}`);
  for (const g of all) for (const lift of ['squat', 'bench', 'deadlift']) {
    check(g[lift], g.n, 10, 550, `all ${g.id} ${lift}`);
    assert.ok(g[lift].every(([v]) => v % 2.5 === 0), `all ${g.id} ${lift}: 2.5 kg steps`);
  }
});

test('shipped data: only public-domain sources', () => {
  assert.deepEqual(Object.keys(PRO_DATA), ['generated', 'sources', 'powerlifting', 'powerliftingAll']);
  assert.deepEqual(Object.keys(PRO_DATA.sources), ['opl', 'oplAll']);
  assert.ok(Object.values(PRO_DATA.sources).every((s) => s.licence === 'Public domain'));
  assert.doesNotMatch(JSON.stringify(PRO_DATA), /combine|football/i);
});

test('shipped data: group sizes of version 2026-12-26 a3d94123, counted in the raw file beforehand', () => {
  const sum = (groups) => groups.reduce((s, g) => s + g.n, 0);
  const all = PRO_DATA.powerliftingAll;
  assert.equal(sum([...all.male, ...all.female]), 110551);
  assert.equal(all.male.find((g) => g.id === 'm83').n, 16962);
  assert.equal(Math.min(...[...all.male, ...all.female].map((g) => g.n)), 1281);
  assert.equal(PRO_DATA.sources.oplAll.to, '2026-12-19');
  assert.equal(sum([...PRO_DATA.powerlifting.male, ...PRO_DATA.powerlifting.female]), 1575);
});

test('shipped data: the filter of the competitor group says who is in it', () => {
  assert.match(PRO_DATA.sources.oplAll.filter, /all federations.*all age.*elite.*2\.5 kg/i);
});

test('shipped data: at most 80 KB', () => {
  assert.ok(fs.statSync(new URL('../js/modules/ranks/pro-data.js', import.meta.url)).size <= 80 * 1024);
});
