// Ranks: alias matching, Epley 1RM, tiers, recomputation from real logged sets. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile, readonlyProfile } from '../js/core/profile.js';
import { createTraining } from '../js/modules/training/service.js';
import { normalizeName } from '../js/core/exercises.js';
import { matchStandard, thresholdsFor, STANDARDS } from '../js/modules/ranks/standards.js';
import { TIERS, epley, tierForRatio, computeRanks, previewSet, weightForRatio, strengthScore } from '../js/modules/ranks/logic.js';
import { muscleRanks } from '../js/modules/ranks/muscles.js';
import { loadFigure } from '../js/modules/ranks/figure.js';
import { createRanks } from '../js/modules/ranks/service.js';

// ---------- alias matching ----------
test('German and English names of the same lift match one standard', () => {
  for (const name of ['Bench Press', 'bankdrücken', 'Bankdruecken', 'Bankdrucken', ' Flachbankdrücken ', 'Barbell bench press', 'Bankdrücken (Langhantel)', 'BENCH']) {
    assert.equal(matchStandard(name)?.id, 'bench', name);
  }
  for (const name of ['Squat', 'Kniebeuge', 'Kniebeugen', 'Back Squat', 'Langhantel-Kniebeuge']) assert.equal(matchStandard(name)?.id, 'squat', name);
  for (const name of ['Deadlift', 'Kreuzheben', 'kreuz heben', 'Sumo Deadlift']) assert.equal(matchStandard(name)?.id, 'deadlift', name);
  for (const name of ['Overhead Press', 'Schulterdrücken', 'Military Press', 'OHP']) assert.equal(matchStandard(name)?.id, 'ohp', name);
  for (const name of ['Rudern vorgebeugt', 'Barbell Row', 'Langhantelrudern']) assert.equal(matchStandard(name)?.id, 'row', name);
});

test('small typos are tolerated, different lifts are not merged', () => {
  assert.equal(matchStandard('Bench pres')?.id, 'bench');
  assert.equal(matchStandard('Kreuzhebn')?.id, 'deadlift');
  assert.equal(matchStandard('Front Squat')?.id, 'front-squat');
  assert.equal(matchStandard('Romanian Deadlift')?.id, 'rdl');
  assert.equal(matchStandard('Schrägbankdrücken')?.id, 'incline-bench');
  assert.equal(matchStandard('Dumbbell Bench Press')?.id, 'db-bench', 'dumbbell bench has another standard than barbell bench');
  assert.equal(matchStandard('Bizeps Curls am Kabel'), null);
  assert.equal(matchStandard('Plank'), null);
  assert.equal(matchStandard(''), null);
});

test('variants with their own standard never rank as the barbell lift (review D1)', () => {
  for (const name of ['French Press', 'Frenchpress', 'Decline Bench Press', 'Negativbankdrücken', 'Hack Squat', 'Hackenschmidt Kniebeuge',
    'Skull Crusher', 'Goblet Squat', 'Zercher Squat', 'Sissy Squat', 'Bulgarian Split Squat']) assert.equal(matchStandard(name), null, name);
  assert.equal(matchStandard('Bench Press')?.id, 'bench');
  assert.equal(matchStandard('Incline Bench Press')?.id, 'incline-bench');
  assert.equal(matchStandard('Squat')?.id, 'squat');
});

test('strength score: 100 points per tier, only a heavier 1RM raises it', async () => {
  const { strengthScore } = await import('../js/modules/ranks/logic.js');
  const th = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  assert.equal(strengthScore(0.25, th), 100, 'half way to Bronze');
  assert.equal(strengthScore(0.5, th), 200, 'Bronze starts at 200');
  assert.equal(strengthScore(0.875, th), 350, 'Silver half way');
  assert.equal(strengthScore(1.99, th), 796);
  assert.equal(strengthScore(2, th), 800, 'Grandmaster starts at 800');
  assert.equal(strengthScore(3.5, th), 1000, 'capped at 1000');
  assert.ok(strengthScore(1.1, th) > strengthScore(1.05, th));
});

test('normalizeName folds umlauts, ß, case and punctuation', () => {
  assert.equal(normalizeName('Schulter-Drücken!'), 'schulter drucken');
  assert.equal(normalizeName('Schulter-Drücken!'), normalizeName('schulter druecken'));
  assert.equal(normalizeName('Fußpresse'), normalizeName('fusspresse'));
});

