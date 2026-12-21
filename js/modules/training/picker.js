// Exercise picker: a sheet with a search over the exercise library (js/core/exercises.js) plus the user's own exercises.
// Owner: Training Developer.
import { exerciseIdFor, matchExercise, muscleText, searchExercises } from '../../core/exercises.js';

export const MAX_NAME = 60;

/** ownNames: names already used in plans and history. onPick(name) runs after the sheet has closed; closing it picks nothing. */
export function openPicker(ctx, { ownNames = [], onPick }) {
  const { ui } = ctx;
  let sheet = null;
  const pick = (name) => { sheet.close(); onPick(name); };
  const list = ui.h('ul', { class: 'fq-list training-picker__list' });
  const status = ui.h('p', { class: 'training-muted', role: 'status' });
  const own = ui.h('div', {});

  function render(query) {
    const rows = searchExercises(query, ownNames);
    ui.clear(list);
    list.append(...rows.map(({ name, entry }) => ui.h('li', {},
      ui.h('button', { type: 'button', class: 'training-picker__item', onClick: () => pick(name) },
        ui.h('span', { class: 'training-picker__text' },
          ui.h('span', { class: 'training-picker__name' }, name),
          ui.h('span', { class: 'training-picker__meta' }, entry ? muscleText(entry) : 'Your own exercise')),
        entry?.standard ? ui.chip('Rank', { accent: true }) : null))));
    status.textContent = rows.length ? '' : 'No exercise found.';
    // a name the library knows (also with a typo) would become that exercise anyway, so it is not offered as an own one
    const name = query.trim().replace(/\s+/g, ' ');
    const exists = matchExercise(name) || rows.some((r) => exerciseIdFor(r.name) === exerciseIdFor(name));
    ui.clear(own);
    if (name && !exists) own.append(ui.button({ label: `Add “${name}” as your own exercise`, block: true, onClick: () => pick(name) }));
  }

  const search = ui.input({ type: 'search', placeholder: 'Name or muscle, e.g. bench or back', maxlength: String(MAX_NAME), autocomplete: 'off',
    'aria-label': 'Search exercises', onInput: (e) => render(e.target.value) });
  render('');
  sheet = ui.sheet({ title: 'Choose exercise', content: ui.h('div', { class: 'training-picker' },
    ui.h('div', { class: 'training-picker__search' }, search), list, status, own) });
  return sheet;
}
