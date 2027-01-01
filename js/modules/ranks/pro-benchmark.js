// Pro Benchmark: compares a user's lifts with published reference results (pure, synchronous, no DOM).
// Method, filters and limits: docs/pro-benchmark.md. The reference data is generated into pro-data.js.
import { epley, isRealSet } from './logic.js';
import { PRO_DATA } from './pro-data.js';

const LIFTS = [['squat', 'Squat'], ['bench', 'Bench press'], ['deadlift', 'Deadlift']];
const MIN_N = 20; // smaller pools are not compared
const FIRM_REPS = 10; // above this the estimate is rough
const FIRM_SHARE = 0.9; // a firm set is preferred from this share of the highest estimate on (our choice, not a published value)
const MARKS = [['p10', 0.1], ['p25', 0.25], ['median', 0.5], ['p75', 0.75], ['p90', 0.9]];

const positive = (n) => Number.isFinite(n) && n > 0;
const round1 = (n) => Math.round(n * 10) / 10 + 0; // + 0: no -0
const sexOf = (sex) => (sex === 'male' || sex === 'female' ? sex : null);
const perLift = (fn) => Object.fromEntries(LIFTS.map(([id]) => [id, fn(id)]));

// ---------- the user ----------

/** Every set with a 1RM of an exercise, oldest day first; without a history only its best one. */
const setsOf = (e) => {
  const sets = [...(e.history ?? [])].reverse().flatMap((day) => day.items).filter((s) => s.e1rm !== null);
  return sets.length ? sets : [e.bestE1rm];
};
const highest = (sets) => sets.reduce((b, s) => (!b || s.e1rm > b.e1rm ? s : b), null);

/** The set with the highest estimated 1RM, but one of at most 10 reps if that reaches 90 % of it: long sets estimate badly. */
function countedSet(sets) {
  const top = highest(sets);
  const firm = highest(sets.filter((s) => s.reps <= FIRM_REPS));
  return firm && firm.e1rm >= FIRM_SHARE * top.e1rm - 1e-9 ? firm : top;
}

/** The set that counts per lift, from the same exercise list (and Epley value) as the Ranks tab. */
export function userFromRanks({ exercises, sex, bodyweightOn, latestBodyweightKg }) {
  const lifts = perLift((lift) => {
    const own = exercises.filter((e) => e.standardId === lift && e.bestE1rm);
    if (!own.length) return null;
    const best = countedSet(own.flatMap(setsOf));
    const { weightKg, reps, date } = best;
    return { weightKg, reps, date, bodyweightKg: bodyweightOn(date)?.weightKg ?? latestBodyweightKg ?? null, e1rmKg: best.e1rm };
  });
  return { source: 'logged', sex: sexOf(sex), bodyweightKg: positive(latestBodyweightKg) ? latestBodyweightKg : null, lifts };
}

/** Numbers typed into the "try other numbers" form; anything that is not a real set counts as missing. */
export function userFromForm({ sex, bodyweightKg, lifts }) {
  const bw = positive(bodyweightKg) ? bodyweightKg : null;
  return {
    source: 'form',
    sex: sexOf(sex),
    bodyweightKg: bw,
    lifts: perLift((lift) => {
      const set = lifts?.[lift];
      if (!set || !isRealSet(set)) return null;
      return { weightKg: set.weightKg, reps: set.reps, date: null, bodyweightKg: bw, e1rmKg: epley(set.weightKg, set.reps) };
    }),
  };
}

// ---------- the reference ----------

/** k-th smallest value (1-based) of a histogram [[value, count], ...] in ascending order. */
function nth(hist, k) {
  let seen = 0;
  for (const [value, count] of hist) {
    seen += count;
    if (seen >= k) return value;
  }
  return hist.at(-1)[0];
}

/** Quantile with linear interpolation between order statistics (type 7). */
function quantile(hist, n, p) {
  const h = (n - 1) * p;
  const below = nth(hist, Math.floor(h) + 1);
  return below + (h - Math.floor(h)) * (nth(hist, Math.ceil(h) + 1) - below);
}

/** Distribution-free 95 % interval of the median (normal approximation of the order statistics' ranks). */
function medianCi(hist, n) {
  const half = 0.98 * Math.sqrt(n);
  return [nth(hist, Math.max(1, Math.floor(n / 2 - half))), nth(hist, Math.min(n, Math.ceil(1 + n / 2 + half)))];
}

/** Share of the pool below the value, ties counted half. */
function percentileOf(hist, n, value) {
  let below = 0;
  let equal = 0;
  for (const [v, count] of hist) {
    if (v < value) below += count;
    else if (v === value) equal += count;
  }
  return (100 * (below + 0.5 * equal)) / n;
}