test('every standard has rising thresholds for both sexes, women below men', () => {
  for (const id of Object.keys(STANDARDS)) {
    for (const sex of ['male', 'female']) {
      const t = thresholdsFor(id, sex);
      assert.equal(t.length, TIERS.length - 1, id);
      t.forEach((v, i) => i && assert.ok(v > t[i - 1], `${id} ${sex} rises`));
    }
    assert.ok(thresholdsFor(id, 'female')[0] < thresholdsFor(id, 'male')[0], id);
  }
});

// ---------- tiers ----------
test('tiers run from Unranked to Grandmaster', () => {
  assert.equal(TIERS[0].id, 'unranked');
  assert.equal(TIERS.at(-1).id, 'grandmaster');
  assert.equal(new Set(TIERS.map((t) => t.id)).size, TIERS.length);
});

test('epley 1RM: one rep is the weight, more reps use w × (1 + r/30)', () => {
  assert.equal(epley(100, 1), 100);
  assert.equal(epley(90, 10), 120);
  assert.equal(epley(100, 5), 116.67);
});

test('tierForRatio gives tier, progress and next threshold', () => {
  const t = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  assert.deepEqual(tierForRatio(0.25, t), { index: 0, tier: 'unranked', progress: 0.5, next: 0.5 });
  assert.equal(tierForRatio(1, t).tier, 'gold');
  assert.equal(tierForRatio(1.125, t).progress, 0.5);
  assert.deepEqual(tierForRatio(2.4, t), { index: 7, tier: 'grandmaster', progress: 1, next: null });
});

// ---------- computeRanks ----------
const bw80 = () => ({ weightKg: 80 });
const set = (exerciseId, name, weightKg, reps, extra = {}) => ({ workoutId: 'w1', exerciseId, name, setIndex: 0, weightKg, reps, date: '2026-12-01', ...extra });

test('rank uses the best Epley set relative to bodyweight, by sex', () => {
  const sets = [set('ex-bench', 'Bankdrücken', 60, 10), set('ex-bench', 'Bankdrücken', 80, 3, { setIndex: 1 })];
  const male = computeRanks({ sets, sex: 'male', bodyweightOn: bw80, latestBodyweight: bw80 });
  const bench = male.exercises[0];
  assert.equal(bench.standardId, 'bench');
  assert.equal(bench.best.e1rm, 88, '80 × (1 + 3/30) beats 60 × (1 + 10/30) = 80');
  assert.equal(bench.best.weightKg, 80);
  assert.equal(bench.ratio, 1.1);
  assert.equal(bench.tier, thresholdsMatch('bench', 'male', 1.1));
  const female = computeRanks({ sets, sex: 'female', bodyweightOn: bw80, latestBodyweight: bw80 });
  assert.ok(TIERS.findIndex((t) => t.id === female.exercises[0].tier) > TIERS.findIndex((t) => t.id === bench.tier), 'same lift ranks higher for a woman');
});
function thresholdsMatch(id, sex, ratio) { return tierForRatio(ratio, thresholdsFor(id, sex)).tier; }

test('next rank target is in kg at the current bodyweight', () => {
  const r = computeRanks({ sets: [set('ex-bench', 'Bench Press', 85, 1)], sex: 'male', bodyweightOn: bw80, latestBodyweight: bw80 }).exercises[0];
  const t = thresholdsFor('bench', 'male');
  const idx = TIERS.findIndex((x) => x.id === r.tier);
  assert.equal(r.nextTier, TIERS[idx + 1].id);
  assert.equal(r.nextTargetKg, Math.round(t[idx] * 80 * 10) / 10);
  assert.ok(r.progress > 0 && r.progress < 1);
});

test('exercises without a standard show 1RM and history, but no tier', () => {
  const r = computeRanks({ sets: [set('ex-curl', 'Kabelcurls', 20, 10), set('ex-curl', 'Kabelcurls', 25, 8, { workoutId: 'w2', date: '2026-12-08' })],
    sex: 'male', bodyweightOn: bw80, latestBodyweight: bw80 });
  const curl = r.exercises[0];
  assert.equal(curl.standardId, null);
  assert.equal(curl.tier, null);
  assert.equal(curl.best.e1rm, 31.67);
  assert.deepEqual(curl.history.map((h) => [h.date, h.e1rm, h.sets]), [['2026-12-08', 31.67, 1], ['2026-12-01', 26.67, 1]]);
  assert.equal(r.overall, null, 'no ranked lift → no overall rank');
});

