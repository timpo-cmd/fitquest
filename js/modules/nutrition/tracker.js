// Nutrition data + events. Owner: Nutrition Developer. No DOM, so it runs in node tests.
// Storage (namespace "nutrition"): entries, foods (collections); goals, goalsBasis, reached, closed (docs).
import { MEAL_GROUPS } from '../../core/contract.js';
import { todayKey } from '../../core/ui.js';
import { MACRO_KEYS, sumMacros, scaleMacros, round1, calcGoals } from './logic.js';

export const DEFAULT_GOALS = Object.freeze({ calories: 2200, protein: 130, carbs: 250, fat: 70 });
const MAX = { calories: 20000, protein: 2000, carbs: 2000, fat: 2000 };
const RECENT_LIMIT = 10;
// Profile fields the goals depend on. Bodyweight is left out on purpose: a new weigh-in only offers new goals
// (profile screen), which it asks for by changing goalsRequestedAt.
const BASIS_FIELDS = ['sex', 'heightCm', 'activity', 'goal', 'weeklyPaceKg', 'birthDate', 'age', 'ageAsOf', 'goalsRequestedAt'];

export function createTracker({ db, bus, profile, today = () => todayKey(), now = () => Date.now() }) {
  const entriesCol = db.collection('entries');
  const foodsCol = db.collection('foods');
  const goalsDoc = db.doc('goals');
  const reachedDoc = db.doc('reached');
  const closedDoc = db.doc('closed');
  const basisDoc = db.doc('goalsBasis');

  const goals = () => ({ ...DEFAULT_GOALS, ...goalsDoc.get({}) });
  const entries = (date = today()) => entriesCol.where((e) => e.date === date);
  const totals = (date = today()) => sumMacros(entries(date));

  function checkGoals(date) {
    const all = reachedDoc.get({});
    const done = new Set(all[date] ?? []);
    const t = totals(date);
    const g = goals();
    const fresh = MACRO_KEYS.filter((k) => !done.has(k) && t[k] >= g[k]);
    if (!fresh.length) return;
    // only the last 30 days are remembered
    reachedDoc.set(Object.fromEntries([...Object.entries({ ...all, [date]: [...done, ...fresh] })].sort().slice(-30)));
    for (const macro of fresh) bus.emit('nutrition.goal.reached', { date, macro, value: t[macro], goal: g[macro] });
  }

  function add({ mealGroup, name, values, servings, foodId, viaQuickAdd, viaPhoto }) {
    const date = today();
    const macros = Object.fromEntries(MACRO_KEYS.map((k) => [k, round1(values[k])]));
    const entry = entriesCol.put({ date, mealGroup, name, ...macros, servings, ...(foodId ? { foodId } : {}) });
    bus.emit('nutrition.meal.logged', {
      entryId: entry.id, date, mealGroup, name, ...macros, servings,
      ...(foodId ? { foodId } : {}), ...(viaQuickAdd ? { viaQuickAdd: true } : {}),
      ...(viaPhoto ? { viaPhoto: true } : {}),
    });
    checkGoals(date);
    return entry;
  }

  function assertGroup(mealGroup) {
    if (!MEAL_GROUPS.includes(mealGroup)) throw new RangeError('Choose a meal.');
  }

  /** Create/update the food behind a log so it shows up under recents. */
  function remember(food, amount) {
    const name = food.name.trim();
    const prev = food.id
      ? foodsCol.get(food.id)
      : foodsCol.where((f) => f.basis === food.basis && f.name.toLowerCase() === name.toLowerCase())[0];
    return foodsCol.put({
      ...prev,
      ...(food.id ? { id: food.id } : {}),
      name,
      basis: food.basis,
      per: food.per,
      ...(food.barcode ? { barcode: food.barcode } : {}),
      ...(food.servingGrams ? { servingGrams: food.servingGrams } : {}),
      favorite: prev?.favorite ?? false,
      lastAmount: amount,
      lastUsedAt: now(),
    });
  }

  function logFood(food, { amount, mealGroup }) {
    assertGroup(mealGroup);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000) throw new RangeError('Enter an amount above 0.');
    const kcal = food.per.calories;
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > MAX.calories) throw new RangeError('Enter the calories first: this product has no calorie value.');
    const { servings, ...values } = scaleMacros(food, amount);
    const stored = remember(food, amount);
    return add({ mealGroup, name: stored.name, values, servings, foodId: stored.id });
  }

  function assertValues(input) {
    const values = {};
    for (const k of MACRO_KEYS) {
      const v = input[k] ?? 0;
      if (!Number.isFinite(v) || v < 0 || v > MAX[k]) throw new RangeError(`Enter a valid value for ${k}.`);
      values[k] = v;
    }
    return values;
  }

  /** The confirmed items of one photo. All are checked before the first one is written. */
  function logPhoto(items, { mealGroup }) {
    assertGroup(mealGroup);
    if (!items.length) throw new RangeError('There is nothing to log.');
    const checked = items.map((item) => ({
      name: String(item.name ?? '').trim().slice(0, 120) || 'Photo food',
      values: assertValues(item),
    }));
    return checked.map((c) => add({ mealGroup, ...c, servings: 1, viaPhoto: true }));
  }

  function quickAdd({ mealGroup, name = '', ...input }) {
    assertGroup(mealGroup);
    const values = assertValues(input);
    if (MACRO_KEYS.every((k) => values[k] === 0)) throw new RangeError('Enter calories or at least one macro.');
    const label = String(name).trim().slice(0, 120);
    const food = label ? remember({ name: label, basis: 'portion', per: values }, 1) : null;
    return add({ mealGroup, name: label || 'Quick add', values, servings: 1, foodId: food?.id, viaQuickAdd: true });
  }

  function removeEntry(id) {
    const entry = entriesCol.get(id);
    if (!entry || !entriesCol.remove(id)) return false;
    bus.emit('nutrition.meal.removed', { entryId: id, date: entry.date });
    return true;
  }

  function saveGoals(next, source) {
    const clean = {};
    for (const k of MACRO_KEYS) {
      const v = next[k];
      if (!Number.isFinite(v) || v <= 0 || v > MAX[k]) throw new RangeError(`Enter a ${k} goal above 0.`);
      clean[k] = Math.round(v);
    }
    goalsDoc.set(clean);
    bus.emit('nutrition.goals.updated', source ? { ...clean, source } : clean);
    return clean;
  }

  /** Computes and saves the goals if the profile changed in a way that matters (or `force`). */
  function goalsFromProfile({ force = false } = {}) {
    if (!profile?.isComplete()) return null;
    const p = profile.get();
    const basis = JSON.stringify(BASIS_FIELDS.map((k) => p[k] ?? null));
    if (!force && basisDoc.get(null) === basis) return null;
    const next = calcGoals({ ...p, age: profile.ageOn(), weightKg: profile.latestBodyweight().weightKg });
    basisDoc.set(basis);
    return saveGoals(next, 'profile');
  }
  if (profile) bus.on('profile.updated', () => goalsFromProfile());

  /** Emit nutrition.day.closed once for the latest logged day before today. */
  function closeDay() {
    const date = entriesCol.where((e) => e.date < today()).map((e) => e.date).sort().pop();
    if (!date || date <= closedDoc.get('')) return;
    closedDoc.set(date);
    const t = totals(date);
    const g = goals();
    bus.emit('nutrition.day.closed', { date, ...t, goalsMet: MACRO_KEYS.filter((k) => t[k] >= g[k]) });
  }

  const byRecent = (a, b) => b.lastUsedAt - a.lastUsedAt;

  return {
    goals,
    saveGoals,
    goalsFromProfile,
    hasGoals: () => goalsDoc.get(null) != null,
    entries,
    totals,
    logFood,
    quickAdd,
    logPhoto,
    removeEntry,
    closeDay,
    recents: () => foodsCol.all().sort(byRecent).slice(0, RECENT_LIMIT),
    favorites: () => foodsCol.where((f) => f.favorite).sort((a, b) => a.name.localeCompare(b.name)),
    toggleFavorite(id) {
      const food = foodsCol.get(id);
      return food ? foodsCol.put({ ...food, favorite: !food.favorite }) : null;
    },
  };
}
