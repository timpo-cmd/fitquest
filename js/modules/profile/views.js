// Profile screens: first-start setup, profile editing, bodyweight log. Owner: Onboarding Developer.
// User text only goes through ui.h() children / input values, never innerHTML.
import { parseNumber, inputValue } from '../../core/ui.js';
import { progressChart, lineRuns } from '../../core/chart.js';
import { dayNumber, outlook, pointsIn, trendPoints, FLAT_KG, PERIODS } from './trend.js';
import { draftFrom, parseForm, parseWeight, fromKg, toDisplayWeight, toKg, DEFAULT_PACE, PACES } from './logic.js';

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
  let period = '3'; // of the weight chart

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
      // an untouched goal weight stays exactly as it was typed, also after switching between kg and lb
      if (current?.goalWeightKg != null && draft.goalWeight === inputValue(toDisplayWeight(current.goalWeightKg, units()))) delete patch.goalWeightKg;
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
      setup ? null : numberField(`Goal weight (${units()}, optional)`, 'goalWeight'),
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
      offer);
  }

  /** The latest measurements, below the trend. */
  function weighInsCard() {
    const log = ctx.profile.bodyweightLog();
    if (!log.length) return null;
    return ui.card({ title: 'Weigh-ins', subtitle: log.length > 10 ? `Latest 10 of ${log.length}` : undefined },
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

  // ---------- weight trend ----------
  /** Neutral on purpose: no praise, no blame, no colours for good or bad. */
  function outlookText(o, p) {
    const goal = p.goalWeightKg != null ? weightText(p.goalWeightKg) : '';
    const trend = weightText(o.trendKg);
    return {
      stale: p.goalWeightKg != null ? 'Log your weight to update the forecast.' : 'Log your weight to update the pace.',
      fewData: `Needs a few more weigh-ins: 5 over at least 2 weeks, or 4 over 3 weeks${p.goalWeightKg != null ? ', then a forecast is shown here' : ''}.`,
      noGoal: 'Add a goal weight under “Your details” to see a forecast.',
      underAge: 'Forecasts are only shown from age 18.',
      underweightGoal: `For your height, ${goal} is a BMI below 18.5, which counts as underweight. No forecast is shown for it.`,
      reached: `Goal weight reached: your trend is ${trend}, your goal ${goal}.`,
      passed: `Your trend of ${trend} is ${o.trendKg < p.goalWeightKg ? 'below' : 'above'} your goal weight of ${goal}.`,
      flat: `Your weight is almost steady, so there is no date for ${goal}.`,
      away: `The current trend does not lead towards ${goal}, so there is no date.`,
      far: `At this pace, ${goal} is more than a year away.`,
      forecast: `At this pace: ${goal} around ${o.around}`,
    }[o.state];
  }

  function paceText(kg) {
    const perWeek = (v) => `${ui.fmt(toDisplayWeight(Math.abs(v), units()), 1)} ${units()} per week`;
    return Math.abs(kg) < FLAT_KG - 1e-9 ? `Less than ${perWeek(FLAT_KG)}` : `${kg < 0 ? '−' : '+'}${perWeek(kg)}`;
  }

  function trendCard() {
    const log = ctx.profile.bodyweightLog();
    if (!log.length) return null;
    const p = ctx.profile.get();
    const o = outlook({ log, today: ui.todayKey(), goalWeightKg: p.goalWeightKg ?? null, goal: p.goal, heightCm: p.heightCm, age: ctx.profile.ageOn() });
    const all = trendPoints(log);
    const box = ui.h('div', { class: 'profile-trend' });
    const draw = () => {
      const points = pointsIn(all, period).map((q) => ({ date: q.date, value: toDisplayWeight(q.value, units()), trend: fromKg(q.trend, units()) }));
      const gaps = lineRuns(points.map((q) => dayNumber(q.date))).some((r) => r.gap);
      box.replaceChildren(
        progressChart(ui, points, { title: 'Bodyweight and 7-day trend', axis: (v) => ui.fmt(v, 1), text: (v) => `${ui.fmt(v, 1)} ${units()}`, trend: true }),
        ui.h('ul', { class: 'profile-legend' },
          ui.h('li', {}, ui.h('span', { class: 'profile-legend__point', 'aria-hidden': 'true' }), 'Weigh-in'),
          ui.h('li', {}, ui.h('span', { class: 'profile-legend__line', 'aria-hidden': 'true' }), '7-day average'),
          gaps ? ui.h('li', {}, ui.h('span', { class: 'profile-legend__line profile-legend__line--gap', 'aria-hidden': 'true' }), 'Over 14 days without a weigh-in') : null));
    };
    draw();
    return ui.card({ title: 'Weight trend' },
      ui.segmented({ label: 'Period', value: period, options: Object.entries(PERIODS).map(([value, label]) => ({ value, label })),
        onChange: (v) => { period = v; draw(); } }),
      box,
      ui.h('div', { class: 'profile-outlook' },
        o.pace != null ? ui.h('p', { class: 'profile-pace' }, paceText(o.pace), ui.h('span', {}, ' · last 4 weeks')) : null,
        ui.h('p', {}, outlookText(o, p))));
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
      const goalWeight = parseNumber(draft.goalWeight);
      const stored = ctx.profile.get()?.goalWeightKg;
      const untouched = stored != null && draft.goalWeight === inputValue(toDisplayWeight(stored, draft.weightUnit));
      if (Number.isFinite(goalWeight)) draft.goalWeight = inputValue(toDisplayWeight(untouched ? stored : toKg(goalWeight, draft.weightUnit), units()));
      draft.weightUnit = units();
    }
    ui.clear(root);
    root.append(...(setup
      ? [
        ui.screenHead({ title: 'Welcome to FitQuest', subtitle: 'Once, for your daily goals and strength ranks. Stays on this device.' }),
        // a second device takes the profile from the account instead of typing it again (and overwriting it)
        ctx.account && !ctx.account.signedIn()
          ? ui.button({ label: 'Already use FitQuest? Sign in', block: true, onClick: () => ctx.account.openSignIn() }) : null,
        ui.card({ glow: true, class: 'profile-setup' }, profileForm({ setup })),
      ]
      : [
        ui.screenHead({ title: 'Profile', subtitle: 'Body data, goals and bodyweight' }),
        bodyweightCard(),
        trendCard(),
        weighInsCard(),
        goalsCard(),
        ui.card({ title: 'Your details' }, profileForm({ setup })),
      ].filter(Boolean)).filter(Boolean));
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
