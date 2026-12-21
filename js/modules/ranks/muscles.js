// Ranks: muscle map data (pure, no DOM). Owner: Rank Developer.
// Each ranked lift trains some muscle groups; a group takes the best tier of the lifts that train it.
// Groups without a ranked lift (abs, calves, forearms …) are not drawn in a tier colour: no strength standard measures them.
import { EXERCISES, MUSCLE_LABELS } from '../../core/exercises.js';
import { TIERS } from './logic.js';

/** The groups drawn in the figure (muscle-art-male.js, muscle-art-female.js). */
export const MUSCLES = ['chest', 'shoulders', 'triceps', 'biceps', 'traps', 'lats', 'lowerback', 'glutes', 'quads', 'hamstrings']
  .map((id) => ({ id, label: MUSCLE_LABELS[id] }));

/** Which muscle groups a standard lift trains (main movers only), from the exercise library. */
export const LIFT_MUSCLES = Object.fromEntries(EXERCISES.filter((e) => e.standard).map((e) => [e.standard, e.muscles]));

/** [{ id, label, tier, tierIndex, lifts: [names] }] – tier null when no ranked lift trains the group yet. */
export function muscleRanks(exercises) {
  return MUSCLES.map((m) => {
    const lifts = exercises.filter((e) => e.standardId && e.score != null && (LIFT_MUSCLES[e.standardId] ?? []).includes(m.id));
    const best = lifts.reduce((b, e) => (!b || e.score > b.score ? e : b), null);
    return { ...m, tier: best ? TIERS[best.tierIndex].id : null, tierIndex: best ? best.tierIndex : null, lifts: lifts.map((e) => e.name) };
  });
}
