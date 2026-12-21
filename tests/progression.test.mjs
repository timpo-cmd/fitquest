// Next-set suggestion, rep ranges, strength records and the workout summary. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, type } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import { createProfile, readonlyProfile } from '../js/core/profile.js';
import { weightStep } from '../js/core/exercises.js';
import * as ui from '../js/core/ui.js';
import { recordsByWorkout, strengthRecords, validatePlan } from '../js/modules/training/logic.js';
import { suggestSets } from '../js/modules/training/suggest.js';
import { createTraining } from '../js/modules/training/service.js';
import trainingModule from '../js/modules/training/training.js';
import { createRanks } from '../js/modules/ranks/service.js';
import ranksModule from '../js/modules/ranks/ranks.js';

const S = (text) => text.split(' ').map((t) => { const [w, r] = t.split('x').map(Number); return { weightKg: w, reps: r }; });
const show = (sets) => sets.map((s) => `${s.weightKg}x${s.reps}`).join(' ');
const KG = { size: 2.5, units: 'kg' };
/** suggest(['40x8 40x8 40x8'], { reps: 8 }) → "42.5x8 42.5x8 42.5x8 | reason" */
function suggest(sessions, { sets = 3, reps = 8, repsMax, load, step = KG } = {}) {
  const r = suggestSets({ sessions: sessions.map(S), targetSets: sets, reps, repsMax, load, step });
  return r && `${show(r.sets)} | ${r.reason}`;
}

// ---------- rules ----------
test('all planned sets hit: more weight; otherwise the same weight and one rep more, up to the target', () => {
  assert.equal(suggest(['42.5x8 42.5x8 42.5x9']), '45x8 45x8 45x8 | All sets hit last time');
  assert.equal(suggest(['42.5x8 42.5x7 42.5x6']), '42.5x8 42.5x8 42.5x7 | Same weight, one more rep');
  assert.equal(suggest(['42.5x10 42.5x7 42.5x3']), '42.5x8 42.5x8 42.5x4 | Same weight, one more rep', 'never above the target');
  assert.equal(suggest(['60x8 65x8 70x8']), '62.5x8 67.5x8 72.5x8 | All sets hit last time', 'each set keeps its own weight');
  assert.equal(suggest(['40x8 40x8 40x8 40x3']), '42.5x8 42.5x8 42.5x8 | All sets hit last time', 'extra sets do not count');
});

test('no earlier data: no suggestion', () => {
  assert.equal(suggest([]), null);
  assert.equal(suggest([]), null);
});

test('fewer sets than planned last time: never more weight', () => {
  assert.equal(suggest(['40x8 40x8']), '40x8 40x8 40x8 | Not all 3 sets done last time');
  assert.equal(suggest(['40x12']), '40x8 40x8 40x8 | Not all 3 sets done last time');
});

test('twice well below the target at the same weight: about 10 % less, rounded to the step, never below 0', () => {
  const bad = '50x6 50x6 50x8'; // 2 of 3 sets miss 2 reps
  assert.equal(suggest([bad, bad]), '45x8 45x8 45x8 | Well below target twice');
  assert.equal(suggest(['50x6 50x7 50x8', bad]), '50x7 50x7 50x8 | Same weight, one more rep', 'only once');
  assert.equal(suggest(['50x7 50x7 50x7', '50x7 50x7 50x7']), '50x8 50x8 50x8 | Same weight, one more rep', 'one rep short is not well below');
  assert.equal(suggest(['47.5x5 47.5x5 47.5x5', bad]), '50x7 50x7 50x8 | Same weight, one more rep', 'another weight');
  assert.equal(suggest([bad, '50x8 50x8 50x8', bad]), '50x7 50x7 50x8 | Same weight, one more rep', 'not in a row');
  assert.equal(suggest(['50x6 50x8', '50x6 50x8'], { sets: 2 }), '45x8 45x8 | Well below target twice', 'exactly half of the sets');
  assert.equal(suggest(['42.5x5 42.5x5', '42.5x5 42.5x5'], { sets: 2 }), '37.5x8 37.5x8 | Well below target twice');
  assert.equal(suggest(['10x5', '10x5'], { sets: 1 }), '7.5x8 | Well below target twice', 'at least one step');
  assert.equal(suggest(['2.5x3', '2.5x3'], { sets: 1, load: 'bodyweight' }), '0x8 | Well below target twice');
  assert.equal(suggest(['2.5x3', '2.5x3'], { sets: 1 }), '2.5x4 | Same weight, one more rep', 'a bar cannot weigh nothing');
});

