// Ranks: muscle map data (pure, no DOM). Owner: Rank Developer.
// Each ranked lift trains some muscle groups; a group takes the best tier of the lifts that train it.
// Groups without a ranked lift (abs, calves, forearms …) are not drawn in a tier colour: no strength standard measures them.
import { TIERS } from './logic.js';

export const MUSCLES = [
  { id: 'chest', label: 'Chest' },
  { id: 'shoulders', label: 'Shoulders' },
  { id: 'triceps', label: 'Triceps' },
  { id: 'biceps', label: 'Biceps' },
  { id: 'traps', label: 'Traps' },
  { id: 'lats', label: 'Upper back' },
  { id: 'lowerback', label: 'Lower back' },
  { id: 'glutes', label: 'Glutes' },
  { id: 'quads', label: 'Quads' },
  { id: 'hamstrings', label: 'Hamstrings' },
];

/** Which muscle groups a standard lift trains (main movers only). */
export const LIFT_MUSCLES = {
  bench: ['chest', 'triceps', 'shoulders'],
  'incline-bench': ['chest', 'shoulders', 'triceps'],
  ohp: ['shoulders', 'triceps'],
  row: ['lats', 'biceps'],
  squat: ['quads', 'glutes'],
  'front-squat': ['quads', 'glutes'],
  'leg-press': ['quads', 'glutes'],
  deadlift: ['hamstrings', 'glutes', 'lowerback', 'traps'],
  rdl: ['hamstrings', 'glutes', 'lowerback'],
  'hip-thrust': ['glutes'],
};

/** [{ id, label, tier, tierIndex, lifts: [names] }] – tier null when no ranked lift trains the group yet. */
export function muscleRanks(exercises) {
  return MUSCLES.map((m) => {
    const lifts = exercises.filter((e) => e.standardId && e.score != null && (LIFT_MUSCLES[e.standardId] ?? []).includes(m.id));
    const best = lifts.reduce((b, e) => (!b || e.score > b.score ? e : b), null);
    return { ...m, tier: best ? TIERS[best.tierIndex].id : null, tierIndex: best ? best.tierIndex : null, lifts: lifts.map((e) => e.name) };
  });
}
