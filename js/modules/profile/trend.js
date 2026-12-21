// Bodyweight trend and forecast (pure, no DOM). Owner: Onboarding Developer. Rules: docs/profile.md, "Weight trend".
// Days are counted as calendar days (UTC day numbers of the 'YYYY-MM-DD' key), so months, years and clock changes do not matter.
// Weights are kg. log = the bodyweight log, one entry per day, oldest first.
const DAY_MS = 864e5;
export const AVERAGE_DAYS = 7; // moving average: the measurements of this many calendar days, whatever is missing in between
export const PACE_DAYS = 28;
export const ENOUGH = [[5, 14], [4, 21]]; // [measurements, days between the first and the last]: one of them is needed
export const STALE_DAYS = 14;
export const FLAT_KG = 0.1; // per week
export const REACHED_KG = 0.5;
export const MAX_AHEAD_DAYS = 365;
export const UNDERWEIGHT_BMI = 18.5;
export const PERIODS = { 1: '1 month', 3: '3 months', all: 'All' };

export const dayNumber = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY_MS; };
const keyOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** The same day n months later (or earlier); the last day of the month if that one is shorter. */
export function addMonths(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

/** log → [{ date, value, trend }]: trend = average of the measurements of the last 7 calendar days up to that day. */
export function trendPoints(log) {
  const days = log.map((e) => dayNumber(e.date));
  let from = 0;
  return log.map((e, i) => {
    while (days[i] - days[from] >= AVERAGE_DAYS) from += 1;
    const part = log.slice(from, i + 1);
    return { date: e.date, value: e.weightKg, trend: part.reduce((s, p) => s + p.weightKg, 0) / part.length };
  });
}

/** The points of the last 1 or 3 months up to the latest measurement ('all' = everything), so the chart is never empty. */
export function pointsIn(points, period) {
  if (period === 'all' || !points.length) return points;
  const from = addMonths(points.at(-1).date, -Number(period));
  return points.filter((p) => p.date >= from);
}

/** kg per week over the last 4 weeks up to the latest measurement (straight line of best fit), or null without enough data. */
export function pacePerWeek(log) {
  if (!log.length) return null;
  const end = dayNumber(log.at(-1).date);
  const recent = log.map((e) => ({ x: dayNumber(e.date), y: e.weightKg })).filter((p) => end - p.x < PACE_DAYS);
  const span = end - recent[0].x;
  if (!ENOUGH.some(([count, days]) => recent.length >= count && span >= days)) return null;
  const mean = (k) => recent.reduce((s, p) => s + p[k], 0) / recent.length;
  const mx = mean('x');
  const my = mean('y');
  return 7 * recent.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / recent.reduce((s, p) => s + (p.x - mx) ** 2, 0);
}

export const bmi = (kg, heightCm) => kg / (heightCm / 100) ** 2;

/** 'early March' … up to 3 months ahead, then 'March', with the year if it is another one. */
export function aroundText(date, today) {
  const [y, m, d] = date.split('-').map(Number);
  const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  if (date <= addMonths(today, 3)) return `${d <= 10 ? 'early' : d <= 20 ? 'mid' : 'late'} ${month}`;
  return y === Number(today.slice(0, 4)) ? month : `${month} ${y}`;
}

/**
 * What can be said about the weight today.
 * → { pace: kg per week | null, trendKg, state, around? }; state is the first of these that fits:
 *   empty · stale · noGoal | underAge | underweightGoal | reached | passed · (fewData) · flat · away · far · forecast
 * A stale log has no pace: "the last 4 weeks" would be long ago.
 */
export function outlook({ log, today, goalWeightKg = null, goal = 'maintain', heightCm = null, age = null }) {
  if (!log.length) return { state: 'empty', pace: null, trendKg: null };
  const trendKg = trendPoints(log).at(-1).trend;
  const now = dayNumber(today);
  const latest = dayNumber(log.at(-1).date);
  const pace = now - latest > STALE_DAYS ? null : pacePerWeek(log);
  const say = (state, more = {}) => ({ state, pace, trendKg, ...more });
  if (now - latest > STALE_DAYS) return say('stale');
  if (goalWeightKg == null) return say(pace == null ? 'fewData' : 'noGoal');
  if (age != null && age < 18) return say('underAge');
  if (heightCm && bmi(goalWeightKg, heightCm) < UNDERWEIGHT_BMI - 1e-9) return say('underweightGoal');
  const left = goalWeightKg - trendKg;
  if (Math.abs(left) <= REACHED_KG + 1e-9) return say('reached');
  if ((goal === 'cut' && left > 0) || (goal === 'bulk' && left < 0)) return say('passed');
  if (pace == null) return say('fewData');
  if (Math.abs(pace) < FLAT_KG - 1e-9) return say('flat');
  if (Math.sign(pace) !== Math.sign(left)) return say('away');
  // counted from the latest measurement, but never a day that is already over
  const day = Math.max(now, Math.round(latest + (left / pace) * 7));
  if (day - now > MAX_AHEAD_DAYS) return say('far');
  return say('forecast', { around: aroundText(keyOf(day), today) });
}
