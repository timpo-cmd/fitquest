// Suggestion for today's sets (double progression). Pure: no DOM, no storage. Owner: Training Developer.
// Every set is compared with the same set of last time; weights are kg, steps are taken in the unit the user sees.
import { fromDisplayWeight, toDisplayWeight } from './logic.js';

const EPS = 0.01;

/** One step up in the unit on screen. A weight between the plates (e.g. logged in the other unit) goes to the next round one. */
function heavier(kg, { size, units }) {
  const w = toDisplayWeight(kg, units);
  const fine = w / (units === 'lb' ? 1 : 0.25);
  let next = w + size;
  if (Math.abs(fine - Math.round(fine)) > 0.02) {
    next = Math.round(next / size) * size;
    if (next <= w + EPS) next += size;
  }
  return fromDisplayWeight(next, units);
}

/** About 10 % less, rounded to the step, at least one step, never below 0. */
function lighter(kg, { size, units }) {
  const w = toDisplayWeight(kg, units);
  let next = Math.round((w * 0.9) / size) * size;
  if (next >= w - EPS) next = Math.ceil((w - EPS) / size) * size - size;
  return fromDisplayWeight(Math.max(0, next), units);
}

/**
 * sessions: sets [{ weightKg, reps }] of the earlier workouts with the same target, oldest first.
 * reps … repsMax = target of the plan; without repsMax the fixed number. load = see core/exercises.js. step = weightStep().
 * Returns { sets: one { weightKg, reps } per planned set, last: the sets it is based on, reason } or null (first time).
 */
export function suggestSets({ sessions, targetSets, reps, repsMax = null, load = null, step }) {
  const planned = (sets) => sets.slice(0, targetSets);
  const last = planned(sessions.at(-1) ?? []);
  if (!last.length) return null;
  const before = planned(sessions.at(-2) ?? []);
  const goal = repsMax > reps ? repsMax : reps;
  const complete = last.length >= targetSets;
  const top = (sets) => Math.max(...sets.map((s) => s.weightKg));
  const unweighted = top(last) <= EPS;
  const missed = (sets) => sets.length > 0 && sets.filter((s) => s.reps <= reps - 2).length * 2 >= sets.length;
  const build = (fn) => Array.from({ length: targetSets }, (_, i) => fn(last[i] ?? last.at(-1)));
  const result = (sets, reason) => ({ sets, last, reason });

  if (complete && last.every((s) => s.reps >= goal)) {
    // push-ups and the like: nothing to load, so only the reps can grow
    if (unweighted && load !== 'bodyweight') return result(build((s) => ({ weightKg: 0, reps: s.reps + 1 })), 'All sets hit last time');
    // sets without added weight beside weighted ones (pull-ups: +10, then two without) stay without
    return result(build((s) => ({ weightKg: s.weightKg > EPS || unweighted ? heavier(s.weightKg, step) : 0, reps })), 'All sets hit last time');
  }

  if (!unweighted && missed(last) && missed(before) && Math.abs(top(last) - top(before)) <= EPS) {
    const sets = build((s) => ({ weightKg: lighter(s.weightKg, step), reps }));
    if (load === 'bodyweight' || top(sets) > EPS) return result(sets, 'Well below target twice');
  }

  const sets = build((s) => ({ weightKg: s.weightKg, reps: Math.min(goal, s.reps + 1) }));
  if (!complete) return result(sets, `Not all ${targetSets} sets done last time`);
  return result(sets, unweighted ? 'One more rep than last time' : 'Same weight, one more rep');
}
