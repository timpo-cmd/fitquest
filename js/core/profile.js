// Shared user profile + bodyweight log. Owner: Architect (data model); UI lives in js/modules/profile/.
// Storage namespace "profile" (synced, sync-ready like every other record):
//   doc        fq:d:profile:profile      { name?, sex, birthDate? | age? + ageAsOf?, heightCm, activity, goal,
//                                          weeklyPaceKg, goalWeightKg?, completedAt? }
//   collection fq:c:profile:bodyweight   { id: 'bw-<date>', date, weightKg, source? }  (one entry per local day)
// Current bodyweight = latest log entry; it is NOT stored in the profile doc.
// Writes: only the profile module (ctx.profile there). All other modules get readonlyProfile() and listen to
// profile.updated / profile.bodyweight.logged / profile.bodyweight.removed (docs/CONTRACT.md).
import { SEXES, ACTIVITY_LEVELS, BODY_GOALS } from './contract.js';

export const PROFILE_LIMITS = {
  heightCm: [100, 250], weightKg: [25, 350], age: [13, 100], weeklyPaceKg: [0, 1.5], name: 40,
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Local calendar day YYYY-MM-DD (same as ui.todayKey, without the DOM import). */
export function localDay(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole years from birthDate (or from age given on ageAsOf) to `onDate`; null if unknown. */
export function ageOn(profile, onDate = localDay()) {
  const years = (from, to) => {
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    return ty - fy - (tm < fm || (tm === fm && td < fd) ? 1 : 0);
  };
  if (profile?.birthDate && DATE_RE.test(profile.birthDate)) return years(profile.birthDate, onDate);
  if (Number.isInteger(profile?.age)) return profile.age + (profile.ageAsOf && DATE_RE.test(profile.ageAsOf) ? Math.max(0, years(profile.ageAsOf, onDate)) : 0);
  return null;
}

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const inRange = (v, [lo, hi]) => num(v) && v >= lo && v <= hi;

/**
 * Problems of a (partial) profile; [] = fine. Only fields that are present are checked, unless
 * requireAll (= what onboarding must have before the profile counts as complete).
 */
export function validateProfile(p, { requireAll = false, today = localDay() } = {}) {
  const errors = [];
  const has = (k) => p?.[k] !== undefined && p?.[k] !== null;
  if (has('name') && (typeof p.name !== 'string' || p.name.length > PROFILE_LIMITS.name)) errors.push(`name: text up to ${PROFILE_LIMITS.name} characters`);
  if (has('sex') ? !SEXES.includes(p.sex) : requireAll) errors.push(`sex: one of ${SEXES.join(', ')}`);
  if (has('heightCm') ? !inRange(p.heightCm, PROFILE_LIMITS.heightCm) : requireAll) errors.push(`height: ${PROFILE_LIMITS.heightCm.join('–')} cm`);
  if (has('activity') ? !ACTIVITY_LEVELS.includes(p.activity) : requireAll) errors.push(`activity: one of ${ACTIVITY_LEVELS.join(', ')}`);
  if (has('goal') ? !BODY_GOALS.includes(p.goal) : requireAll) errors.push(`goal: one of ${BODY_GOALS.join(', ')}`);
  if (has('weeklyPaceKg') ? !inRange(p.weeklyPaceKg, PROFILE_LIMITS.weeklyPaceKg) : requireAll) errors.push(`weekly pace: ${PROFILE_LIMITS.weeklyPaceKg.join('–')} kg per week`);
  if (has('goalWeightKg') && !inRange(p.goalWeightKg, PROFILE_LIMITS.weightKg)) errors.push(`goal weight: ${PROFILE_LIMITS.weightKg.join('–')} kg`);
  if (has('birthDate')) {
    const a = DATE_RE.test(p.birthDate) && p.birthDate <= today ? ageOn({ birthDate: p.birthDate }, today) : null;
    if (a === null || a < PROFILE_LIMITS.age[0] || a > PROFILE_LIMITS.age[1]) errors.push(`birth date: a day that makes you ${PROFILE_LIMITS.age.join('–')} years old`);
  }
  if (has('age') && !(Number.isInteger(p.age) && inRange(p.age, PROFILE_LIMITS.age))) errors.push(`age: ${PROFILE_LIMITS.age.join('–')} years`);
  if (has('ageAsOf') && !DATE_RE.test(p.ageAsOf)) errors.push('ageAsOf: YYYY-MM-DD');
  if (requireAll && !has('birthDate') && !has('age')) errors.push('birth date or age: one is needed');
  return errors;
}

/** Fast bodyweightOn(date) for many dates over one read of the (sorted) log: latest entry on or before the day, else the first one. */
export function bodyweightLookup(log) {
  return (date) => {
    let lo = 0;
    let hi = log.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (log[mid].date <= date) lo = mid + 1; else hi = mid; }
    return log[lo - 1] ?? log[0] ?? null;
  };
}

const LEGACY_GOAL = { lose: 'cut', maintain: 'maintain', gain: 'bulk' };
const LEGACY_PACE = { cut: 0.5, maintain: 0, bulk: 0.25 };

/**
 * @param {{ store, bus, today?: () => string }} deps  bus may be a bus without a store (tests).
 */
export function createProfile({ store, bus, today = () => localDay() }) {
  const doc = store.doc('profile', 'profile');
  const log = store.collection('profile', 'bodyweight');

  // v2: carry over the body data of the old nutrition goal calculator (device-only doc) once.
  store.migrate('profile', {
    2: (s) => {
      const old = s.doc('nutrition', 'profile').get(null);
      if (!old || typeof old !== 'object' || doc.get(null)) return;
      const goal = LEGACY_GOAL[old.goal];
      const draft = {
        sex: old.sex, heightCm: old.heightCm, activity: old.activity, goal, weeklyPaceKg: goal ? LEGACY_PACE[goal] : undefined,
        ...(Number.isInteger(old.age) ? { age: old.age, ageAsOf: today() } : {}),
      };
      const clean = Object.fromEntries(Object.entries(draft).filter(([k, v]) => v !== undefined && validateProfile({ [k]: v }).length === 0));
      if (Object.keys(clean).length) doc.set(clean);
      if (inRange(old.weightKg, PROFILE_LIMITS.weightKg)) log.put({ id: `bw-${today()}`, date: today(), weightKg: old.weightKg, source: 'legacy' });
    },
  });

  const get = () => doc.get(null);
  const bodyweightLog = () => log.all().sort((a, b) => a.date.localeCompare(b.date));
  const latestBodyweight = () => bodyweightLog().at(-1) ?? null;
  const bodyweightOn = (date) => bodyweightLookup(bodyweightLog())(date);
  const isComplete = () => {
    const p = get();
    return !!p && !!p.completedAt && validateProfile(p, { requireAll: true, today: today() }).length === 0 && !!latestBodyweight();
  };

  function emitUpdated() {
    const p = get();
    if (!p || validateProfile(p, { requireAll: true, today: today() }).length) return;
    const w = latestBodyweight();
    bus.emit('profile.updated', {
      sex: p.sex, heightCm: p.heightCm, activity: p.activity, goal: p.goal, weeklyPaceKg: p.weeklyPaceKg,
      age: ageOn(p, today()), birthDate: p.birthDate ?? null, weightKg: w?.weightKg ?? null, name: p.name ?? null,
    }, { source: 'profile' });
  }

  return {
    get,
    isComplete,
    ageOn: (date = today()) => ageOn(get(), date),
    bodyweightLog,
    latestBodyweight,
    bodyweightOn,
    /** Merges `patch` into the profile (null deletes a field). Throws on invalid values, nothing is written then. */
    save(patch) {
      const next = { ...(get() ?? {}) };
      for (const [k, v] of Object.entries(patch ?? {})) { if (v === null || v === undefined) delete next[k]; else next[k] = v; }
      if (Object.hasOwn(patch ?? {}, 'age') && patch.age != null && !patch.ageAsOf) next.ageAsOf = today();
      if (patch?.birthDate) { delete next.age; delete next.ageAsOf; }
      const errors = validateProfile(next, { today: today() });
      if (errors.length) throw new Error(`Profile not saved – ${errors.join('; ')}`);
      doc.set(next);
      emitUpdated();
      return next;
    },
    /** One entry per day: logging again on the same day replaces it. Stored to 10 g, so a weight typed in lb comes back unchanged. */
    logBodyweight(weightKg, { date = today(), source = 'manual' } = {}) {
      if (!inRange(weightKg, PROFILE_LIMITS.weightKg)) throw new Error(`Bodyweight not saved – weight: ${PROFILE_LIMITS.weightKg.join('–')} kg`);
      if (!DATE_RE.test(date)) throw new Error('Bodyweight not saved – date: YYYY-MM-DD');
      const entry = log.put({ id: `bw-${date}`, date, weightKg: Math.round(weightKg * 100) / 100, source });
      bus.emit('profile.bodyweight.logged', { entryId: entry.id, date, weightKg: entry.weightKg, source }, { source: 'profile' });
      emitUpdated();
      return entry;
    },
    removeBodyweight(date) {
      const id = `bw-${date}`;
      if (!log.remove(id)) return false;
      bus.emit('profile.bodyweight.removed', { entryId: id, date }, { source: 'profile' });
      emitUpdated();
      return true;
    },
  };
}

/** What every module except "profile" gets as ctx.profile: reading only. */
export function readonlyProfile(p) {
  const { get, isComplete, ageOn: age, bodyweightLog, latestBodyweight, bodyweightOn } = p;
  return Object.freeze({ get, isComplete, ageOn: age, bodyweightLog, latestBodyweight, bodyweightOn });
}