test('without sex or bodyweight every lift is unranked but keeps its 1RM', () => {
  const r = computeRanks({ sets: [set('ex-bench', 'Bench Press', 100, 1)], sex: null, bodyweightOn: () => null, latestBodyweight: () => null });
  assert.equal(r.exercises[0].tier, 'unranked');
  assert.equal(r.exercises[0].best.e1rm, 100);
  assert.equal(r.exercises[0].needsProfile, true);
});

test('bodyweight-only sets (0 kg) list the exercise but never rank it', () => {
  const r = computeRanks({ sets: [set('ex-bench', 'Bench Press', 0, 12)], sex: 'male', bodyweightOn: bw80, latestBodyweight: bw80 });
  assert.equal(r.exercises.length, 1);
  assert.equal(r.exercises[0].best, null);
  assert.equal(r.exercises[0].tier, 'unranked');
});

test('two names of one lift are one exercise, and the overall rank counts it once', () => {
  const sets = [set('ex-bench-press', 'Bench Press', 100, 1), set('ex-bankdrucken', 'Bankdrücken', 60, 1), set('ex-squat', 'Squat', 120, 1)];
  const r = computeRanks({ sets, sex: 'male', bodyweightOn: bw80, latestBodyweight: bw80 });
  assert.deepEqual(r.exercises.map((e) => [e.exerciseId, e.name, e.setCount]), [['ex-bench-press', 'Bankdrücken', 2], ['ex-squat', 'Squat', 1]],
    'history joined under the shared key, shown with the name used last');
  assert.equal(r.overall.lifts, 2, 'bench counted once (best of both names)');
  const scores = ['bench', 'squat'].map((id) => { const x = tierForRatio(id === 'bench' ? 1.25 : 1.5, thresholdsFor(id, 'male')); return x.index + x.progress; });
  assert.equal(r.overall.tier, TIERS[Math.floor((scores[0] + scores[1]) / 2)].id);
});

// ---------- service: events → ledger → ranks ----------
function setup({ today = '2026-12-20' } = {}) {
  let t = Date.parse(`${today}T10:00:00`);
  const store = createStore({ backend: memoryBackend(), now: () => (t += 1000) });
  const bus = createBus({ store, now: () => (t += 1000) });
  const events = [];
  bus.on('*', (e) => events.push(e));
  const profile = createProfile({ store, bus, today: () => today });
  const scoped = (module) => ({ doc: (n, o) => store.doc(module, n, o), collection: (n, o) => store.collection(module, n, o) });
  const training = createTraining({ db: scoped('training'), bus, now: () => (t += 1000) });
  const ranks = createRanks({ db: scoped('ranks'), bus, profile: readonlyProfile(profile) });
  const tierEvents = () => events.filter((e) => e.type === 'ranks.tier.changed').map((e) => e.payload);
  return { store, bus, events, profile, training, ranks, scoped, tierEvents };
}
function onboard(profile, sex = 'male', kg = 80) {
  profile.logBodyweight(kg, { source: 'onboarding' });
  profile.save({ sex, age: 30, heightCm: 180, activity: 'moderate', goal: 'maintain', weeklyPaceKg: 0, completedAt: 1 });
}
function benchDay(training, sets = 3) {
  const plan = training.savePlan({ name: 'Push', days: [{ name: 'A', exercises: [{ name: 'Bankdrücken', sets, reps: 5, restSec: 0 }] }] });
  return training.startWorkout(plan.id, plan.days[0].id);
}
const bench = (ranks) => ranks.view().exercises.find((e) => e.standardId === 'bench');

test('logging sets ranks the exercise and emits ranks.tier.changed once per change', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  const first = bench(s.ranks);
  assert.equal(first.best.e1rm, 70);
  s.training.logSet(0, 1, { weightKg: 100, reps: 5 });
  const after = bench(s.ranks);
  assert.ok(after.ratio > first.ratio);
  const changes = s.tierEvents();
  assert.ok(changes.length >= 1);
  assert.equal(changes.at(-1).tier, after.tier);
  assert.equal(changes.at(-1).up, true);
  assert.equal(changes.at(-1).exerciseName, 'Bankdrücken');
  s.training.logSet(0, 2, { weightKg: 50, reps: 5 });
  assert.equal(s.tierEvents().length, changes.length, 'a weaker set changes nothing');
});

