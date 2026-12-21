// Pure training logic (no DOM, no storage). Owner: Training Developer. Weights are always kg here.
import { exerciseIdFor, exerciseKey } from '../../core/exercises.js';

const EPS = 0.01;
const LB_PER_KG = 2.2046226218;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export const toDisplayWeight = (kg, units) => round(units === 'lb' ? kg * LB_PER_KG : kg);
export const fromDisplayWeight = (v, units) => (units === 'lb' ? round(v / LB_PER_KG, 3) : v);

/** Exercises are identified by name, so history is shared across plans and days (all names of one exercise: exerciseKey). */
export { exerciseIdFor };

/** History key of a stored or planned exercise ({ name, exerciseId }). */
export const keyOf = (ex) => (ex.name ? exerciseKey(ex.name) : ex.exerciseId);

/** Estimated one-rep max (Epley). baseKg = bodyweight for pull-ups and dips, where weightKg is only the added weight. */
export const e1rm = (weightKg, reps, baseKg = 0) => round(reps <= 1 ? weightKg + baseKg : (weightKg + baseKg) * (1 + reps / 30));

export const volumeOf = (sets) => round(sets.reduce((sum, s) => sum + s.weightKg * s.reps, 0));

const max = (list) => list.reduce((m, n) => Math.max(m, n), 0);

/**
 * Strength records of `sets` (one exercise in one workout) against `past` (all its sets of earlier workouts). The only
 * calculation of records: chips in the running workout, history and summary all use it.
 * Without an earlier session there is no baseline and therefore no record. Does not depend on the order of the sets.
 *   weight: heavier than ever · e1rm: higher estimated 1RM than ever (each: the best set only)
 *   reps:   more reps than ever with the heaviest weight lifted before. Many reps with a lighter weight (warm-up) are no
 *           strength record; real progress there shows in the estimated 1RM. A heavier weight is a weight record.
 * Returns [{ kind, value, previous, unit, weightKg, index }], index = position in `sets` of the set that holds the record.
 * baseKg: see e1rm. One value for all sets, so gaining bodyweight alone is never a record.
 */
export function strengthRecords({ past, sets, baseKg = 0 }) {
  if (!past.length || !sets.length) return [];
  const records = [];
  const add = (kind, index, value, previous, unit) => records.push({ kind, value, previous, unit, weightKg: sets[index].weightKg, index });
  const best = (value) => sets.reduce((b, s, i) => (value(s) > value(sets[b]) + EPS ? i : b), 0);

  const heaviest = best((s) => s.weightKg);
  const pastWeight = max(past.map((s) => s.weightKg));
  if (sets[heaviest].weightKg > pastWeight + EPS) add('weight', heaviest, sets[heaviest].weightKg, pastWeight, 'kg');

  const est = (s) => e1rm(s.weightKg, s.reps, baseKg);
  const strongest = best(est);
  const pastEst = max(past.map(est));
  if (pastEst > 0 && est(sets[strongest]) > pastEst + EPS) add('e1rm', strongest, est(sets[strongest]), pastEst, 'kg');

  const atHeaviest = (s) => Math.abs(s.weightKg - pastWeight) <= EPS;
  const most = best((s) => (atHeaviest(s) ? s.reps : 0));
  const pastReps = max(past.filter(atHeaviest).map((s) => s.reps));
  if (atHeaviest(sets[most]) && sets[most].reps > pastReps) add('reps', most, sets[most].reps, pastReps, 'reps');
  return records;
}

/**
 * Personal records reached by `set`: the strength records it holds now, and session volume.
 * history: one array of sets per earlier finished session of this exercise;
 * current: sets of this exercise already done in the running workout.
 */
export function detectPRs({ history, current, set, baseKg = 0 }) {
  const past = history.filter((sets) => sets.length);
  if (!past.length) return [];
  const prs = strengthRecords({ past: past.flat(), sets: [...current, set], baseKg })
    .filter((r) => r.index === current.length)
    .map(({ index: _index, weightKg, ...pr }) => (pr.kind === 'reps' ? { ...pr, weightKg } : pr));
  const bestVolume = max(past.map(volumeOf));
  const before = volumeOf(current);
  const after = volumeOf([...current, set]);
  if (bestVolume > 0 && before <= bestVolume + EPS && after > bestVolume + EPS) prs.push({ kind: 'volume', value: after, previous: bestVolume, unit: 'kg' });
  return prs;
}

