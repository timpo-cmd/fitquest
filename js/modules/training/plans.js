// Plans list and plan editor. Owner: Training Developer.

const newExercise = () => ({ name: '', sets: 3, reps: 8, restSec: 90 });

// Offered while typing; all of them have a strength rank (tests check against the ranks module).
const EXERCISE_NAMES = ['Bankdrücken', 'Kniebeuge', 'Kreuzheben', 'Schulterdrücken', 'Langhantelrudern', 'Schrägbankdrücken',
  'Frontkniebeuge', 'Rumänisches Kreuzheben', 'Hip Thrust', 'Beinpresse', 'Bench press', 'Squat', 'Deadlift',
  'Overhead press', 'Barbell row', 'Incline bench press', 'Front squat', 'Romanian deadlift', 'Leg press'];

export function renderPlans(box, ctx, svc) {
  const { ui } = ctx;
  const running = svc.active();
  const plans = svc.plans();
  const newBtn = () => ui.button({ label: 'New plan', variant: 'primary', block: true, onClick: () => ctx.navigate('training/plan/new') });

  if (!plans.length) {
    box.append(ui.card({ glow: true }, ui.emptyState({ title: 'No plans yet', text: 'Create a plan with training days and exercises.', action: newBtn() })));
    return;
  }
  for (const plan of plans) {
    box.append(ui.card({
      title: plan.name,
      actions: ui.button({ label: 'Edit', size: 'sm', variant: 'ghost', ariaLabel: `Edit plan ${plan.name}`, onClick: () => ctx.navigate(`training/plan/${plan.id}`) }),
    }, ui.list(plan.days.map((day) => ui.listItem({
      title: day.name,
      meta: day.exercises.map((e) => `${e.name} ${e.sets}×${e.reps}`).join(' · '),
      trail: ui.button({
        label: 'Start', size: 'sm', variant: 'primary', disabled: !!running, ariaLabel: `Start ${plan.name} ${day.name}`,
        onClick: () => { svc.startWorkout(plan.id, day.id); ctx.navigate('training/workout'); },
      }),
    })))));
  }
  box.append(newBtn());
}

export function renderEditor(root, ctx, svc, planId) {
  const { ui } = ctx;
  const existing = planId === 'new' ? null : svc.plan(planId);
  if (planId !== 'new' && !existing) { ctx.navigate('training'); return; }
  // unsaved input survives a tab switch or a reload (one draft, device-local)
  const draftDoc = ctx.db.doc('planDraft', { local: true });
  const stored = draftDoc.get(null);
  const restored = stored?.planId === planId ? stored.draft : null;
  const draft = restored ?? (existing ? structuredClone(existing) : { name: '', days: [{ name: 'Day 1', exercises: [newExercise()] }] });
  const keep = () => draftDoc.set({ planId, draft });
  const leave = () => { draftDoc.set(null); ctx.navigate('training'); };

  const textInput = (obj, key, label, placeholder, list) => ui.field({ label, input: ui.input({
    value: obj[key], placeholder, list, maxlength: '60', onInput: (e) => { obj[key] = e.target.value; } }) });
  const numField = (obj, key, label, step = '1') => ui.field({ label, input: ui.numberInput({
    value: Number.isFinite(obj[key]) ? String(obj[key]) : '', min: '0', step, inputmode: 'numeric',
    onInput: (e) => { obj[key] = e.target.value.trim() === '' ? 0 : ui.parseNumber(e.target.value); } }) });

  const form = ui.h('div', { class: 'fq-form' });
  const render = () => {
    ui.clear(form);
    form.append(textInput(draft, 'name', 'Plan name', 'e.g. Push / Pull / Legs'));
    draft.days.forEach((day, di) => {
      form.append(ui.card({
        title: `Day ${di + 1}`,
        actions: draft.days.length > 1 ? ui.button({ label: 'Remove day', size: 'sm', variant: 'ghost', onClick: () => { draft.days.splice(di, 1); keep(); render(); } }) : null,
      }, ui.h('div', { class: 'fq-form' },
        textInput(day, 'name', 'Day name', 'e.g. Push'),
        day.exercises.map((ex, ei) => ui.h('fieldset', { class: 'training-ex-edit' },
          ui.h('legend', { class: 'visually-hidden' }, `Exercise ${ei + 1}`),
          ui.h('div', { class: 'training-ex-edit__head' },
            textInput(ex, 'name', `Exercise ${ei + 1}`, 'e.g. Bench press', 'training-exercise-names'),
            ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Remove exercise ${ei + 1}`,
              onClick: () => { day.exercises.splice(ei, 1); keep(); render(); } }, '✕')),
          ui.h('div', { class: 'fq-grid training-grid-3' },
            numField(ex, 'sets', 'Sets'), numField(ex, 'reps', 'Reps'), numField(ex, 'restSec', 'Rest (s)', '15')))),
        ui.button({ label: '+ Exercise', size: 'sm', onClick: () => { day.exercises.push(newExercise()); keep(); render(); } }))));
    });
    form.append(ui.button({ label: '+ Day', onClick: () => { draft.days.push({ name: `Day ${draft.days.length + 1}`, exercises: [newExercise()] }); keep(); render(); } }));
  };
  render();
  form.addEventListener('input', keep);

  const error = ui.h('p', { class: 'training-error', role: 'alert' });
  // filter: append() would print a missing button as the text "null"
  root.append(...[
    ui.screenHead({ title: existing ? 'Edit plan' : 'New plan', actions: ui.button({ label: 'Cancel', variant: 'ghost', size: 'sm', onClick: leave }) }),
    restored ? ui.h('p', { class: 'training-muted' }, 'Unsaved changes restored. Cancel discards them.') : null,
    form, error,
    ui.h('p', { class: 'training-muted' }, 'Strength ranks exist for barbell lifts and the leg press: pick a suggested name. Other exercises are tracked without a rank.'),
    ui.h('datalist', { id: 'training-exercise-names' }, EXERCISE_NAMES.map((name) => ui.h('option', { value: name }))),
    ui.button({ label: 'Save plan', variant: 'primary', block: true, onClick: () => {
      try { svc.savePlan(draft); } catch (e) { error.textContent = e.message; return; }
      ui.toast('Plan saved', { variant: 'success' });
      leave();
    } }),
    existing ? ui.button({ label: 'Delete plan', variant: 'danger', block: true, onClick: async () => {
      if (!await ui.confirmDialog({ title: 'Delete plan?', text: `"${existing.name}" will be removed. Your workout history stays.`, confirmLabel: 'Delete', danger: true })) return;
      svc.deletePlan(existing.id);
      leave();
    } }) : null,
  ].filter(Boolean));
}