test('unchecking the best set recomputes from the remaining sets and announces the drop', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  const low = bench(s.ranks).tier;
  s.training.logSet(0, 1, { weightKg: 110, reps: 5 });
  const high = bench(s.ranks).tier;
  assert.notEqual(low, high);
  s.training.unlogSet(0, 1);
  assert.equal(bench(s.ranks).best.e1rm, 70);
  assert.equal(bench(s.ranks).tier, low);
  const last = s.tierEvents().at(-1);
  assert.deepEqual([last.tier, last.previousTier, last.up], [low, high, false]);
});

test('re-checking a set with new values replaces it (no double counting)', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 100, reps: 5 });
  s.training.unlogSet(0, 0);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  const b = bench(s.ranks);
  assert.equal(b.best.e1rm, 70);
  assert.equal(b.setCount, 1);
});

test('discarding a workout or deleting it from history removes its sets', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  s.training.discardWorkout();
  assert.equal(s.ranks.view().exercises.length, 0);

  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 80, reps: 5 });
  const w = s.training.finishWorkout();
  assert.equal(bench(s.ranks).setCount, 1, 'finishing does not count the sets again');
  s.training.deleteWorkout(w.id);
  assert.equal(s.ranks.view().exercises.length, 0);
  assert.equal(s.tierEvents().at(-1).tier, 'unranked');
});

test('bodyweight and sex changes re-rank (lighter lifter = higher rank)', () => {
  const s = setup();
  onboard(s.profile, 'male', 100);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 100, reps: 1 });
  const heavy = bench(s.ranks);
  assert.equal(heavy.ratio, 1);
  s.profile.logBodyweight(80); // same day: replaces the 100 kg entry
  assert.equal(bench(s.ranks).ratio, 1.25);
  assert.equal(s.tierEvents().at(-1).up, true);
  s.profile.save({ sex: 'female' });
  assert.ok(TIERS.findIndex((t) => t.id === bench(s.ranks).tier) > TIERS.findIndex((t) => t.id === heavy.tier));
});

test('the ledger survives a reload and the history backfill of training is not counted twice', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 80, reps: 5 });
  s.training.finishWorkout();
  s.training.reconcile(); // first boot after the update: finished workouts are announced once
  s.training.reconcile();
  const again = createRanks({ db: s.scoped('ranks'), bus: s.bus, profile: readonlyProfile(s.profile) });
  assert.equal(bench(again).setCount, 1);
  assert.equal(bench(again).best.e1rm, bench(s.ranks).best.e1rm);
});

test('history logged before ranks existed is picked up from training on boot', () => {
  const s = setup();
  onboard(s.profile);
  // a workout finished while no ranks listener existed (e.g. old app version): write it like training did
  s.scoped('training').collection('workouts').put({
    id: 'w-old', startedAt: Date.parse('2026-11-01T10:00:00'), finishedAt: Date.parse('2026-11-01T11:00:00'), date: '2026-11-01',
    durationSec: 3600, setCount: 2, volumeKg: 1000,
    exercises: [{ exerciseId: 'ex-kniebeuge', name: 'Kniebeuge', sets: [{ setIndex: 0, reps: 5, weightKg: 100 }, { setIndex: 1, reps: 5, weightKg: 0 }] }],
  });
  assert.equal(s.ranks.view().exercises.length, 0);
  s.training.reconcile();
  const squat = s.ranks.view().exercises[0];
  assert.equal(squat.standardId, 'squat');
  assert.equal(squat.setCount, 2);
  assert.equal(squat.best.e1rm, 116.67);
  assert.equal(squat.history[0].date, '2026-11-01');
  // removed by a backup import (tombstone without event): the next boot takes it back
  s.scoped('training').collection('workouts').remove('w-old');
  s.training.reconcile();
  assert.equal(s.ranks.view().exercises.length, 0);
});

test('backfill and profile-driven changes are marked as not live (no rank-up animation)', () => {
  const s = setup();
  const live = [];
  s.ranks.onChange((change) => live.push(change));
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 120, reps: 3 });
  assert.equal(live.filter((c) => c.live && c.up).length, 1);
  s.profile.logBodyweight(70);
  assert.ok(live.at(-1).live === false);
});

