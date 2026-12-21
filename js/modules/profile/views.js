// Profile screens: first-start setup, profile editing, bodyweight log. Owner: Onboarding Developer.
// User text only goes through ui.h() children / input values, never innerHTML.
import { parseNumber, inputValue } from '../../core/ui.js';
import { draftFrom, parseForm, parseWeight, toDisplayWeight, toKg, DEFAULT_PACE, PACES } from './logic.js';

const ACTIVITIES = {
  sedentary: 'Mostly sitting', light: 'Light (1–2 workouts/week)', moderate: 'Moderate (3–5 workouts/week)',
  active: 'Active (6–7 workouts/week)', athlete: 'Athlete / physical job',
};
const DAY = { day: 'numeric', month: 'short', year: 'numeric' };
/** From this difference on, the bodyweight card offers new goals. */
const OFFER_FROM_KG = 0.5;

export function createViews() {
  let ctx = null;
  let ui = null;
  let root = null;
  let draft = null; // kept across re-renders; the setup draft also survives leaving the screen
  let errors = [];
  let off = null;

  const units = () => ctx.settings.get().units;
  const weightText = (kg) => `${ui.fmt(toDisplayWeight(kg, units()), 1)} ${units()}`;
  const targets = () => ctx.db.doc('targets').get(null); // written by profile.js on nutrition.goals.updated

  /** Runs a profile write; toasts the new goals if nutrition computed some. */
  function write(action, message) {
    const before = targets()?.updatedAt;
    try { action(); }
    catch (e) { ui.toast(e.message, { variant: 'danger' }); return false; }
    const t = targets();
    if (t && t.updatedAt !== before) {
      ui.toast(`Daily goals: ${ui.fmt(t.calories)} kcal · P ${t.protein} g · C ${t.carbs} g · F ${t.fat} g`, { variant: 'success', duration: 5000 });
    } else if (message) ui.toast(message, { variant: 'success' });
    return true;
  }

  // nutrition recalculates whenever this stamp changes (strictly increasing, also within one millisecond)
  const recalculate = () => write(() => ctx.profile.save({
    goalsRequestedAt: Math.max(Date.now(), (ctx.profile.get()?.goalsRequestedAt ?? 0) + 1),
  }));

  // ---------- form ----------
  function clearErrors() {
    errors = [];
    root?.querySelector('.profile-errors')?.replaceChildren();
  }

  function textField(label, key, props = {}) {
    const el = ui.input({ value: draft[key], ...props });
    el.addEventListener('input', () => { draft[key] = el.value; });
    return ui.field({ label, input: el });
  }
  const numberField = (label, key) => textField(label, key, { inputmode: 'decimal', autocomplete: 'off' });

  /** entries: [value, text] pairs in display order (object keys would put "1" before "0.25"). */
  function selectField(label, entries, value, onInput) {
    const el = ui.h('select', { class: 'fq-input' }, entries.map(([v, text]) => ui.h('option', { value: v }, text)));
    el.value = value;
    el.addEventListener('input', () => onInput(el.value));
    return ui.field({ label, input: el });
  }

  /** Not ui.field(): a <label> around buttons would press the first one when its text is tapped. */
  function choice(label, key, options, onChange) {
    return ui.h('div', { class: 'fq-field' },
      ui.h('span', { class: 'fq-field__label' }, label),
      ui.segmented({ label, value: draft[key], options, onChange: (v) => { draft[key] = v; clearErrors(); onChange?.(v); } }));
  }

  function paceField() {
    const values = [...new Set([...PACES, draft.pace].filter((v) => v > 0))].sort((a, b) => a - b);
    const options = values.map((v) => [String(v), `${ui.fmt(units() === 'lb' ? v / 0.45359237 : v, 2)} ${units()} per week`]);
    return selectField('Weekly pace', options, String(draft.pace || 0.5), (v) => { draft.pace = Number(v); });
  }

  function profileForm({ setup }) {
    let pace = paceField();
    pace.hidden = draft.goal === 'maintain';
    const onGoal = (goal) => {
      if (goal !== 'maintain') draft.pace = DEFAULT_PACE[goal];
      const next = paceField();
      next.hidden = goal === 'maintain';
      pace.replaceChildren(...next.childNodes);
      pace.hidden = next.hidden;
    };
    const problems = ui.h('div', { class: 'profile-errors', role: 'alert' }, errors.map((e) => ui.h('p', {}, e)));

    function submit() {
      const parsed = parseForm(draft, { units: units(), requireWeight: setup });
      errors = parsed.errors;
      problems.replaceChildren(...errors.map((e) => ui.h('p', {}, e)));
      if (errors.length) return;
      const current = ctx.profile.get();
      const patch = { ...parsed.patch };
      // an unchanged age keeps the day it was given, so it goes on counting from there
      if (!setup && !patch.birthDate && !current.birthDate && patch.age === ctx.profile.ageOn()) delete patch.age;
      if (!setup) {
        if (write(() => ctx.profile.save(patch), 'Profile saved')) { draft = null; render(); }
        return;
      }
      const done = write(() => {
        ctx.profile.logBodyweight(parsed.weightKg, { source: 'onboarding' });
        ctx.profile.save({ ...patch, completedAt: Date.now() });
      }, 'Profile saved');
      if (done) { draft = null; ctx.navigate('nutrition'); }
    }

    return ui.h('form', { class: 'fq-form', novalidate: true, onInput: clearErrors, onSubmit: (e) => { e.preventDefault(); submit(); } },
      textField('Name (optional)', 'name', { maxlength: '40', autocomplete: 'given-name' }),
      choice('Sex', 'sex', [{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]),
      ui.h('div', { class: 'fq-grid' },
        numberField('Age', 'age'),
        textField('or birth date', 'birthDate', { type: 'date' })),
      ui.h('div', { class: 'fq-grid' },
        numberField('Height (cm)', 'heightCm'),
        setup ? numberField(`Weight (${units()})`, 'weight') : null),
      selectField('Activity', Object.entries(ACTIVITIES), draft.activity, (v) => { draft.activity = v; }),
      choice('Goal', 'goal', [{ value: 'cut', label: 'Cut' }, { value: 'maintain', label: 'Maintain' }, { value: 'bulk', label: 'Bulk' }], onGoal),
      pace,
      problems,
      ui.button({ label: setup ? 'Save and start' : 'Save changes', type: 'submit', variant: 'primary', block: true }),
      ui.h('p', { class: 'fq-card__subtitle' }, 'Calories and macros are estimates (Mifflin-St Jeor), not medical advice. Under 18, no calorie deficit is applied.'));
  }

  // ---------- goals + bodyweight ----------
  function goalsCard() {
    const t = targets();
    return ui.card({
      title: 'Daily goals',
      subtitle: t ? `Last calculated: ${ui.fmt(t.calories)} kcal · P ${t.protein} g · C ${t.carbs} g · F ${t.fat} g` : 'Calculated from your profile and latest weight.',
    }, ui.button({ label: 'Recalculate goals', block: true, onClick: () => { if (recalculate()) render(); } }));
  }

  function bodyweightCard() {
    const log = ctx.profile.bodyweightLog();
    const latest = log.at(-1);
    const basis = targets()?.weightKg;
    const input = ui.numberInput({ min: '0' });
    const save = () => {
      const { kg, error } = parseWeight(input.value, units());
      if (error) { ui.toast(error, { variant: 'danger' }); return; }
      // one entry per day: say so when this one replaces today's
      const message = latest?.date === ui.todayKey() ? 'Today\u2019s weight updated' : 'Weight logged';
      if (write(() => ctx.profile.logBodyweight(kg, { source: 'manual' }), message)) render();
    };
    const offer = latest && basis != null && Math.abs(latest.weightKg - basis) >= OFFER_FROM_KG
      ? ui.h('div', { class: 'profile-offer', role: 'status' },
        ui.h('p', {}, `Your goals were calculated with ${weightText(basis)}, you now weigh ${weightText(latest.weightKg)}.`),
        ui.button({ label: 'Recalculate with new weight', variant: 'primary', block: true, onClick: () => { if (recalculate()) render(); } }))
      : null;

    return ui.card({ title: 'Bodyweight', subtitle: latest ? `Latest: ${weightText(latest.weightKg)} (${ui.fmtDate(latest.date, DAY)})` : 'No entry yet' },
      ui.h('form', { class: 'fq-form', novalidate: true, onSubmit: (e) => { e.preventDefault(); save(); } },
        ui.field({ label: `Bodyweight today (${units()})`, input }),
        ui.button({ label: 'Log weight', type: 'submit', block: true })),
      offer,
      ui.list(log.slice(-10).reverse().map((entry) => ui.listItem({
        title: weightText(entry.weightKg),
        meta: ui.fmtDate(entry.date, DAY),
        // ranks and goals need a bodyweight: the last remaining entry stays
        trail: log.length > 1 ? ui.h('button', {
          type: 'button', class: 'icon-btn profile-remove', 'aria-label': `Remove weight of ${entry.date}`,
          onClick: () => { ctx.profile.removeBodyweight(entry.date); render(); },
        }, '✕') : null,
      }))));
  }

  // ---------- screen ----------
  function render() {
    if (!root) return;
    const setup = !ctx.profile.isComplete();
    const latest = ctx.profile.latestBodyweight();
    draft ??= draftFrom(ctx.profile.get(), latest, units());
    if (draft.weightUnit !== units()) {
      const typed = parseNumber(draft.weight);
      if (Number.isFinite(typed)) draft.weight = inputValue(toDisplayWeight(toKg(typed, draft.weightUnit), units()));
      draft.weightUnit = units();
    }
    ui.clear(root);
    root.append(...(setup
      ? [
        ui.screenHead({ title: 'Welcome to FitQuest', subtitle: 'Once, for your daily goals and strength ranks. Stays on this device.' }),
        ui.card({ glow: true, class: 'profile-setup' }, profileForm({ setup })),
      ]
      : [
        ui.screenHead({ title: 'Profile', subtitle: 'Body data, goals and bodyweight' }),
        bodyweightCard(),
        goalsCard(),
        ui.card({ title: 'Your details' }, profileForm({ setup })),
      ]));
  }

  return {
    mount(el, context) {
      root = el; ctx = context; ui = context.ui;
      errors = [];
      if (ctx.profile.isComplete()) draft = null;
      off = ctx.bus.on('app.settings.changed', render);
      render();
    },
    unmount() {
      off?.();
      off = null;
      root = null;
    },
  };
}