// ---------- comparison ----------

const qualityOf = (reps) => (reps === 1 ? 'measured' : reps <= FIRM_REPS ? 'estimated' : 'rough');

const NO_NUMBERS = { user: null, reference: null, percentile: null, percentOfMedian: null, gapToMedian: null, nextMark: null };

/** One comparison. group = { label, n, [lift]: histogram } or null when the data has none for this person. */
function compare({ base, set, group, source }) {
  const skip = (status, reason = null) => ({ ...base, status, reason, ...NO_NUMBERS });
  if (!set) return skip('no-lift');
  const hist = group?.[base.lift];
  if (!hist?.length) return skip('no-reference', 'no-data');
  if (!(group.n >= MIN_N)) return skip('no-reference', 'small-sample');

  const { n, label } = group;
  const value = set.e1rmKg;
  const marks = MARKS.map(([id, p]) => [id, quantile(hist, n, p)]);
  const quantiles = Object.fromEntries(marks.map(([id, v]) => [id, round1(v)]));
  const median = marks.find(([id]) => id === 'median')[1];
  const next = marks.find(([, v]) => v > value);
  return {
    ...base,
    status: 'ok',
    reason: null,
    user: { e1rmKg: round1(value), weightKg: set.weightKg, reps: set.reps, date: set.date, quality: qualityOf(set.reps) },
    reference: { label, n, from: source?.from ?? null, to: source?.to ?? null, ...quantiles, medianCi: medianCi(hist, n) },
    percentile: round1(percentileOf(hist, n, value)),
    percentOfMedian: round1((100 * value) / median),
    gapToMedian: round1(median - value),
    nextMark: next ? { id: next[0], value: round1(next[1]), gap: round1(next[1] - value) } : null,
  };
}

/** The bodyweight group of a person, upper limit inclusive. */
const classOf = (groups, sex, bodyweightKg) => groups?.[sex]?.find((g) => g.maxKg === null || bodyweightKg <= g.maxKg) ?? null;

/** Every lift against both groups. All numbers in kg. */
export function computeBenchmark(user, { data = PRO_DATA } = {}) {
  const sex = sexOf(user.sex);
  const model = { status: 'ok', source: user.source, sex, comparisons: [], sources: Object.values(data.sources) };
  if (!sex || !positive(user.bodyweightKg)) return { ...model, status: 'needs-profile' };
  if (LIFTS.every(([lift]) => !user.lifts[lift])) return { ...model, status: 'no-lifts' };

  const against = ({ prefix, pool, sourceId, groups }) => LIFTS.map(([lift, liftLabel]) => {
    const set = user.lifts[lift];
    return compare({
      base: { id: `${prefix}-${lift}`, lift, liftLabel, pool, sourceId },
      set, source: data.sources[sourceId],
      group: classOf(groups, sex, set?.bodyweightKg ?? user.bodyweightKg), // the bodyweight of the day the set was done
    });
  });
  return { ...model, comparisons: [
    ...against({ prefix: 'all', pool: 'competitors', sourceId: 'oplAll', groups: data.powerliftingAll }),
    ...against({ prefix: 'pl', pool: 'powerlifting', sourceId: 'opl', groups: data.powerlifting })] };
}

/**
 * Per lift the best set of each calendar month as a percentage of the elite median, oldest first. Only sets of at most 10 reps.
 * Every point uses the group of the bodyweight given here (today's): a change of class is no change of strength.
 */
export function shareHistory({ exercises, sex, bodyweightKg, data = PRO_DATA }) {
  const group = positive(bodyweightKg) ? classOf(data.powerlifting, sexOf(sex), bodyweightKg) : null;
  if (!(group?.n >= MIN_N)) return { groupLabel: null, lifts: perLift(() => []) };
  const lifts = perLift((lift) => {
    if (!group[lift]?.length) return [];
    const median = quantile(group[lift], group.n, 0.5);
    const months = new Map();
    for (const e of exercises) {
      if (e.standardId !== lift) continue;
      for (const { date, items } of e.history ?? []) {
        const best = highest(items.filter((s) => s.e1rm !== null && s.reps <= FIRM_REPS));
        const month = date.slice(0, 7);
        if (best && !(months.get(month)?.e1rm >= best.e1rm)) months.set(month, { date, e1rm: best.e1rm });
      }
    }
    return [...months.values()].sort((a, b) => a.date.localeCompare(b.date))
      .map(({ date, e1rm }) => ({ date, value: round1((100 * e1rm) / median) }));
  });
  return { groupLabel: group.label, lifts };
}