test('a heavier set within the same tier reports "stronger"; a lighter set or more sets do not', () => {
  const s = setup();
  const gains = [];
  const changes = [];
  s.ranks.onStronger((g) => gains.push(g));
  s.ranks.onChange((c) => changes.push(c));
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  const first = s.ranks.view().exercises[0];
  assert.equal(changes.length, 1, 'first ranked set is a tier change, not a "stronger" message');
  assert.equal(gains.length, 0);
  s.training.logSet(0, 1, { weightKg: 50, reps: 5 });
  assert.equal(gains.length, 0, 'a lighter set gives nothing');
  s.training.logSet(0, 2, { weightKg: 62.5, reps: 5 });
  const now = s.ranks.view().exercises[0];
  if (now.tier === first.tier) {
    assert.equal(gains.length, 1);
    assert.equal(gains[0].score, now.score);
    assert.equal(gains[0].gain, now.score - first.score);
  } else assert.equal(gains.length, 0, 'a new tier is announced as rank-up instead');
});

// ---------- new standards: pull-up, dip, dumbbell bench, curls, leg curl ----------
const rankOf = (name, weightKg, reps, { sex = 'male', bw = bw80 } = {}) =>
  computeRanks({ sets: [set('ex-x', name, weightKg, reps)], sex, bodyweightOn: bw, latestBodyweight: bw }).exercises[0];

test('pull-ups and dips count bodyweight + added weight, also without added weight', () => {
  for (const [name, kg, reps, tier, e1rm] of [
    ['Klimmzüge', 0, 1, 'bronze', 80], ['Pull-ups', 0, 9, 'gold', 104], ['Weighted pull-ups', 20, 8, 'platinum', 126.67], ['Chin-ups', 0, 9, 'gold', 104],
    ['Dips', 0, 6, 'silver', 96], ['Dips', 40, 5, 'platinum', 140],
  ]) {
    const e = rankOf(name, kg, reps);
    assert.deepEqual([e.tier, e.best.e1rm, e.best.weightKg], [tier, e1rm, kg], `${name} ${kg} × ${reps}`);
    assert.equal(e.history[0].e1rm, e1rm);
  }
  for (const kg of [71.35, 63.7, 88.88, 57.3]) assert.equal(rankOf('Pull-up', 0, 9, { bw: () => ({ weightKg: kg }) }).tier, 'gold', `9 reps at ${kg} kg: no rounding loss`);
  assert.equal(rankOf('Pull-up', 0, 1, { sex: 'female' }).tier, 'bronze');
  assert.equal(rankOf('Pull-up', 0, 6, { sex: 'female' }).tier, 'gold');
});

test('the next pull-up tier is a gain in added weight at today\'s bodyweight', () => {
  const e = rankOf('Pull-up', 0, 9); // 104 kg, Platinum = 120 kg
  assert.deepEqual([e.nextTier, e.nextTargetKg, e.kgToNext], ['platinum', 120, 16]);
  const later = computeRanks({ sets: [set('ex-x', 'Pull-up', 0, 9)], sex: 'male', bodyweightOn: bw80, latestBodyweight: () => ({ weightKg: 90 }) }).exercises[0];
  assert.deepEqual([later.nextTargetKg, later.kgToNext], [135, 18]);
});

test('pull-ups without a bodyweight in the profile stay unranked and show no wrong 1RM', () => {
  const none = () => null;
  const e = computeRanks({ sets: [set('ex-x', 'Klimmzüge', 10, 5)], sex: 'male', bodyweightOn: none, latestBodyweight: none }).exercises[0];
  assert.deepEqual([e.tier, e.needsProfile, e.best, e.history[0].e1rm, e.setCount], ['unranked', true, null, 0, 1]);
});

test('dumbbell lifts (one dumbbell), curls and leg curl have their own standards for men and women', () => {
  for (const [name, kg, male, female] of [
    ['Kurzhantelbankdrücken', 32, 'gold', 'diamond'], ['KH Curls', 16, 'gold', 'platinum'], ['Bizepscurls', 32, 'gold', 'platinum'],
    ['SZ-Curls', 44, 'platinum', 'master'], ['Beinbeuger', 48, 'gold', 'platinum'],
  ]) {
    assert.equal(rankOf(name, kg, 1).tier, male, name);
    assert.equal(rankOf(name, kg, 1, { sex: 'female' }).tier, female, `${name} (female)`);
  }
  assert.equal(rankOf('KH Curls', 16, 1).load, 'dumbbell');
  for (const name of ['Hammer curl', 'Kabelcurls', 'Machine curl', 'Assisted pull-up', 'Mein Gerät']) assert.equal(rankOf(name, 40, 5).tier, null, name);
});