test('rep range 8–12: more weight only when all sets reach 12, then from 8 again', () => {
  const range = { repsMax: 12 };
  assert.equal(suggest(['40x10 40x9 40x8'], range), '40x11 40x10 40x9 | Same weight, one more rep');
  assert.equal(suggest(['40x12 40x12 40x11'], range), '40x12 40x12 40x12 | Same weight, one more rep');
  assert.equal(suggest(['40x12 40x12 40x12'], range), '42.5x8 42.5x8 42.5x8 | All sets hit last time');
  assert.equal(suggest(['40x8 40x8 40x8', '40x8 40x8 40x8'], range), '40x9 40x9 40x9 | Same weight, one more rep', 'inside the range is not below the target');
  assert.equal(suggest(['40x6 40x6 40x6', '40x6 40x6 40x6'], range), '35x8 35x8 35x8 | Well below target twice');
});

test('steps: 2.5 kg, 2 kg per dumbbell, 5 kg for big leg lifts; 5 and 10 lb', () => {
  const steps = (units) => ['Bankdrücken', 'KH Bankdrücken', 'Kniebeuge', 'Kreuzheben', 'Leg press', 'Leg curl', 'Mein Gerät'].map((n) => weightStep(n, units));
  assert.deepEqual(steps('kg'), [2.5, 2, 5, 5, 5, 2.5, 2.5]);
  assert.deepEqual(steps('lb'), [5, 5, 10, 10, 10, 5, 5]);
  const lb = { size: 5, units: 'lb' };
  assert.equal(suggest(['45.359x8'], { sets: 1, step: lb }), '47.627x8 | All sets hit last time', '100 → 105 lb');
  assert.equal(suggest(['42.5x8'], { sets: 1, step: lb }), '45.359x8 | All sets hit last time', '93.7 lb → 100 lb');
  assert.equal(suggest(['45.359x5', '45.359x5'], { sets: 1, step: lb }), '40.823x8 | Well below target twice', '100 → 90 lb');
  assert.equal(suggest(['45.359x8'], { sets: 1 }), '47.5x8 | All sets hit last time', 'typed in lb, now kg');
});

test('pull-ups: first more reps, then added weight; push-ups only get more reps', () => {
  const bw = { load: 'bodyweight' };
  assert.equal(suggest(['0x6 0x5 0x5'], bw), '0x7 0x6 0x6 | One more rep than last time');
  assert.equal(suggest(['0x8 0x8 0x8'], bw), '2.5x8 2.5x8 2.5x8 | All sets hit last time');
  assert.equal(suggest(['10x8 10x8 10x8'], bw), '12.5x8 12.5x8 12.5x8 | All sets hit last time');
  assert.equal(suggest(['10x8 0x8 0x8'], bw), '12.5x8 0x8 0x8 | All sets hit last time');
  assert.equal(suggest(['0x4 0x4 0x4', '0x4 0x4 0x4'], bw), '0x5 0x5 0x5 | One more rep than last time', 'nothing to take off');
  assert.equal(suggest(['0x20 0x20 0x20'], { reps: 20 }), '0x21 0x21 0x21 | All sets hit last time');
});

// ---------- records ----------
const rec = (past, sets, baseKg) => strengthRecords({ past: S(past), sets: S(sets), baseKg }).map((r) => `${r.kind} ${r.value} (${r.previous}) @${r.weightKg} #${r.index}`);

test('most reps counts only at the same or a higher weight than before', () => {
  assert.deepEqual(rec('60x8', '20x20'), [], '20 reps with a light weight are no strength record');
  assert.deepEqual(rec('20x12 60x8', '20x20'), [], 'also if light warm-up sets were logged before');
  assert.deepEqual(rec('20x12 60x8', '20x20 60x9').filter((r) => r.startsWith('reps')), ['reps 9 (8) @60 #1']);
  assert.deepEqual(rec('40x8 60x5', '50x6'), []);
  assert.deepEqual(rec('100x3 80x8', '80x9'), [], 'lighter than the heaviest, and the estimated 1RM is not higher');
  assert.deepEqual(rec('100x3 80x8', '80x12').map((r) => r.split(' ')[0]), ['e1rm'], 'real progress shows in the estimated 1RM');
  assert.deepEqual(rec('60x8', '62.5x8').map((r) => r.split(' ')[0]), ['weight', 'e1rm']);
});

