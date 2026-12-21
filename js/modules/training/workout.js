// Workout mode: set logging with previous-session reference and rest timer. Owner: Training Developer.
import { matchExercise } from '../../core/exercises.js';
import { fromDisplayWeight, repsText, toDisplayWeight } from './logic.js';
import { formatters, PR_LABELS } from './format.js';

// What to type into the weight field, where it is not simply the weight on the bar.
const LOAD_HINTS = { dumbbell: 'Weight per dumbbell', bodyweight: 'Added weight only, empty = bodyweight' };

/** Renders the running workout into root. Returns a cleanup function (stops the clock). */
export function renderWorkout(root, ctx, svc) {
  const { ui } = ctx;
  if (!svc.active()) return () => {}; // the module's redirect() leads to the plans
  const f = formatters(ctx);
  // from finished workouts only, so it stays the same while this one is running
  const suggestions = svc.active().exercises.map((_, i) => svc.suggestion(i, f.units));

  const clock = ui.h('p', {});
  const restTime = ui.h('strong', { class: 'training-rest__time' });
  const restBar = ui.h('div', { class: 'training-rest', role: 'timer', 'aria-label': 'Rest timer' },
    ui.h('span', {}, 'Rest'), restTime,
    ui.button({ label: '−15s', size: 'sm', onClick: () => { svc.adjustRest(-15); tick(); } }),
    ui.button({ label: '+15s', size: 'sm', onClick: () => { svc.adjustRest(15); tick(); } }),
    ui.button({ label: 'Skip', size: 'sm', variant: 'ghost', onClick: () => { svc.clearRest(); tick(); } }));
  const body = ui.h('div', { class: 'training-stack' });

  let wasResting = false;
  function tick() {
    const a = svc.active();
    if (!a) return;
    clock.textContent = `${a.planName} · ${ui.fmtDuration((Date.now() - a.startedAt) / 1000)}`;
    const left = a.restEndsAt ? (a.restEndsAt - Date.now()) / 1000 : 0;
    if (a.restEndsAt && left <= 0) {
      svc.clearRest();
      if (wasResting) { ui.toast('Rest over – next set!', { variant: 'success' }); navigator.vibrate?.(200); }
    }
    wasResting = left > 0;
    restBar.hidden = !wasResting;
    restTime.textContent = ui.fmtDuration(Math.ceil(left));
  }

  /** More than 4 × bodyweight (300 kg without one) and more than this exercise ever had: probably a typo. */
  function implausible(ex, weightKg) {
    const bodyweight = ctx.profile?.latestBodyweight()?.weightKg;
    const usual = [...ex.previous, ...(svc.active()?.exercises.find((e) => e.exerciseId === ex.exerciseId)?.sets.filter((s) => s.done) ?? [])];
    return weightKg > (bodyweight ? bodyweight * 4 : 300) && weightKg > Math.max(0, ...usual.map((s) => s.weightKg));
  }

  function setRow(a, ex, exIndex, set, setIndex, prs) {
    const label = `${ex.name} set ${setIndex + 1}`;
    const ref = ex.previous[setIndex];
    const added = matchExercise(ex.name)?.load === 'bodyweight'; // pull-ups, dips
    const read = () => ({
      weightKg: weight.value.trim() === '' ? null : fromDisplayWeight(ui.parseNumber(weight.value), f.units),
      reps: reps.value.trim() === '' ? null : ui.parseNumber(reps.value),
    });
    const save = () => svc.setDraft(exIndex, setIndex, read());
    const weight = ui.numberInput({ min: '0', placeholder: added ? `+${f.units}` : f.units, disabled: set.done, 'aria-label': `${label} weight in ${f.units}`,
      value: set.weightKg == null ? '' : ui.inputValue(toDisplayWeight(set.weightKg, f.units)), onInput: save });
    const reps = ui.numberInput({ min: '1', step: '1', inputmode: 'numeric', placeholder: 'reps', disabled: set.done,
      'aria-label': `${label} reps`, value: set.reps == null ? '' : String(set.reps), onInput: save });
    const check = ui.h('button', { type: 'button', class: 'training-check', 'aria-pressed': String(set.done), 'aria-label': `${label} done`,
      onClick: async () => {
        try {
          if (set.done) svc.unlogSet(exIndex, setIndex);
          else {
            const v = read();
            const weightKg = v.weightKg ?? 0; // empty weight = bodyweight
            if (implausible(ex, weightKg) && !await ui.confirmDialog({
              title: 'Check the weight', confirmLabel: 'Log it',
              text: `${f.weight(weightKg)} for ${ex.name}? That is far more than usual. A typing error would change your rank.`,
            })) return;
            svc.logSet(exIndex, setIndex, { weightKg, reps: v.reps });
            if (v.weightKg === null && !added) ui.toast(`No weight entered: set ${setIndex + 1} is logged as bodyweight (0 kg).`, { variant: 'warning' });
          }
        } catch (e) { ui.toast(e.message, { variant: 'warning' }); return; }
        render(); tick();
      } }, '✓');
    // "Previous" column: last session's set; tapping it copies weight and reps into this set.
    const refWeight = ref && ui.fmt(toDisplayWeight(ref.weightKg, f.units), 2);
    const refText = !ref ? '–' : `${!added ? refWeight : ref.weightKg > 0 ? `+${refWeight}` : 'BW'} × ${ref.reps}`;
    const previous = ref && !set.done
      ? ui.h('button', { type: 'button', class: 'training-set__prev', 'aria-label': `Use last time for ${label}: ${f.set(ref, ex.name)}`,
        onClick: () => {
          weight.value = ui.inputValue(toDisplayWeight(ref.weightKg, f.units));
          reps.value = String(ref.reps);
          save();
        } }, refText)
      : ui.h('span', { class: 'training-set__prev', 'aria-label': ref ? `Last time: ${f.set(ref, ex.name)}` : 'No previous set' }, refText);
    return ui.h('div', { class: ['training-set', set.done && 'training-set--done'] },
      ui.h('span', { class: 'training-set__no' }, String(setIndex + 1)), previous, weight, reps, check,
      prs.length ? ui.h('div', { class: 'training-set__ref' }, prs.map((p) => ui.chip(`🏆 ${PR_LABELS[p.kind]}`, { accent: true }))) : null);
  }

  /** "Today 45 kg × 8", what it is based on and why; "Use" fills it into the open sets nobody typed into. */
  function suggestionBox(ex, exIndex) {
    const s = suggestions[exIndex];
    if (!s) return null;
    const use = svc.canApply(exIndex, s.sets) ? ui.button({ label: 'Use', size: 'sm', ariaLabel: `Use suggestion for ${ex.name}`, onClick: () => {
      if (!svc.applySuggestion(exIndex, s.sets)) ui.toast('Your own values stay as they are.');
      render();
    } }) : null;
    return ui.h('div', { class: 'training-suggest' },
      ui.h('div', { class: 'training-suggest__text' },
        ui.h('strong', {}, `Today ${f.setList(s.sets, ex.name)}`),
        ui.h('span', {}, `${s.date ? `On ${f.day(s.date)}` : 'Last time'} ${f.setList(s.last, ex.name)}`),
        ui.h('span', {}, s.reason)),
      use);
  }

  function render() {
    const a = svc.active();
    const prs = svc.activeRecords();
    ui.clear(body);
    a.exercises.forEach((ex, exIndex) => {
      const hint = LOAD_HINTS[matchExercise(ex.name)?.load];
      body.append(ui.card({ title: ex.name, subtitle: `Target ${ex.targetSets}×${repsText(ex.targetReps, ex.targetRepsMax)} · rest ${ex.restSec}s`, class: 'training-ex' },
        suggestionBox(ex, exIndex),
        hint ? ui.h('p', { class: 'training-hint' }, hint) : null,
        ui.h('div', { class: 'training-set training-set--head', 'aria-hidden': 'true' },
          ui.h('span', {}, 'Set'), ui.h('span', {}, 'Previous'), ui.h('span', {}, f.units), ui.h('span', {}, 'Reps'), ui.h('span', {}, '✓')),
        ex.sets.map((set, setIndex) => setRow(a, ex, exIndex, set, setIndex,
          prs.filter((p) => p.exerciseId === ex.exerciseId && p.setIndex === setIndex))),
        ui.h('div', { class: 'fq-row' },
          ui.button({ label: '− Set', size: 'sm', variant: 'ghost', ariaLabel: `Remove last set of ${ex.name}`,
            disabled: ex.sets.length < 2 || ex.sets.at(-1).done, onClick: () => { svc.removeSet(exIndex); render(); } }),
          ui.button({ label: '+ Set', size: 'sm', variant: 'ghost', onClick: () => { svc.addSet(exIndex); render(); } }))));
    });
    const done = a.exercises.flatMap((e) => e.sets.filter((s) => s.done));
    const total = a.exercises.reduce((n, e) => n + e.sets.length, 0);
    body.append(
      ui.h('p', { class: 'training-muted' }, `${done.length} of ${total} sets checked off`),
      ui.button({ label: 'Finish workout', variant: 'primary', block: true, disabled: !done.length, onClick: async () => {
        if (done.length < total && !await ui.confirmDialog({ title: 'Finish workout?', text: `${total - done.length} sets are not checked off and will not be saved.`, confirmLabel: 'Finish' })) return;
        const record = svc.finishWorkout();
        // replace: the way back must not lead into the finished workout
        ctx.navigate(`training/finished/${record.id}`, { replace: true });
      } }),
      ui.button({ label: 'Discard workout', variant: 'danger', block: true, onClick: async () => {
        if (!await ui.confirmDialog({ title: 'Discard workout?', text: 'The sets of this workout are deleted.', confirmLabel: 'Discard', danger: true })) return;
        svc.discardWorkout();
        ctx.navigate('training');
      } }));
  }

  root.append(
    ui.h('header', { class: 'fq-screen-head' },
      ui.h('div', {}, ui.h('h1', {}, svc.active().dayName), clock),
      ui.button({ label: 'Back', size: 'sm', variant: 'ghost', onClick: () => ctx.navigate('training') })),
    restBar, body);
  render();
  tick();
  const timer = setInterval(tick, 500);
  return () => clearInterval(timer);
}