test('tiers announced under the old free-text ids do not look like a drop and a rise after the update', () => {
  const s = setup();
  onboard(s.profile);
  benchDay(s.training);
  s.training.logSet(0, 0, { weightKg: 100, reps: 5 });
  s.training.finishWorkout();
  s.ranks.stop();
  const tier = bench(s.ranks).tier;
  s.scoped('ranks').doc('tiers', { local: true }).set({ 'ex-bankdrücken': tier }); // as the version before the library wrote it
  const before = s.tierEvents().length;
  const next = createRanks({ db: s.scoped('ranks'), bus: s.bus, profile: readonlyProfile(s.profile) });
  assert.deepEqual(next.refresh(), []);
  assert.equal(s.tierEvents().length, before);
  assert.deepEqual(s.scoped('ranks').doc('tiers', { local: true }).get(), { 'ex-bench-press': tier });
});

test('Bankdrücken and Bench press share one rank live; the logged ids stay as typed', () => {
  const s = setup();
  onboard(s.profile);
  const changes = [];
  s.ranks.onChange((c) => changes.push(c.exerciseId));
  const plan = s.training.savePlan({ name: 'P', days: [{ name: 'A', exercises: [
    { name: 'Bankdrücken', sets: 1, reps: 5, restSec: 0 }, { name: 'Bench press', sets: 1, reps: 5, restSec: 0 }] }] });
  s.training.startWorkout(plan.id, plan.days[0].id);
  s.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  s.training.logSet(1, 0, { weightKg: 100, reps: 5 });
  assert.equal(s.ranks.view().exercises.length, 1);
  assert.equal(bench(s.ranks).setCount, 2);
  assert.deepEqual([...new Set(changes)], ['ex-bench-press']);
  s.training.unlogSet(1, 0);
  assert.equal(bench(s.ranks).best.weightKg, 60, 'only the set of the second name is taken back');
});

// ---------- #/progress screen + rank-up animation ----------
import { installDom } from './fake-dom.mjs';
import * as ui from '../js/core/ui.js';
import ranksModule from '../js/modules/ranks/ranks.js';

function app({ reduced = false } = {}) {
  const document = installDom();
  document.documentElement.dataset.reducedMotion = String(reduced);
  const s = setup();
  s.ranks.stop(); // the module creates its own service on this bus
  const fx = document.getElementById('fx');
  const ctx = {
    ui, bus: s.bus, profile: readonlyProfile(s.profile), navigate: (p) => { ctx.went = p; },
    db: s.scoped('ranks'), settings: { get: () => ({ units: 'kg' }), motionAllowed: ui.motionAllowed }, slots: { fx },
  };
  ranksModule.init(ctx);
  const mount = () => { const root = document.createElement('section'); ranksModule.mount(root, { ...ctx, params: [] }); return root; };
  return { ...s, ctx, fx, mount, toasts: document.getElementById('toasts') };
}

test('#/progress lists every logged exercise with tier, best 1RM, next rank and an overall rank', () => {
  const a = app();
  onboard(a.profile);
  const plan = a.training.savePlan({ name: 'Mix', days: [{ name: 'A', exercises: [
    { name: 'Bankdrücken', sets: 2, reps: 5, restSec: 0 }, { name: 'Kabelcurls', sets: 1, reps: 10, restSec: 0 }] }] });
  a.training.startWorkout(plan.id, plan.days[0].id);
  a.training.logSet(0, 0, { weightKg: 90, reps: 3 }); // 99 kg 1RM / 80 kg = 1.24 → Gold
  a.training.logSet(1, 0, { weightKg: 20, reps: 10 });
  const root = a.mount();
  const text = root.textContent;
  assert.match(text, /Bankdrücken/);
  assert.match(text, /Gold/);
  assert.match(text, /99 kg/);
  assert.match(text, /\+1 kg to Platinum \(1RM 100 kg\)/);
  assert.match(text, /495score/, 'strength score 1–1000 per ranked lift');
  assert.match(text, /Overall/);
  assert.match(text, /Kabelcurls/);
  assert.match(text, /No rank standard/);
  assert.match(text, /26\.7 kg/);
  assert.doesNotMatch(text, /XP|Level|Streak|Badge|null|undefined|NaN/);
  ranksModule.unmount();
});