test('records do not depend on the order of the sets and name only the best of each kind', () => {
  const names = (sets) => rec('40x8', sets).map((r) => r.replace(/ #\d/, '')).sort();
  assert.deepEqual(names('42.5x8 45x6 40x10'), names('40x10 45x6 42.5x8'));
  assert.deepEqual(names('42.5x8 45x8'), ['e1rm 57 (50.67) @45', 'weight 45 (40) @45']);
});

// ---------- a device with training, ranks and both modules ----------
function device({ units = 'kg', bodyweight = 80 } = {}) {
  const document = installDom();
  document.documentElement.dataset.reducedMotion = 'false';
  let t = Date.parse('2026-12-01T10:00:00');
  const now = () => (t += 1000);
  const store = createStore({ backend: memoryBackend(), now });
  const bus = createBus({ store, now });
  const profile = createProfile({ store, bus, today: () => '2026-12-01' });
  if (bodyweight) {
    profile.logBodyweight(bodyweight, { date: '2026-01-01' });
    profile.save({ sex: 'male', age: 30, heightCm: 180, activity: 'moderate', goal: 'maintain', weeklyPaceKg: 0, completedAt: 1 });
  }
  const db = (module) => ({ doc: (n, o) => store.doc(module, n, o), collection: (n, o) => store.collection(module, n, o) });
  const svc = createTraining({ db: db('training'), bus, now, bodyweightOn: (d) => profile.bodyweightOn(d) });
  const base = { ui, bus, profile: readonlyProfile(profile), slots: { fx: document.getElementById('fx') }, settings: { get: () => ({ units }), motionAllowed: ui.motionAllowed } };
  const went = [];
  const ranksCtx = { ...base, db: db('ranks'), navigate() {} };
  const ctx = { ...base, db: db('training'), navigate: (p, o) => went.push(o?.replace ? `replace ${p}` : p), back: (p) => went.push(`back ${p}`),
    workoutSummary: (info) => [ranksModule.workoutSummary(ranksCtx, info)].filter(Boolean) };
  ranksModule.init(ranksCtx);
  trainingModule.init(ctx);
  const open = (...params) => { const root = document.createElement('section'); trainingModule.mount(root, { ...ctx, params }); return root; };
  const plan = (name, exercises) => svc.savePlan({ name, days: [{ name: 'A', exercises: exercises.map((e) => ({ sets: 2, reps: 8, restSec: 0, ...e })) }] });
  const start = (p) => svc.startWorkout(p.id, p.days[0].id);
  /** run(plan, ['40x8 40x8', …]) = a finished workout, one text per exercise */
  const run = (p, ...sets) => {
    start(p);
    sets.forEach((text, e) => text && S(text).forEach((set, i) => { if (svc.active().exercises[e].sets.length <= i) svc.addSet(e); svc.logSet(e, i, set); }));
    t += 864e5;
    return svc.finishWorkout();
  };
  return { document, store, bus, profile, db, svc, ctx, went, open, plan, start, run };
}
const open = (d) => d.svc.active().exercises[0].sets.map((s) => `${s.weightKg}x${s.reps}${s.done ? '!' : ''}`).join(' ');
const box = (root) => root.querySelector('.training-suggest')?.textContent ?? null;
const input = (root, label) => root.querySelectorAll('input').find((i) => i.getAttribute('aria-label') === label);

// ---------- suggestion in the workout ----------
test('the workout shows today, last time and the reason; no box the first time; Previous stays', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken' }]);
  d.start(p);
  assert.equal(box(d.open('workout')), null);
  d.svc.discardWorkout();
  d.run(p, '42.5x8 42.5x8');
  d.start(p);
  const root = d.open('workout');
  assert.equal(box(root), 'Today 45 kg × 8Last time 42.5 kg × 8All sets hit last timeUse');
  assert.equal(root.querySelectorAll('.training-set__prev')[0].textContent, '42.5 × 8');
  trainingModule.unmount();
});

test('"Use" fills only open sets: checked sets, typed values and a tapped "Previous" stay, also after a reload', async () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken', sets: 4 }]);
  d.run(p, '42.5x8 42.5x8 42.5x8 42.5x8');
  d.start(p);
  let root = d.open('workout');
  d.svc.logSet(0, 0, { weightKg: 42.5, reps: 8 });
  root = d.open('workout');
  await type(input(root, 'Bankdrücken set 2 reps'), '9');
  await root.querySelectorAll('button').find((b) => b.getAttribute('aria-label')?.startsWith('Use last time for Bankdrücken set 3')).click();
  root = d.open('workout'); // reload
  await byText(root, 'button', 'Use').click();
  assert.equal(open(d), '42.5x8! 42.5x9 42.5x8 45x8');
  assert.equal(byText(root, 'button', 'Use'), undefined, 'nothing left to fill');
  assert.ok(box(root).startsWith('Today 45 kg × 8'), 'the text stays');
  trainingModule.unmount();
});

