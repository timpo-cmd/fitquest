// Profile: pure form <-> data helpers (no DOM, no storage). Owner: Onboarding Developer.
// The calorie/macro math lives in js/modules/nutrition/logic.js (nutrition owns the goals).
import { PROFILE_LIMITS, validateProfile } from '../../core/profile.js';
import { parseNumber, inputValue } from '../../core/ui.js';

const KG_PER_LB = 0.45359237;
const round1 = (n) => Math.round(n * 10) / 10;

/** validateProfile() names the field first; say it the way a person would. */
const PLAIN = {
  sex: 'Choose your sex.',
  height: `Enter your height (${PROFILE_LIMITS.heightCm.join('–')} cm).`,
  age: `Enter a whole age between ${PROFILE_LIMITS.age.join(' and ')}.`,
  'birth date or age': 'Enter your age or birth date.',
  'birth date': `Check the birth date (age ${PROFILE_LIMITS.age.join('–')}).`,
};

export const DEFAULT_PACE = { cut: 0.5, maintain: 0, bulk: 0.25 };
export const PACES = [0.25, 0.5, 0.75, 1];

export const toDisplayWeight = (kg, units) => round1(units === 'lb' ? kg / KG_PER_LB : kg);
export const toKg = (value, units) => round1(units === 'lb' ? value * KG_PER_LB : value);

/** Form values (strings) for an existing, partial or missing profile. */
export function draftFrom(p, latest, units) {
  const goal = p?.goal ?? 'maintain';
  return {
    name: p?.name ?? '',
    sex: p?.sex ?? '',
    age: !p?.birthDate && p?.age != null ? String(p.age) : '',
    birthDate: p?.birthDate ?? '',
    heightCm: p?.heightCm != null ? String(p.heightCm) : '',
    weight: latest ? inputValue(toDisplayWeight(latest.weightKg, units)) : '',
    weightUnit: units,
    activity: p?.activity ?? 'light',
    goal,
    pace: p?.weeklyPaceKg ?? DEFAULT_PACE[goal],
  };
}

/** A weight typed in the user's unit → { kg } or { error }. */
export function parseWeight(text, units) {
  const [min, max] = PROFILE_LIMITS.weightKg;
  const kg = toKg(parseNumber(text), units);
  if (kg >= min && kg <= max) return { kg };
  return { error: `weight: ${toDisplayWeight(min, units)}–${toDisplayWeight(max, units)} ${units}` };
}

/**
 * → { errors, patch, weightKg }. `patch` goes into profile.save(); errors = [] means it is complete and valid.
 * With requireWeight the weight field is checked too (setup); editing logs weight separately.
 */
export function parseForm(draft, { units, requireWeight = true }) {
  const patch = { sex: draft.sex || undefined, activity: draft.activity, goal: draft.goal };
  const name = String(draft.name ?? '').trim();
  patch.name = name || null;
  if (draft.birthDate) patch.birthDate = draft.birthDate;
  else {
    patch.birthDate = null;
    if (draft.age !== '') patch.age = parseNumber(draft.age);
  }
  if (draft.heightCm !== '') patch.heightCm = parseNumber(draft.heightCm);
  patch.weeklyPaceKg = draft.goal === 'maintain' ? 0 : Number(draft.pace);

  const errors = validateProfile(patch, { requireAll: true }).map((e) => PLAIN[e.split(':')[0]] ?? e);
  let weightKg = null;
  if (requireWeight) {
    const w = parseWeight(draft.weight, units);
    if (w.error) errors.push(`Enter your ${w.error}.`);
    else weightKg = w.kg;
  }
  return { errors, patch, weightKg };
}