test('#/progress without logged sets explains how to get ranks; without a profile it asks for it', () => {
  const a = app();
  let root = a.mount();
  assert.match(root.textContent, /No lifts yet/);
  ranksModule.unmount();
  benchDay(a.training);
  a.training.logSet(0, 0, { weightKg: 60, reps: 5 });
  root = a.mount();
  assert.match(root.textContent, /Unranked/);
  assert.match(root.textContent, /profile/i);
  ranksModule.unmount();
});

test('a live rank-up shows a short highlight in the fx layer; reduced motion shows only a message', () => {
  const moving = app();
  onboard(moving.profile);
  benchDay(moving.training);
  moving.training.logSet(0, 0, { weightKg: 100, reps: 5 });
  assert.equal(moving.fx.querySelectorAll('.ranks-rankup').length, 1);
  assert.match(moving.fx.textContent, /Platinum/);
  assert.match(moving.toasts.textContent, /Platinum/);

  const still = app({ reduced: true });
  onboard(still.profile);
  benchDay(still.training);
  still.training.logSet(0, 0, { weightKg: 100, reps: 5 });
  assert.equal(still.fx.querySelectorAll('.ranks-rankup').length, 0);
  assert.match(still.toasts.textContent, /Platinum/);
});

// ---------- slider preview, muscle map, rank-up score ----------
test('previewSet scores a hypothetical set; weightForRatio is its inverse', () => {
  const th = thresholdsFor('bench', 'male');
  const p = previewSet({ weightKg: 90, reps: 3, bodyweightKg: 80, thresholds: th });
  assert.equal(p.e1rm, 99);
  assert.equal(p.tier, 'gold');
  assert.equal(p.score, strengthScore(99 / 80, th));
  const w = weightForRatio(1.25, 3, 80); // Platinum needs 100 kg 1RM at 80 kg
  assert.ok(Math.abs(epley(w, 3) - 100) < 0.01);
  assert.equal(weightForRatio(1, 1, 80), 80);
});

test('muscle map: a muscle takes the best tier of the ranked lifts that train it, others stay unranked', () => {
  const ex = [
    { name: 'Bankdrücken', standardId: 'bench', score: 495, tierIndex: 3 },
    { name: 'Kniebeuge', standardId: 'squat', score: 250, tierIndex: 1 },
    { name: 'Kabelcurls', standardId: null, score: null, tierIndex: null },
  ];
  const m = Object.fromEntries(muscleRanks(ex).map((x) => [x.id, x]));
  assert.equal(m.chest.tier, 'gold');
  assert.equal(m.triceps.tier, 'gold');
  assert.equal(m.quads.tier, 'bronze');
  assert.equal(m.glutes.tier, 'bronze');
  assert.equal(m.biceps.tier, null, 'curls have no standard, so biceps are not ranked');
  assert.equal(m.hamstrings.tier, null);
});