test('a workout started before this version: values that differ from the filled-in ones count as typed', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken', sets: 3 }]);
  d.run(p, '40x8 40x8 40x8');
  d.start(p);
  const doc = d.db('training').doc('activeWorkout', { local: true });
  const old = doc.get();
  delete old.tracksTyped;
  old.exercises[0].sets[1].weightKg = 41;
  doc.set(old);
  assert.equal(d.svc.applySuggestion(0, d.svc.suggestion(0).sets), 2);
  assert.equal(open(d), '42.5x8 41x8 42.5x8');
});

test('heavy and light day: only workouts with the same target count, with the date when it is not "Previous"', () => {
  const d = device();
  const heavy = d.plan('Heavy', [{ name: 'Bench press', reps: 5 }]);
  const light = d.plan('Light', [{ name: 'Bankdrücken', reps: 12 }]);
  d.run(light, '40x12 40x12');
  d.run(heavy, '80x5 80x5');
  d.start(light);
  const s = d.svc.suggestion(0);
  assert.deepEqual([show(s.sets), s.date], ['42.5x12 42.5x12', '2026-12-01']);
  assert.match(box(d.open('workout')), /On Tue,? 1 Dec 40 kg × 12/);
  trainingModule.unmount();
  d.svc.discardWorkout();
  const fresh = d.plan('New', [{ name: 'Bench', reps: 3 }]);
  d.start(fresh);
  assert.equal(d.svc.suggestion(0), null, 'no workout with this target yet');
});

test('a deleted set changes the next suggestion; pull-ups show added weight; lb steps', () => {
  const d = device({ units: 'lb' });
  const p = d.plan('P', [{ name: 'Bankdrücken' }, { name: 'Klimmzüge' }]);
  const w = d.run(p, '45.359x8 45.359x8', '0x8 0x8');
  d.start(p);
  const texts = () => d.open('workout').querySelectorAll('.training-suggest').map((b) => b.textContent);
  assert.match(texts()[0], /^Today 105 lb × 8Last time 100 lb × 8/);
  assert.match(texts()[1], /^Today \+5 lb × 8Last time bodyweight × 8/);
  d.svc.deleteSet(w.id, w.exercises[0].exerciseId, 1);
  assert.match(texts()[0], /^Today 100 lb × 8.*Not all 2 sets done last time/);
  trainingModule.unmount();
});