/** Strength records of every finished workout: Map id → [{ exerciseId, exerciseName, kind, … }], in one pass over the history. */
export function recordsByWorkout(workouts, baseOf = () => 0) {
  const seen = new Map(); // exercise key → its different earlier sets
  const out = new Map();
  for (const w of chronological(workouts)) {
    out.set(w.id, w.exercises.flatMap((ex) => strengthRecords({ past: [...(seen.get(keyOf(ex))?.values() ?? [])], sets: ex.sets, baseKg: baseOf(ex, w) })
      .map(({ index: _index, ...r }) => ({ exerciseId: ex.exerciseId, exerciseName: ex.name, ...r }))));
    for (const ex of w.exercises) {
      const key = keyOf(ex);
      if (!seen.has(key)) seen.set(key, new Map());
      for (const set of ex.sets) seen.get(key).set(`${set.weightKg}|${set.reps}`, set);
    }
  }
  return out;
}

const chronological = (workouts) => [...workouts].sort((a, b) => a.startedAt - b.startedAt);

/** One entry per finished workout that contains the exercise (key = keyOf), oldest first. */
export function sessionsOf(workouts, key) {
  return chronological(workouts).flatMap((w) => {
    const sets = w.exercises.filter((e) => keyOf(e) === key).flatMap((e) => e.sets);
    return sets.length ? [{ workout: w, sets }] : [];
  });
}

export function previousSets(workouts, key) {
  const last = sessionsOf(workouts, key).at(-1);
  return last ? last.sets.map(({ weightKg, reps }) => ({ weightKg, reps })) : [];
}

/** Chart data: best weight / reps / e1rm and total volume per session. baseOn(date) = baseKg of e1rm on that day. */
export function exerciseSeries(workouts, key, baseOn = () => 0) {
  return sessionsOf(workouts, key).map(({ workout, sets }) => ({
    startedAt: workout.startedAt,
    date: workout.date,
    weight: max(sets.map((s) => s.weightKg)),
    reps: max(sets.map((s) => s.reps)),
    e1rm: max(sets.map((s) => e1rm(s.weightKg, s.reps, baseOn(workout.date)))),
    volume: volumeOf(sets),
  }));
}

/** Target reps of a planned exercise as text: "8" or "8–12". */
export const repsText = (reps, repsMax) => (repsMax > reps ? `${reps}–${repsMax}` : String(reps));

/** Human-readable problems of a plan draft; empty list = can be saved. */
export function validatePlan(plan) {
  const errors = [];
  const blank = (v) => !String(v ?? '').trim();
  const int = (v, min) => Number.isInteger(v) && v >= min;
  if (blank(plan.name)) errors.push('Give the plan a name.');
  if (!plan.days?.length) errors.push('Add at least one day.');
  (plan.days ?? []).forEach((day, i) => {
    const label = blank(day.name) ? `Day ${i + 1}` : day.name.trim();
    if (blank(day.name)) errors.push(`${label}: name is missing.`);
    if (!day.exercises?.length) errors.push(`${label}: add at least one exercise.`);
    const seen = new Set();
    for (const ex of day.exercises ?? []) {
      if (blank(ex.name)) { errors.push(`${label}: every exercise needs a name.`); continue; }
      const id = exerciseIdFor(ex.name);
      if (seen.has(id)) errors.push(`${label}: "${ex.name.trim()}" is listed twice.`);
      seen.add(id);
      if (!int(ex.sets, 1) || ex.sets > 20) errors.push(`${label}: ${ex.name.trim()} needs 1–20 sets.`);
      if (!int(ex.reps, 1)) errors.push(`${label}: ${ex.name.trim()} needs at least 1 rep.`);
      else if (ex.repsMax != null && !int(ex.repsMax, ex.reps)) errors.push(`${label}: ${ex.name.trim()}: “Reps up to” must be higher than Reps, or empty.`);
      if (!int(ex.restSec, 0)) errors.push(`${label}: rest must be 0 seconds or more.`);
    }
  });
  return errors;
}
