// Pure nutrition helpers (no DOM, no storage). Owner: Nutrition Developer.
import { PROFILE_LIMITS } from '../../core/profile.js';

export const MACRO_KEYS = ['calories', 'protein', 'carbs', 'fat'];
export const ACTIVITY = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, athlete: 1.9 };
// goal math: see docs/profile.md
const KCAL_PER_KG_WEEK = 7700 / 7; // daily kcal for 1 kg of bodyweight per week
const DIRECTION = { cut: -1, maintain: 0, bulk: 1 };
const PROTEIN_PER_KG = { cut: 2, maintain: 1.6, bulk: 1.8 };
const FAT_SHARE = { cut: 0.25, maintain: 0.3, bulk: 0.25 };
const PROTEIN_MAX_SHARE = 0.4;
const MIN_KCAL = { male: 1500, female: 1200 };

export const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;

export const MAX = { calories: 20000, protein: 2000, carbs: 2000, fat: 2000 };

/** → the four values (missing = 0); throws if one is not a number in range. */
export function checkValues(input) {
  const values = {};
  for (const k of MACRO_KEYS) {
    const v = input[k] ?? 0;
    if (!Number.isFinite(v) || v < 0 || v > MAX[k]) throw new RangeError(`Enter a valid value for ${k}.`);
    values[k] = v;
  }
  return values;
}

/** A daily goal: whole numbers above 0. */
export function checkGoals(input) {
  return Object.fromEntries(MACRO_KEYS.map((k) => {
    if (!Number.isFinite(input[k]) || input[k] <= 0 || input[k] > MAX[k]) throw new RangeError(`Enter a ${k} goal above 0.`);
    return [k, Math.round(input[k])];
  }));
}

export function checkAmount(amount) {
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) throw new RangeError('Enter an amount above 0.');
}

export function sumMacros(entries) {
  return Object.fromEntries(MACRO_KEYS.map((k) => [k, round1(entries.reduce((s, e) => s + (Number(e[k]) || 0), 0))]));
}

/** amount = grams for basis '100g', number of portions for basis 'portion'. */
export function scaleMacros(food, amount) {
  const servings = food.basis === '100g' ? amount / 100 : amount;
  const out = Object.fromEntries(MACRO_KEYS.map((k) => [k, round1((food.per[k] || 0) * servings)]));
  return { ...out, servings: Math.round(servings * 100) / 100 };
}

function inRange(value, [min, max], label) {
  if (!Number.isFinite(value) || value < min || value > max) throw new RangeError(`Enter a valid ${label} (${min}–${max}).`);
  return value;
}

/** Mifflin-St Jeor BMR x activity, plus or minus the weekly pace; protein per kg, fat share, rest carbs. */
export function calcGoals({ sex, age, weightKg, heightCm, activity, goal, weeklyPaceKg = 0 }) {
  inRange(age, PROFILE_LIMITS.age, 'age');
  inRange(weightKg, PROFILE_LIMITS.weightKg, 'weight in kg');
  inRange(heightCm, PROFILE_LIMITS.heightCm, 'height in cm');
  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * age + (sex === 'male' ? 5 : -161);
  const aim = age < 18 && goal === 'cut' ? 'maintain' : goal; // no deficit while growing
  const delta = (DIRECTION[aim] ?? 0) * (weeklyPaceKg || 0) * KCAL_PER_KG_WEEK;
  const raw = bmr * (ACTIVITY[activity] ?? ACTIVITY.sedentary) + delta;
  const calories = Math.max(MIN_KCAL[sex] ?? MIN_KCAL.female, Math.round(raw / 10) * 10);
  const protein = Math.round(Math.min((PROTEIN_PER_KG[aim] ?? PROTEIN_PER_KG.maintain) * weightKg, (calories * PROTEIN_MAX_SHARE) / 4));
  const fat = Math.round((calories * (FAT_SHARE[aim] ?? FAT_SHARE.maintain)) / 9);
  const carbs = Math.max(0, Math.round((calories - protein * 4 - fat * 9) / 4));
  return { calories, protein, carbs, fat };
}

export const isBarcode = (s) => /^\d{8,14}$/.test(String(s));

/** Open Food Facts product -> food record, or null if it has no usable nutrition data. */
export function parseProduct(product) {
  const n = product?.nutriments ?? {};
  const num = (v) => (v != null && v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
  const kj = num(n['energy-kj_100g'] ?? n.energy_100g);
  const kcal = num(n['energy-kcal_100g']) ?? (kj == null ? null : kj / 4.184);
  const macros = { protein: num(n.proteins_100g), carbs: num(n.carbohydrates_100g), fat: num(n.fat_100g) };
  if (kcal == null && Object.values(macros).every((v) => v == null)) return null;
  const code = String(product.code ?? '');
  const brand = [product.brands].flat().join(',').split(',')[0].trim().replace(/^[a-z]{2}:/, '');
  const name = String(product.product_name || '').trim() || 'Unknown product';
  const grams = num(product.serving_quantity);
  return {
    id: `off-${code}`,
    barcode: code,
    name: (brand ? `${name} (${brand})` : name).slice(0, 120),
    basis: '100g',
    ...(grams ? { servingGrams: grams } : {}),
    // null = unknown: the user has to enter it before logging (tracker.logFood refuses it)
    per: { calories: kcal == null ? null : round1(kcal),protein: round1(macros.protein), carbs: round1(macros.carbs), fat: round1(macros.fat) },
  };
}