// ---------- plan with a range ----------
test('plan: optional rep range is saved, shown and checked; old plans and drafts stay as they are', async () => {
  const d = device();
  const old = d.plan('Old', [{ name: 'Squat' }]);
  assert.deepEqual(Object.keys(old.days[0].exercises[0]), ['exerciseId', 'name', 'sets', 'reps', 'restSec'], 'no new field');
  const range = d.plan('Range', [{ name: 'Squat', repsMax: 12 }]);
  assert.equal(range.days[0].exercises[0].repsMax, 12);
  assert.match(d.open().textContent, /Squat 2×8–12/);
  d.start(range);
  assert.match(d.open('workout').textContent, /Target 2×8–12/);
  d.svc.discardWorkout();
  const errors = (repsMax) => validatePlan({ name: 'P', days: [{ name: 'A', exercises: [{ name: 'Squat', sets: 3, reps: 8, repsMax, restSec: 0 }] }] });
  assert.deepEqual([errors(undefined), errors(12), errors(8)], [[], [], []]);
  assert.match(errors(6)[0], /Reps up to/);
  assert.match(errors(NaN)[0], /Reps up to/);

  const root = d.open('plan', range.id);
  const field = root.querySelectorAll('.fq-field').find((f) => f.childNodes[0].textContent === 'Reps up to').childNodes[1];
  assert.equal(field.value, '12');
  await type(field, '');
  await byText(root, 'button', 'Save plan').click();
  assert.ok(!('repsMax' in d.svc.plan(range.id).days[0].exercises[0]), 'empty = fixed number again');
  trainingModule.unmount();
});

// ---------- summary ----------
test('summary: score before and after, new rank, records with their weight; the same after a reload', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken' }, { name: 'Klimmzüge' }, { name: 'Mein Gerät' }]);
  d.run(p, '60x8 60x8', '0x8', '40x8');
  const w = d.run(p, '80x8 60x10', '10x8', '40x10');
  const text = d.open('finished', w.id).textContent;
  assert.match(text, /Duration.*2Sets|Duration.*4Sets/s);
  assert.match(text, /Bankdrücken\d{3} → \d{3} \(\+\d+\)Silver→Platinum/);
  assert.match(text, /Klimmzüge\d{3} → \d{3} \(\+\d+\)/);
  assert.match(text, /Heaviest weight: 80 kg \(before 60 kg\)/);
  assert.match(text, /Most reps: 10 reps at 60 kg \(before 8\)/);
  assert.match(text, /Heaviest weight: \+10 kg \(before bodyweight\)/);
  assert.match(text, /Est\. 1RM incl\. bodyweight: 114 kg/);
  assert.match(text, /Mein GerätEst\. 1RM: 53\.33 kg \(before 50\.67 kg\)Most reps: 10 reps at 40 kg/);
  assert.doesNotMatch(text, /volume|XP|undefined|null|NaN|🏆/i);
  assert.equal(d.open('summary', w.id).textContent, text, 'the same from the history');
  trainingModule.unmount();
});

test('summary: first time shows the first score without a gain; nothing better is said neutrally', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Squat' }]);
  const first = d.run(p, '80x5');
  assert.match(d.open('summary', first.id).textContent, /SquatFirst score \d+Silver/);
  const same = d.run(p, '80x5');
  const text = d.open('summary', same.id).textContent;
  assert.match(text, /No new bests in this workout/);
  assert.doesNotMatch(text, /Stronger|records/);
  const noProfile = device({ bodyweight: null });
  const q = noProfile.plan('P', [{ name: 'Squat' }]);
  noProfile.run(q, '80x5');
  const heavier = noProfile.run(q, '90x5');
  assert.match(noProfile.open('summary', heavier.id).textContent, /Heaviest weight: 90 kg/);
  trainingModule.unmount();
});

test('deleting a set, here or in an older workout, corrects the summary, the history and the records', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken' }]);
  const a = d.run(p, '60x8 100x8');
  const b = d.run(p, '70x8 90x8');
  const text = (id) => d.open('summary', id).textContent;
  assert.match(text(b.id), /No new bests/);
  const id = a.exercises[0].exerciseId;
  d.svc.deleteSet(a.id, id, 1); // the 100 kg were a typing error
  assert.match(text(b.id), /Heaviest weight: 90 kg \(before 60 kg\)/);
  assert.match(text(b.id), /\d+ → \d+ \(\+\d+\)/);
  assert.match(d.open('history').textContent, /🏆 2/);
  assert.match(d.open('history', b.id).textContent, /Heaviest weight: 90 kg \(before 60 kg\)/);
  d.svc.deleteSet(b.id, id, 1);
  assert.match(text(b.id), /Heaviest weight: 70 kg \(before 60 kg\)/);
  d.svc.deleteWorkout(b.id);
  assert.equal(trainingModule.redirect({ route: 'training', params: ['summary', b.id] }), 'training/history');
  trainingModule.unmount();
});