test('#/progress shows the muscle map and a "try a heavier set" slider that previews score and tier', async () => {
  await loadFigure('male');
  const a = app();
  onboard(a.profile);
  benchDay(a.training);
  a.training.logSet(0, 0, { weightKg: 90, reps: 3 }); // Gold, 495
  const root = a.mount();
  assert.match(root.textContent, /Muscle map/);
  assert.ok(root.querySelector('.ranks-muscles__figure').getAttribute('aria-label').includes('Chest Gold'));
  const art = root.querySelector('.ranks-muscles__figure').innerHTML;
  assert.match(art, /class="mm-muscle ranks-tier--gold is-ranked" data-muscle="chest"/, 'chest painted in its tier');
  assert.match(art, /class="mm-muscle" data-muscle="quads"/, 'untrained quads stay grey');
  assert.doesNotMatch(art, /<script|style=|href/);
  assert.doesNotMatch(art, /id="fq-f-/, 'male profile shows the male figure');
  const range = root.querySelector('.ranks-try__range');
  assert.ok(range, 'slider on a ranked lift');
  assert.equal(range.value, '90');
  assert.match(root.querySelector('.ranks-try').textContent, /90 kg × 3/);
  assert.match(root.querySelector('.ranks-try').textContent, /Platinum at 91 kg × 3/);
  range.value = '95';
  range.fire('input');
  const box = root.querySelector('.ranks-try');
  assert.match(box.textContent, /95 kg × 3/);
  assert.match(box.textContent, /Platinum unlocked/);
  assert.match(box.className, /ranks-tier--platinum/);
  assert.match(range.getAttribute('aria-valuetext'), /score \d+, Platinum/);
  assert.match(root.querySelector('.ranks-best').textContent, /99 kg/, 'the preview logs nothing');
  ranksModule.unmount();
});

test('the rank-up screen shows previous → new tier and the score gain; a tap closes it', () => {
  const a = app();
  onboard(a.profile);
  benchDay(a.training);
  a.training.logSet(0, 0, { weightKg: 90, reps: 3 }); // Gold
  a.fx.querySelectorAll('.ranks-rankup').forEach((el) => el.remove());
  a.training.logSet(0, 1, { weightKg: 100, reps: 3 }); // 110 kg / 80 = 1.375 → Platinum
  const el = a.fx.querySelector('.ranks-rankup');
  assert.ok(el);
  assert.match(el.textContent, /Gold→Platinum/);
  assert.match(el.textContent, /\+\d+/);
  assert.match(el.textContent, /Tap to continue/);
  el.click();
  assert.equal(a.fx.querySelectorAll('.ranks-rankup').length, 0);
});

test('the muscle map shows the female figure for a female profile and switches with the profile', async () => {
  await Promise.all([loadFigure('male'), loadFigure('female')]);
  const a = app();
  onboard(a.profile, 'female', 60);
  benchDay(a.training);
  a.training.logSet(0, 0, { weightKg: 40, reps: 5 });
  let root = a.mount();
  let fig = root.querySelector('.ranks-muscles__figure');
  assert.match(fig.innerHTML, /id="fq-f-/, 'female figure');
  assert.match(fig.getAttribute('aria-label'), /female figure/);
  assert.match(fig.innerHTML, /class="mm-muscle ranks-tier--[a-z]+ is-ranked" data-muscle="chest"/);
  ranksModule.unmount();
  a.profile.save({ ...a.profile.get(), sex: 'male' });
  root = a.mount();
  fig = root.querySelector('.ranks-muscles__figure');
  assert.doesNotMatch(fig.innerHTML, /id="fq-f-/, 'male figure after switching');
  assert.match(fig.getAttribute('aria-label'), /male figure/);
  ranksModule.unmount();
});

test('#/progress shows pull-ups with added weight and dumbbell lifts per dumbbell; the slider moves the added weight', () => {
  const a = app();
  onboard(a.profile);
  const plan = a.training.savePlan({ name: 'Mix', days: [{ name: 'A', exercises: [
    { name: 'Klimmzüge', sets: 2, reps: 8, restSec: 0 }, { name: 'Dumbbell bench press', sets: 1, reps: 8, restSec: 0 }] }] });
  a.training.startWorkout(plan.id, plan.days[0].id);
  a.training.logSet(0, 0, { weightKg: 0, reps: 9 });
  let root = a.mount();
  assert.match(root.textContent, /Estimated 1-rep max incl\. bodyweight/);
  assert.match(root.textContent, /Best set bodyweight × 9/);
  assert.match(root.textContent, /\+16 kg to Platinum \(1RM 120 kg\)/);
  assert.match(root.querySelector('.ranks-try').textContent, /bodyweight × 9/);
  assert.match(root.querySelector('.ranks-try').textContent, /Platinum at \+12\.5 kg × 9/);
  const range = root.querySelector('.ranks-try__range');
  range.value = '12.5';
  range.fire('input');
  assert.match(root.querySelector('.ranks-try').textContent, /Platinum unlocked: lift \+12\.5 kg/);
  ranksModule.unmount();
  a.training.logSet(0, 1, { weightKg: 20, reps: 8 });
  a.training.logSet(1, 0, { weightKg: 30, reps: 8 });
  root = a.mount();
  assert.match(root.textContent, /Best set \+20 kg × 8/);
  assert.match(root.textContent, /Estimated 1-rep max per dumbbell/);
  assert.match(root.querySelector('.ranks-muscles__figure').getAttribute('aria-label'), /Biceps Platinum/);
  assert.doesNotMatch(root.textContent, /null|undefined|NaN/);
  ranksModule.unmount();
});
