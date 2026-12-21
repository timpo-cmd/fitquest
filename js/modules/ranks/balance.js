// Ranks: which muscle groups are clearly behind the others, and exercises for them (pure, no DOM). Owner: Rank Developer.
// Information only: rank, score and muscle map do not use it.
import { EXERCISES, exerciseKey } from '../../core/exercises.js';
import { TIERS } from './logic.js';
import { LIFT_MUSCLES, muscleRanks } from './muscles.js';

export const MIN_MUSCLES = 4;
export const MIN_LIFTS = 3; // one deadlift alone ranks four muscle groups, all the same
const MAX_SHOWN = 3;
const RANKS_BEHIND = 2;
const LEVELS_BEHIND = 1.5; // rank + progress to the next one: two ranks that only just differ do not count
const SUGGESTIONS = 3;

/**
 * exercises: list of a computeRanks() view. Returns { enough, lagging, missing }:
 *   enough   false = too few ranked muscle groups or lifts to compare
 *   lagging  [{ id, label, tier, typicalTier }], at most 3, furthest behind first. typicalTier = the median rank of the others.
 *   missing  [{ id, label }] muscle groups no ranked lift trains yet; they are not weak, there is just nothing to compare
 */
export function muscleBalance(exercises) {
  const ranked = exercises.filter((e) => e.standardId && e.score != null);
  const levelOf = (id) => Math.max(...ranked.filter((e) => (LIFT_MUSCLES[e.standardId] ?? []).includes(id)).map((e) => e.tierIndex + e.progress));
  const all = muscleRanks(exercises);
  const measured = all.filter((m) => m.tier).map((m) => ({ ...m, level: levelOf(m.id) }));
  const missing = all.filter((m) => !m.tier).map(({ id, label }) => ({ id, label }));
  if (measured.length < MIN_MUSCLES || new Set(ranked.map((e) => e.standardId)).size < MIN_LIFTS) return { enough: false, lagging: [], missing };
  const lagging = measured.map((m) => {
    const others = measured.filter((o) => o !== m).sort((a, b) => a.level - b.level);
    return { m, typical: others[Math.floor((others.length - 1) / 2)] };
  })
    .filter(({ m, typical }) => typical.tierIndex - m.tierIndex >= RANKS_BEHIND && typical.level - m.level >= LEVELS_BEHIND)
    .sort((a, b) => a.m.level - b.m.level)
    .slice(0, MAX_SHOWN)
    .map(({ m, typical }) => ({ id: m.id, label: m.label, tier: m.tier, typicalTier: TIERS[typical.tierIndex].id }));
  return { enough: true, lagging, missing };
}

/**
 * 2–3 library exercises for a muscle: [{ name, ranked, exerciseId | null }], exerciseId = key of its detail page if it was
 * logged already. First ranked lifts with this muscle as the main one. If there is none (triceps, traps, lower back), one
 * ranked lift that trains it along, because only a ranked lift can move the rank. Then unranked ones for this muscle.
 * Lifts that share a standard (Deadlift, Sumo deadlift) count as one; the one already logged is preferred.
 */
export function suggestExercises(muscleId, exercises) {
  const logged = new Set(exercises.map((e) => exerciseKey(e.name)));
  const byStandard = (list) => {
    const out = new Map();
    for (const e of list) if (!out.has(e.standard) || (logged.has(e.id) && !logged.has(out.get(e.standard).id))) out.set(e.standard, e);
    return [...out.values()];
  };
  const main = EXERCISES.filter((e) => e.muscles[0] === muscleId);
  const along = EXERCISES.filter((e) => e.standard && e.muscles.indexOf(muscleId) > 0);
  const best = byStandard(main.filter((e) => e.standard));
  return [...(best.length ? best : byStandard(along).slice(0, 1)), ...main.filter((e) => !e.standard)].slice(0, SUGGESTIONS)
    .map((e) => ({ name: e.name, ranked: !!e.standard, exerciseId: logged.has(e.id) ? e.id : null }));
}