test('records shown during the workout and in the summary are always the same (random workouts)', () => {
  let seed = 11;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const d = device();
  const p = d.plan('P', [{ name: 'Bankdrücken', sets: 4 }, { name: 'Dips', sets: 4 }]);
  const plain = (list) => list.map((r) => `${r.exerciseId} ${r.kind} ${r.value} ${r.previous} ${r.weightKg}`).sort();
  let total = 0;
  for (let round = 0; round < 25; round += 1) {
    d.start(p);
    const slots = [0, 1].flatMap((e) => [0, 1, 2, 3].map((i) => [e, i])).sort(() => rnd(3) - 1);
    for (const [e, i] of slots) if (rnd(5)) d.svc.logSet(e, i, { weightKg: (e ? 0 : 40) + rnd(8) * 2.5, reps: 4 + rnd(8) });
    if (!d.svc.active().exercises.some((e) => e.sets.some((s) => s.done))) d.svc.logSet(0, 0, { weightKg: 40, reps: 5 });
    const live = d.svc.activeRecords();
    const chips = d.open('workout').querySelectorAll('.fq-chip').length;
    assert.equal(chips, live.length, 'one chip per record');
    const w = d.svc.finishWorkout();
    assert.deepEqual(plain(d.svc.records().get(w.id)), plain(live));
    total += live.length;
  }
  assert.ok(total > 10);
  trainingModule.unmount();
});

test('Finish leads to the summary in place of the workout; Done, View workout and old addresses never lead back into it', async () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Squat', sets: 1 }]);
  d.start(p);
  d.svc.logSet(0, 0, { weightKg: 80, reps: 5 });
  const id = d.svc.active().workoutId;
  await byText(d.open('workout'), 'button', 'Finish workout').click();
  assert.deepEqual(d.went, [`replace training/finished/${id}`]);
  await byText(d.open('finished', id), 'button', 'Done').click();
  await byText(d.open('finished', id), 'button', 'View workout').click();
  await byText(d.open('history', id), 'button', 'Summary').click();
  await byText(d.open('summary', id), 'button', 'Done').click();
  assert.deepEqual(d.went.slice(1), ['training', `training/history/${id}`, `training/summary/${id}`, `back training/history/${id}`]);
  assert.equal(trainingModule.redirect({ route: 'training', params: ['workout'] }), 'training');
  assert.equal(trainingModule.redirect({ route: 'training', params: ['history', id] }), null);
  d.start(p);
  assert.equal(trainingModule.redirect({ route: 'training', params: ['workout'] }), null, 'a running workout opens');
  trainingModule.unmount();
});

test('the rank-up screen comes once, when the set is checked off, not again with the summary', () => {
  const d = device();
  const p = d.plan('P', [{ name: 'Squat', sets: 1 }]);
  const screens = () => d.ctx.slots.fx.querySelectorAll('.ranks-rankup').length;
  const w = d.run(p, '120x5');
  assert.equal(screens(), 1);
  d.open('finished', w.id);
  d.open('summary', w.id);
  assert.equal(screens(), 1);
  trainingModule.unmount();
});

test('gains and records of 300 workouts are calculated quickly', () => {
  const day = (i) => new Date(Date.UTC(2025, 0, 1) + i * 2 * 864e5).toISOString().slice(0, 10);
  const workouts = Array.from({ length: 300 }, (_, i) => ({ id: `w${i}`, startedAt: i, date: day(i),
    exercises: ['Squat', 'Bankdrücken', 'Dips', 'Mein Gerät'].map((name) => ({ exerciseId: name, name, sets: [0, 1, 2, 3].map((k) => ({ setIndex: k, weightKg: 40 + (i % 50) + k, reps: 5 + (i % 6) })) })) }));
  const t = performance.now();
  assert.equal(recordsByWorkout(workouts).size, 300);
  assert.ok(performance.now() - t < 1000, `${performance.now() - t} ms`);
  const store = createStore({ backend: memoryBackend() });
  const bus = createBus();
  const profile = createProfile({ store, bus });
  const ranks = createRanks({ db: { doc: (n, o) => store.doc('ranks', n, o) }, bus, profile });
  assert.deepEqual(ranks.gainsOf('none', new Set()), []);
});
