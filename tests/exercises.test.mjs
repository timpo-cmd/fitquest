// Exercise library: names → entry, tolerant matching, search. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXERCISES, MUSCLE_LABELS, exerciseIdFor, exerciseKey, matchExercise, muscleText, searchExercises } from '../js/core/exercises.js';
import { STANDARDS } from '../js/modules/ranks/standards.js';
import { LIFT_MUSCLES, MUSCLES } from '../js/modules/ranks/muscles.js';

const nameOf = (typed) => matchExercise(typed)?.name ?? null;
const found = (query, own) => searchExercises(query, own).map((r) => r.name);

test('every library name and alias finds exactly its own entry', () => {
  for (const e of EXERCISES) for (const n of [e.name, ...e.aliases]) assert.equal(nameOf(n.replace(/^=/, '')), e.name, n);
  assert.equal(new Set(EXERCISES.map((e) => e.id)).size, EXERCISES.length, 'ids are unique');
});

test('entries are complete: known muscles, existing standards, one muscle list per standard', () => {
  assert.ok(EXERCISES.length >= 70);
  for (const e of EXERCISES) {
    assert.equal(e.id, exerciseIdFor(e.name));
    assert.ok(e.muscles.length && e.muscles.every((m) => MUSCLE_LABELS[m]), e.name);
    if (e.standard) {
      assert.ok(STANDARDS[e.standard], e.name);
      assert.deepEqual(e.muscles, LIFT_MUSCLES[e.standard], e.name);
      assert.ok(e.muscles.every((m) => MUSCLES.some((x) => x.id === m)), `${e.name} is drawn in the muscle map`);
    }
  }
  for (const id of Object.keys(STANDARDS)) assert.ok(EXERCISES.some((e) => e.standard === id), id);
});

test('free text of old plans is assigned to the library, in German and English', () => {
  const cases = {
    'Dumbbell bench press': ['KH Bankdrücken', 'KH-Bankdrücken', 'KHBankdrücken', 'Kurzhantelbankdrücken', 'Bankdrücken mit Kurzhanteln', 'DB Bench', 'Bankdrücken (KH)', 'dumbell bench press'],
    'Pull-up': ['Klimmzüge', 'Klimmzuege', 'klimmzug', 'Pull ups', 'Pullups', 'Weighted Pull-Ups', 'Klimmzüge mit Zusatzgewicht'],
    'Chin-up': ['Chinups', 'Klimmzüge Untergriff'],
    Dip: ['Dips', 'Weighted dips', 'Barrenstütz', 'Dips mit Zusatzgewicht'],
    'Barbell curl': ['Curls', 'Bizepscurls', 'Bizeps-Curls', 'Bizeps Curls Langhantel', 'LH Curls', 'Bicep curl', 'Langhantelcurls'],
    'EZ-bar curl': ['SZ-Curls', 'Curls SZ', 'SZ Stange Curls'],
    'Dumbbell curl': ['KH Curls', 'Kurzhantelcurls', 'Bizepscurls Kurzhantel', 'DB Curls'],
    'Leg curl': ['Beinbeuger', 'Beinbeuger liegend', 'Leg Curls', 'Hamstring curls', 'Beinbeugr'],
    'Leg extension': ['Beinstrecker', 'Beinstrecker Maschine'],
    'Cable curl': ['Kabelcurls', 'Bizeps Curls am Kabel', 'Curls am Kabelzug'],
    'Hammer curl': ['Hammercurls', 'KH Hammercurls'],
    'Bench press': ['Bankdrücken', 'Bankdruecken', 'bench pres', 'Langhantel Bankdrücken'],
  };
  for (const [name, typed] of Object.entries(cases)) for (const t of typed) assert.equal(nameOf(t), name, t);
});

test('no match rather than a wrong one', () => {
  for (const t of ['', '  ', '***', 'Kurzhantel', 'Dumbbell deadlift', 'Smith machine squat', 'Bankdrücken Multipresse', 'Latrudern', 'Zercher Squat',
    'Sissy Squat', 'Kettlebell Swing', 'Rudern', 'Mein Spezialgerät', 'Dips Maschine', 'Negative Klimmzüge', 'Negative pull-ups', 'Burpees', 'Trizepscurls']) {
    assert.equal(nameOf(t), null, t);
  }
  assert.equal(nameOf('French Press'), 'Overhead triceps extension');
  assert.equal(matchExercise('Assisted pull-ups').standard, undefined, 'assisted pull-ups have no rank');
  assert.equal(matchExercise('Klimmzüge mit Band').standard, undefined);
  assert.notEqual(nameOf('Adduktoren'), nameOf('Abduktoren'));
});

test('exerciseKey joins the names of one exercise and keeps own exercises apart', () => {
  assert.equal(exerciseKey('Bankdrücken'), exerciseKey('Bench press'));
  assert.equal(exerciseKey('Bench press'), 'ex-bench-press');
  assert.notEqual(exerciseKey('Bankdrücken'), exerciseKey('KH Bankdrücken'));
  assert.notEqual(exerciseKey('Deadlift'), exerciseKey('Sumo deadlift'), 'own history, same standard');
  assert.equal(exerciseKey('Mein  Gerät'), exerciseIdFor('mein gerät'));
});

test('search finds by English and German name, by muscle and with typos', () => {
  assert.equal(found('bank')[0], 'Bench press');
  assert.ok(found('bank').includes('Dumbbell bench press'));
  assert.equal(found('beinb')[0], 'Leg curl');
  assert.equal(found('KH Bankdrücken')[0], 'Dumbbell bench press');
  assert.equal(found('kh bank')[0], 'Dumbbell bench press', 'short form while typing');
  assert.equal(found('Klimmz')[0], 'Pull-up');
  assert.equal(found('Klimzüge')[0], 'Pull-up', 'typo');
  assert.equal(found('dip')[0], 'Dip');
  assert.ok(['Barbell curl', 'Dumbbell curl', 'Hammer curl', 'Leg curl'].every((n) => found('curl').includes(n)));
  for (const q of ['waden', 'calves']) assert.ok(found(q).includes('Standing calf raise'), q);
  assert.ok(found('rücken').includes('Lat pulldown'));
  assert.deepEqual(found('xyzxyz'), []);
  assert.deepEqual(found('<b>'), found('b'), 'markup is just text');
});

test('without a query: own exercises first, then ranked lifts, then the rest', () => {
  const all = searchExercises('', ['Bankdrücken', 'Mein Gerät', 'mein gerät ', '', 'Sled push']);
  assert.deepEqual(all.slice(0, 2).map((r) => [r.name.toLowerCase(), r.entry]), [['mein gerät', null], ['sled push', null]], 'known names and doubles are left out');
  assert.equal(all.length, EXERCISES.length + 2);
  const firstUnranked = all.findIndex((r) => r.entry && !r.entry.standard);
  assert.ok(all.slice(firstUnranked).every((r) => !r.entry.standard));
  assert.deepEqual(found('gerät', ['Mein Gerät']), ['Mein Gerät']);
  assert.equal(muscleText(matchExercise('Dip')), 'Chest, Triceps, Shoulders');
});
