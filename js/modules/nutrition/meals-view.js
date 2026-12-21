// Sheets to save and edit a meal. Owner: Nutrition Developer.
// env = { ui, meals, open, attempt, macroLine } of the nutrition screen (views.js).
import { sumMacros } from './logic.js';
import { itemValues } from './meals.js';

export const mealTotals = (meal) => sumMacros(meal.items.map(itemValues));
export const foodCount = (n) => `${n} ${n === 1 ? 'food' : 'foods'}`;

export function saveMealSheet(env, { mealGroup, groupLabel, entries }) {
  const { ui, meals, open, attempt } = env;
  const name = ui.input({ value: meals.freeName(`My ${groupLabel.toLowerCase().replace(/snacks$/, 'snack')}`), maxlength: '60', autocomplete: 'off' });
  const total = sumMacros(entries);
  open('Save as meal', () => ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => {
    e.preventDefault();
    attempt(() => meals.create({ name: name.value, mealGroup, entries }), 'Meal saved');
  } },
  ui.field({ label: 'Name', input: name }),
  ui.list(entries.map((e) => ui.listItem({ title: e.name, meta: env.macroLine(e), trail: `${ui.fmt(e.calories)} kcal` }))),
  ui.h('p', { class: 'fq-card__subtitle' }, `${foodCount(entries.length)} · ${ui.fmt(total.calories)} kcal. You can log them together with one tap.`),
  ui.button({ label: 'Save meal', type: 'submit', variant: 'primary', block: true })));
}

export function editMealSheet(env, meal) {
  const { ui, meals, open, attempt } = env;
  const name = ui.input({ value: meal.name, maxlength: '60', autocomplete: 'off' });
  let rows = meal.items.map((item) => ({ item, input: ui.numberInput({ min: '0', value: ui.inputValue(item.amount) }) }));
  const list = ui.h('ul', { class: 'fq-list' });
  const total = ui.h('p', { class: 'nutrition-preview', 'aria-live': 'polite' });
  const now = ({ item, input }) => {
    const amount = ui.parseNumber(input.value);
    return itemValues({ ...item, amount: amount > 0 ? amount : 0 });
  };
  const count = () => {
    const sum = sumMacros(rows.map(now));
    total.textContent = `${ui.fmt(sum.calories)} kcal · ${env.macroLine(sum)}`;
  };
  function draw() {
    list.replaceChildren(...rows.map((row) => ui.h('li', { class: 'fq-list-item nutrition-meal-item' },
      ui.field({ label: `${row.item.name} (${row.item.basis === '100g' ? 'g' : 'portions'})`, input: row.input }),
      ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${row.item.name} from the meal`,
        onClick: () => { rows = rows.filter((r) => r !== row); draw(); name.focus(); } }, '✕'))));
    count();
  }
  for (const row of rows) row.input.addEventListener('input', count);
  draw();
  open('Edit meal', () => ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => {
    e.preventDefault();
    attempt(() => meals.update(meal.id, { name: name.value, items: rows.map((r) => ({ id: r.item.id, amount: ui.parseNumber(r.input.value) })) }), 'Meal saved');
  } },
  ui.field({ label: 'Name', input: name }), list, total,
  ui.h('p', { class: 'fq-card__subtitle' }, 'Foods you have already logged stay as they are.'),
  ui.button({ label: 'Save changes', type: 'submit', variant: 'primary', block: true }),
  ui.button({ label: 'Delete meal', variant: 'danger', block: true, onClick: async () => {
    if (await ui.confirmDialog({ title: `Delete “${meal.name}”?`, text: 'Only the saved meal is deleted. Foods you have already logged stay as they are.', confirmLabel: 'Delete', danger: true })) {
      attempt(() => meals.remove(meal.id), 'Meal deleted');
    }
  } })));
}
