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
 * Personal records reached by `set`.
 * history: one array of sets per earlier finished session of this exercise;
 * current: sets of this exercise already done in the running workout.
 * Without an earlier session there is no baseline and therefore no PR.
 * baseKg: see e1rm. One value for all sets, so gaining bodyweight alone is never a record.
 */
export function detectPRs({ history, current, set, baseKg = 0 }) {
  const past = history.filter((sets) => sets.length);
  if (!past.length) return [];
  const all = [...past.flat(), ...current];
  const prs = [];
  const add = (kind, value, previous, unit) => prs.push({ kind, value, previous, unit });

  const bestWeight = max(all.map((s) => s.weightKg));
  if (set.weightKg > bestWeight + EPS) add('weight', set.weightKg, bestWeight, 'kg');

  const est = e1rm(set.weightKg, set.reps, baseKg);
  const bestEst = max(all.map((s) => e1rm(s.weightKg, s.reps, baseKg)));
  if (bestEst > 0 && est > bestEst + EPS) add('e1rm', est, bestEst, 'kg');

  const comparable = all.filter((s) => s.weightKg >= set.weightKg - EPS);
  const bestReps = max(comparable.map((s) => s.reps));
  if (comparable.length && set.reps > bestReps) add('reps', set.reps, bestReps, 'reps');

  const bestVolume = max(past.map(volumeOf));
  const before = volumeOf(current);
  const after = volumeOf([...current, set]);
  if (bestVolume > 0 && before <= bestVolume + EPS && after > bestVolume + EPS) add('volume', after, bestVolume, 'kg');
  return prs;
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
      if (!int(ex.restSec, 0)) errors.push(`${label}: rest must be 0 seconds or more.`);
    }
  });
  return errors;
}
