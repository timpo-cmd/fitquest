// Ranks: pure rank logic (no DOM, no storage). Owner: Rank Developer.
// Input = the real logged sets the ranks service collected from training events (one per workout/exercise/set slot).
import { exerciseKey, matchExercise } from '../../core/exercises.js';
import { matchStandard, thresholdsFor } from './standards.js';

export const TIERS = [
  { id: 'unranked', label: 'Unranked' },
  { id: 'bronze', label: 'Bronze' },
  { id: 'silver', label: 'Silver' },
  { id: 'gold', label: 'Gold' },
  { id: 'platinum', label: 'Platinum' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'master', label: 'Master' },
  { id: 'grandmaster', label: 'Grandmaster' },
];
export const tierIndex = (id) => TIERS.findIndex((t) => t.id === id);
export const tierLabel = (id) => TIERS[tierIndex(id)]?.label ?? id;

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const EPS = 1e-9;

/** Estimated one-rep max (Epley): w × (1 + reps / 30); a single is the weight itself. */
export const epley = (weightKg, reps) => round(exact1rm(weightKg, reps));
// Ratios use the unrounded value: 9 pull-ups are exactly 1.3 × bodyweight at any bodyweight.
const exact1rm = (weightKg, reps) => (reps <= 1 ? weightKg : weightKg * (1 + reps / 30));

/** A set that can carry a 1RM: added weight and at least one rep (bodyweight-only sets are listed, not ranked). */
export const isRealSet = (s) => Number.isFinite(s.weightKg) && s.weightKg > 0 && Number.isInteger(s.reps) && s.reps >= 1;

/** Tier for a 1RM/bodyweight ratio: index into TIERS, progress (0–1) towards the next tier, next ratio (null at the top). */
export function tierForRatio(ratio, thresholds) {
  const index = thresholds.filter((t) => ratio + EPS >= t).length;
  const lo = index === 0 ? 0 : thresholds[index - 1];
  const next = thresholds[index] ?? null;
  const progress = next === null ? 1 : round(Math.min(1, Math.max(0, (ratio - lo) / (next - lo))), 3);
  return { index, tier: TIERS[index].id, progress, next };
}

/**
 * Strength score 1–1000 from a tier: Unranked 1–199, then 100 points per tier (Bronze 200–299 … Master 700–799),
 * Grandmaster 800–1000 (the last 200 points for lifting up to 50 % above its threshold).
 * Only strength moves it: a heavier 1RM at the same bodyweight. Training more often or more sets does not.
 */
export function strengthScore(ratio, thresholds) {
  const t = tierForRatio(ratio, thresholds);
  if (t.index === 0) return Math.max(1, Math.min(199, Math.round(t.progress * 199)));
  if (t.next !== null) return 100 + t.index * 100 + Math.min(99, Math.round(t.progress * 100));
  const top = thresholds.at(-1);
  return Math.min(1000, 800 + Math.round(Math.max(0, ratio / top - 1) * 400));
}

/** Score, tier and progress of a hypothetical set (weight × reps) at a bodyweight: the live preview of the slider. */
export function previewSet({ weightKg, reps, bodyweightKg, thresholds }) {
  const e1rm = epley(weightKg, reps);
  const ratio = exact1rm(weightKg, reps) / bodyweightKg;
  const t = tierForRatio(ratio, thresholds);
  return { e1rm, tier: t.tier, tierIndex: t.index, progress: t.progress, score: strengthScore(ratio, thresholds) };
}

/** Weight (kg, for pull-ups and dips including the bodyweight) that reaches a 1RM/bodyweight ratio with the given reps (inverse Epley). */
export const weightForRatio = (ratio, reps, bodyweightKg) => (ratio * bodyweightKg) / (reps <= 1 ? 1 : 1 + reps / 30);

