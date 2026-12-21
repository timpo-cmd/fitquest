// Nutrition data + events. Owner: Nutrition Developer. No DOM, so it runs in node tests.
// Everything that belongs to one tap is written in one db.transaction: all of it or nothing. Events follow after that.
// Storage (namespace "nutrition"): entries, foods, meals (collections, meals: see meals.js); goals, goalsBasis, reached, closed (docs).
import { MEAL_GROUPS } from '../../core/contract.js';
import { todayKey } from '../../core/ui.js';
import { MACRO_KEYS, MAX, sumMacros, scaleMacros, round1, calcGoals, checkAmount, checkGoals, checkValues } from './logic.js';
import { createMeals, itemValues } from './meals.js';

export const DEFAULT_GOALS = Object.freeze({ calories: 2200, protein: 130, carbs: 250, fat: 70 });
const RECENT_LIMIT = 10;
// Profile fields the goals depend on. Bodyweight is left out on purpose: a new weigh-in only offers new goals
// (profile screen), which it asks for by changing goalsRequestedAt.
const BASIS_FIELDS = ['sex', 'heightCm', 'activity', 'goal', 'weeklyPaceKg', 'birthDate', 'age', 'ageAsOf', 'goalsRequestedAt'];

export function createTracker({ db, bus, profile, today = () => todayKey(), now = () => Date.now() }) {
  const entriesCol = db.collection('entries');
  const foodsCol = db.collection('foods');
  const meals = createMeals({ db });
  const goalsDoc = db.doc('goals');
  const reachedDoc = db.doc('reached');
  const closedDoc = db.doc('closed');
  const basisDoc = db.doc('goalsBasis');

  const goals = () => ({ ...DEFAULT_GOALS, ...goalsDoc.get({}) });
  const entries = (date = today()) => entriesCol.where((e) => e.date === date);
  const totals = (date = today()) => sumMacros(entries(date));

  /** Remembers the macros that reached their goal today for the first time. Returns the events to send. */
  function markReached(date) {
    const all = reachedDoc.get({});
    const done = new Set(all[date] ?? []);
    const t = totals(date);
    const g = goals();
    const fresh = MACRO_KEYS.filter((k) => !done.has(k) && t[k] >= g[k]);
    // only the last 30 days are remembered
    if (fresh.length) reachedDoc.set(Object.fromEntries([...Object.entries({ ...all, [date]: [...done, ...fresh] })].sort().slice(-30)));
    return fresh.map((macro) => ({ date, macro, value: t[macro], goal: g[macro] }));
  }

  /**
   * Logs the (checked) items of one tap. All or nothing: if storing fails, everything is as before and nobody was told.
   * items: [{ name, values, servings, food?, basis?, amount? }], food = { food, amount } to remember under recents
   */
  function addAll(items, { mealGroup, viaQuickAdd, viaPhoto }) {
    const date = today();
    const at = now();
    const { stored, reached } = db.transaction(() => {
      const list = items.map(({ name, values, servings, food, basis, amount }, i) => {
        const known = food ? remember(food.food, food.amount) : null;
        const macros = Object.fromEntries(MACRO_KEYS.map((k) => [k, round1(values[k])]));
        // one millisecond apart: entries are listed by createdAt, so the foods of a meal keep their order
        return entriesCol.put({ createdAt: at + i, date, mealGroup, name: known?.name ?? name, ...macros, servings,
          ...(basis ? { basis, amount } : {}), ...(known ? { foodId: known.id } : {}) });
      });
      return { stored: list, reached: markReached(date) };
    });
    for (const e of stored) {
      bus.emit('nutrition.meal.logged', {
        entryId: e.id, date, mealGroup, name: e.name, ...Object.fromEntries(MACRO_KEYS.map((k) => [k, e[k]])), servings: e.servings,
        ...(e.foodId ? { foodId: e.foodId } : {}), ...(viaQuickAdd ? { viaQuickAdd: true } : {}),
        ...(viaPhoto ? { viaPhoto: true } : {}),
      });
    }
    for (const r of reached) bus.emit('nutrition.goal.reached', r);
    return stored;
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
    checkAmount(amount);
    const kcal = food.per.calories;
    if (!Number.isFinite(kcal) || kcal < 0 || kcal > MAX.calories) throw new RangeError('Enter the calories first: this product has no calorie value.');
    const { servings, ...values } = scaleMacros(food, amount);
    return addAll([{ values, servings, basis: food.basis, amount, food: { food, amount } }], { mealGroup })[0];
  }

  /** The confirmed items of one photo. All are checked before the first one is written. */
  function logPhoto(items, { mealGroup }) {
    assertGroup(mealGroup);
    if (!items.length) throw new RangeError('There is nothing to log.');
    const checked = items.map((item) => ({
      name: String(item.name ?? '').trim().slice(0, 120) || 'Photo food',
      values: checkValues(item),
    }));
    return addAll(checked.map((c) => ({ ...c, servings: 1 })), { mealGroup, viaPhoto: true });
  }

  /** All foods of a saved meal, by default into the meal of the day it was saved from. */
  function logMeal(id, { mealGroup } = {}) {
    const meal = meals.get(id);
    if (!meal) throw new RangeError('This meal no longer exists.');
    const group = mealGroup ?? meal.mealGroup;
    assertGroup(group);
    return addAll(meal.items.map((item) => ({
      name: item.name, values: checkValues(itemValues(item)), basis: item.basis, amount: item.amount,
      servings: Math.round((item.basis === '100g' ? item.amount / 100 : item.amount) * 100) / 100,
    })), { mealGroup: group });
  }

  function quickAdd({ mealGroup, name = '', ...input }) {
    assertGroup(mealGroup);
    const values = checkValues(input);
    if (MACRO_KEYS.every((k) => values[k] === 0)) throw new RangeError('Enter calories or at least one macro.');
    const label = String(name).trim().slice(0, 120);
    const food = label ? { food: { name: label, basis: 'portion', per: values }, amount: 1 } : null;
    return addAll([{ name: 'Quick add', values, servings: 1, food }], { mealGroup, viaQuickAdd: true })[0];
  }

  /** Removes these entries together. Ids that are already gone are skipped. Returns how many were removed. */
  function removeEntries(ids) {
    const gone = db.transaction(() => ids.map((id) => entriesCol.get(id)).filter((e) => e && entriesCol.remove(e.id)));
    for (const e of gone) bus.emit('nutrition.meal.removed', { entryId: e.id, date: e.date });
    return gone.length;
  }

  function saveGoals(next, source) {
    const clean = checkGoals(next);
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
    logMeal,
    meals,
    removeEntry: (id) => removeEntries([id]) > 0,
    removeEntries,
    entriesBetween: (from, to) => entriesCol.where((e) => e.date >= from && e.date <= to),
    firstDate: () => entriesCol.all().reduce((min, e) => (min && min <= e.date ? min : e.date), null),
    closeDay,
    recents: () => foodsCol.all().sort(byRecent).slice(0, RECENT_LIMIT),
    favorites: () => foodsCol.where((f) => f.favorite).sort((a, b) => a.name.localeCompare(b.name)),
    toggleFavorite(id) {
      const food = foodsCol.get(id);
      return food ? foodsCol.put({ ...food, favorite: !food.favorite }) : null;
    },
  };
}
