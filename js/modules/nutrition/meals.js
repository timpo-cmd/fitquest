// Saved meals ("My breakfast"): storage and checks, no DOM. Owner: Nutrition Developer.
// Collection meals { id, name, mealGroup, items: [{ id, name, basis: '100g' | 'portion', amount, base }] }
//   amount = grams for '100g', portions for 'portion'; base = { amount, calories, protein, carbs, fat } as it was when saved.
// A meal carries its own values: it knows neither the foods nor the entries it came from, and logging it copies the values.
// So changing a meal or a food never touches a logged entry. Amounts are always scaled from base, so no rounding adds up.
import { MEAL_GROUPS } from '../../core/contract.js';
import { MACRO_KEYS, round1, checkAmount, checkValues } from './logic.js';

const NAME_MAX = 60;
const positive = (n) => Number.isFinite(n) && n > 0;

export const itemValues = ({ base, amount }) => Object.fromEntries(MACRO_KEYS.map((k) => [k, round1((base[k] || 0) * (amount / base.amount))]));

/** A damaged record (hand-edited backup) must not break the screen: it is not offered. */
const isMeal = (m) => typeof m.name === 'string' && MEAL_GROUPS.includes(m.mealGroup) && Array.isArray(m.items) && m.items.length > 0
  && m.items.every((i) => i && typeof i.name === 'string' && positive(i.amount) && positive(i.base?.amount) && MACRO_KEYS.every((k) => Number.isFinite(i.base[k])));

export function createMeals({ db }) {
  const mealsCol = db.collection('meals');
  const foodsCol = db.collection('foods');

  const list = () => mealsCol.where(isMeal).sort((a, b) => a.name.localeCompare(b.name));
  const get = (id) => list().find((m) => m.id === id) ?? null;

  function checkName(name, ownId) {
    const clean = String(name ?? '').trim().slice(0, NAME_MAX);
    if (!clean) throw new RangeError('Enter a name for the meal.');
    if (list().some((m) => m.id !== ownId && m.name.toLowerCase() === clean.toLowerCase())) throw new RangeError(`You already have a meal called “${clean}”.`);
    return clean;
  }

  function itemFrom(entry, i) {
    // entries from before saved meals have no basis and amount: they come from the food and the servings
    const basis = entry.basis ?? (positive(entry.servings) && foodsCol.get(entry.foodId)?.basis === '100g' ? '100g' : 'portion');
    const servings = positive(entry.servings) ? entry.servings : 1;
    const amount = positive(entry.amount) ? entry.amount : basis === '100g' ? round1(servings * 100) || 1 : servings;
    return { id: `i${i + 1}`, name: entry.name, basis, amount, base: { amount, ...Object.fromEntries(MACRO_KEYS.map((k) => [k, entry[k] || 0])) } };
  }

  return {
    list,
    get,
    /** 'My breakfast', or 'My breakfast 2' if that is taken. */
    freeName(name) {
      const taken = new Set(list().map((m) => m.name.toLowerCase()));
      let free = name;
      for (let n = 2; taken.has(free.toLowerCase()); n += 1) free = `${name} ${n}`;
      return free;
    },
    create({ name, mealGroup, entries }) {
      if (!MEAL_GROUPS.includes(mealGroup)) throw new RangeError('Choose a meal.');
      if (!entries.length) throw new RangeError('There is nothing to save.');
      return mealsCol.put({ name: checkName(name), mealGroup, items: entries.map(itemFrom) });
    },
    /** items: [{ id, amount }] = the foods that stay, with their amounts. Everything is checked before the one write. */
    update(id, { name, items }) {
      const meal = get(id);
      if (!meal) throw new RangeError('This meal no longer exists.');
      const next = items.map(({ id: itemId, amount }) => {
        const item = { ...meal.items.find((i) => i.id === itemId), amount };
        checkAmount(amount);
        checkValues(itemValues(item));
        return item;
      });
      if (!next.length) throw new RangeError('A meal needs at least one food. You can delete the whole meal instead.');
      return mealsCol.put({ ...meal, name: checkName(name, id), items: next });
    },
    remove: (id) => mealsCol.remove(id),
  };
}