const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/** Sets per exercise key, oldest day first; within a day as logged, the sets of one exercise in their order. */
function groupByExercise(sets) {
  const groups = new Map();
  for (const s of sets) {
    const key = s.name ? exerciseKey(s.name) : s.exerciseId;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  for (const list of groups.values()) list.sort(byDate);
  return groups;
}

/** One entry per training day, oldest first: { date, sets, e1rm (0 = none), score, tierIndex (null = not ranked), items: rated sets }. */
function trainingDays(rated, thresholds) {
  const days = new Map();
  for (const s of rated) {
    if (!days.has(s.date)) days.set(s.date, { date: s.date, sets: 0, e1rm: 0, ratio: null, score: null, tierIndex: null, items: [] });
    const day = days.get(s.date);
    day.sets += 1;
    day.items.push(s);
    if (s.e1rm !== null) day.e1rm = Math.max(day.e1rm, s.e1rm);
    if (thresholds && s.ratio !== null) day.ratio = Math.max(day.ratio ?? 0, s.ratio);
  }
  for (const day of days.values()) {
    // a set that was unchecked and checked again sits at the end of the ledger: show it in its slot
    const first = new Map();
    day.items.forEach((s, i) => { const k = `${s.workoutId}|${s.exerciseId}`; if (!first.has(k)) first.set(k, i); });
    day.items.sort((x, y) => first.get(`${x.workoutId}|${x.exerciseId}`) - first.get(`${y.workoutId}|${y.exerciseId}`) || x.setIndex - y.setIndex);
    if (day.ratio === null) continue;
    day.tierIndex = tierForRatio(day.ratio, thresholds).index;
    day.score = strengthScore(day.ratio, thresholds);
  }
  return [...days.values()];
}

/** The days on which the best tier so far rose: [{ date, tier, tierIndex, previousTier }], oldest first. The last one is the rank of today. */
function rankUpsOf(days) {
  let best = 0;
  return days.flatMap(({ date, tierIndex: index }) => {
    if (index === null || index <= best) return [];
    const up = { date, tier: TIERS[index].id, tierIndex: index, previousTier: TIERS[best].id };
    best = index;
    return [up];
  });
}

const setOf = (s) => (s ? { weightKg: s.weightKg, reps: s.reps, e1rm: s.e1rm, date: s.date } : null);

/**
 * Ranks of every logged exercise + the overall rank + the rank history. One calculation for the Ranks tab, the detail page
 * and the timeline, so they cannot disagree.
 * sets: [{ workoutId, exerciseId, name, setIndex, reps, weightKg, date }]
 * All names of one library exercise ("Bankdrücken", "Bench press") are one exercise: exerciseId = its shared key,
 * name = the one used last.
 * Ratio of a set = its Epley 1RM / bodyweight on the day of the set; the best ratio ever decides the tier.
 * Pull-ups and dips (load "bodyweight"): the 1RM counts bodyweight + logged weight, so sets with 0 kg rank too.
 * The next-tier target is given in kg at the current bodyweight.
 * Per exercise: best (set behind the rank), heaviest, bestE1rm (can be another day than best, when the bodyweight changed),
 * history (days, newest first, see trainingDays), rankUps (newest first). timeline: rankUps of all exercises, newest first.
 */
export function computeRanks({ sets, sex, bodyweightOn, latestBodyweight }) {
  const currentBw = latestBodyweight()?.weightKg ?? null;
  const canRank = (sex === 'male' || sex === 'female') && !!currentBw;

  const exercises = [...groupByExercise(sets).entries()].map(([exerciseId, ordered]) => {
    const name = ordered.at(-1).name;
    const standard = matchStandard(name);
    const load = matchExercise(name)?.load ?? null;
    const ranked = !!standard && canRank;
    const thresholds = ranked ? thresholdsFor(standard.id, sex) : null;

    const rated = ordered.map((s) => {
      const bw = bodyweightOn(s.date)?.weightKg ?? null;
      const lifted = load !== 'bodyweight' ? s : { ...s, weightKg: bw && s.weightKg >= 0 ? bw + s.weightKg : 0 };
      if (!isRealSet(lifted)) return { ...s, e1rm: null, ratio: null };
      return { ...s, e1rm: epley(lifted.weightKg, s.reps), ratio: bw ? exact1rm(lifted.weightKg, s.reps) / bw : null };
    });
    const real = rated.filter((s) => s.e1rm !== null);
    // the first set that reached the best value
    const bestBy = (list, value) => list.reduce((b, s) => (!b || value(s) > value(b) ? s : b), null);
    const bestE1rm = bestBy(real, (s) => s.e1rm);
    const top = ranked ? bestBy(real, (s) => s.ratio) : bestE1rm;
    const heaviest = rated.reduce((b, s) => (!b || s.weightKg > b.weightKg || (s.weightKg === b.weightKg && s.reps > b.reps) ? s : b), null);
    const days = trainingDays(rated, thresholds);

    const out = {
      exerciseId, name, load, standardId: standard?.id ?? null, standardLabel: standard?.label ?? null,
      setCount: ordered.length, lastDate: ordered.at(-1).date,
      best: setOf(top), heaviest: setOf(heaviest), bestE1rm: setOf(bestE1rm),
      history: [...days].reverse(), rankUps: rankUpsOf(days).reverse(),
      ratio: null, thresholds: null, bodyweightKg: null, tier: null, tierIndex: null, progress: null, nextTier: null, nextTargetKg: null, kgToNext: null, score: null, needsProfile: false,
    };
    if (!standard) return out;
    if (!ranked || !top) return { ...out, tier: 'unranked', tierIndex: 0, progress: 0, needsProfile: !canRank };
    const t = tierForRatio(top.ratio, thresholds);
    const nextTargetKg = t.next === null ? null : round(t.next * currentBw, 1);
    return {
      ...out, ratio: round(top.ratio, 3), tier: t.tier, tierIndex: t.index, progress: t.progress,
      nextTier: TIERS[t.index + 1]?.id ?? null,
      nextTargetKg,
      // how much more estimated 1RM the next tier needs (at today's bodyweight)
      kgToNext: nextTargetKg === null ? null
        : round(Math.max(0.1, load === 'bodyweight' ? (t.next - top.ratio) * currentBw : nextTargetKg - top.e1rm), 1),
      score: strengthScore(top.ratio, thresholds),
      // for the "try a heavier set" preview: tier ratios and today's bodyweight
      thresholds, bodyweightKg: currentBw,
    };
  }).sort((a, b) => -byDate({ date: a.lastDate }, { date: b.lastDate }) || a.name.localeCompare(b.name));

  const timeline = exercises.flatMap((e) => e.rankUps.map((u) => ({ ...u, exerciseId: e.exerciseId, name: e.name })))
    .sort((a, b) => -byDate(a, b) || b.tierIndex - a.tierIndex);

  // Overall: mean score (tier index + progress) over the standard lifts, each lift counted once (best of its names).
  const perLift = new Map();
  const liftScore = new Map();
  for (const e of exercises) {
    if (!e.standardId || e.ratio === null) continue;
    perLift.set(e.standardId, Math.max(perLift.get(e.standardId) ?? -1, e.tierIndex + e.progress));
    liftScore.set(e.standardId, Math.max(liftScore.get(e.standardId) ?? 0, e.score));
  }
  let overall = null;
  if (perLift.size) {
    const mean = [...perLift.values()].reduce((a, b) => a + b, 0) / perLift.size;
    const index = Math.min(TIERS.length - 1, Math.floor(mean + EPS));
    const score = Math.round([...liftScore.values()].reduce((a, b) => a + b, 0) / liftScore.size);
    overall = { tier: TIERS[index].id, tierIndex: index, progress: index === TIERS.length - 1 ? 1 : round(mean - index, 3), lifts: perLift.size, score };
  }
  return { exercises, overall, timeline, canRank, sex: canRank ? sex : null };
}
