// Ranks: strength standards per lift. Owner: Rank Developer.
// A standard = 1RM / bodyweight ratios for Bronze … Grandmaster (7 thresholds; below the first = Unranked).
// Women's thresholds = men's × a per-lift factor. Rationale and the full table: docs/ranks.md.
// Which exercise uses which standard (and all its names) is in the shared library js/core/exercises.js.
import { matchExercise } from '../../core/exercises.js';

const lift = (label, male, femaleFactor) => ({ label, male, femaleFactor });

export const STANDARDS = {
  bench: lift('Bench press', [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2], 0.6),
  squat: lift('Squat', [0.75, 1, 1.25, 1.5, 1.75, 2.25, 2.75], 0.75),
  deadlift: lift('Deadlift', [1, 1.25, 1.5, 1.75, 2, 2.5, 3], 0.75),
  ohp: lift('Overhead press', [0.35, 0.5, 0.65, 0.8, 0.95, 1.1, 1.3], 0.6),
  row: lift('Barbell row', [0.5, 0.65, 0.8, 1, 1.2, 1.4, 1.6], 0.65),
  'front-squat': lift('Front squat', [0.6, 0.85, 1.05, 1.25, 1.5, 1.85, 2.2], 0.75),
  rdl: lift('Romanian deadlift', [0.6, 0.85, 1.1, 1.4, 1.7, 2, 2.4], 0.75),
  'incline-bench': lift('Incline bench press', [0.4, 0.6, 0.85, 1.05, 1.25, 1.5, 1.7], 0.6),
  'hip-thrust': lift('Hip thrust', [0.75, 1, 1.5, 2, 2.5, 3, 3.5], 0.8),
  'leg-press': lift('Leg press', [1, 1.5, 2, 2.75, 3.5, 4.25, 5], 0.8),
  curl: lift('Barbell curl', [0.2, 0.3, 0.4, 0.55, 0.7, 0.85, 1], 0.6),
  'leg-curl': lift('Leg curl', [0.3, 0.45, 0.6, 0.8, 1, 1.2, 1.4], 0.7),
  // 1RM = bodyweight + added weight
  'pull-up': lift('Pull-up', [1, 1.15, 1.3, 1.5, 1.7, 1.9, 2.1], 0.9),
  dip: lift('Dip', [1, 1.2, 1.4, 1.65, 1.9, 2.15, 2.4], 0.9),
  // 1RM = weight of one dumbbell
  'db-bench': lift('Dumbbell bench press', [0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8], 0.6),
  'db-curl': lift('Dumbbell curl', [0.1, 0.15, 0.2, 0.28, 0.36, 0.44, 0.52], 0.6),
};

/** The standard of an exercise name ({ id, label, load, … }) or null. load: see js/core/exercises.js. */
export function matchStandard(name) {
  const entry = matchExercise(name);
  return entry?.standard ? { id: entry.standard, load: entry.load ?? null, ...STANDARDS[entry.standard] } : null;
}

/** 7 ratios (Bronze … Grandmaster) for a standard and sex. */
export function thresholdsFor(id, sex) {
  const s = STANDARDS[id];
  if (!s) return null;
  return sex === 'female' ? s.male.map((v) => Math.round(v * s.femaleFactor * 100) / 100) : [...s.male];
}
