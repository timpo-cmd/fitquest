// Summary of a finished workout: right after "Finish workout" and later from the history. Owner: Training Developer.
// Nothing is stored for it: records come from the logged sets, the score part from the ranks module (ctx.workoutSummary,
// docs/CONTRACT.md). So it is still right after a reload and after a set was deleted.
import { formatters } from './format.js';

/** Strength records grouped by exercise, one line each. */
export function recordList(ui, f, records) {
  const byExercise = new Map();
  for (const r of records) byExercise.set(r.exerciseId, [...(byExercise.get(r.exerciseId) ?? []), r]);
  return ui.list([...byExercise.values()].map((list) => ui.listItem({
    title: list[0].exerciseName, meta: list.map((r) => ui.h('div', {}, f.pr(r))) })));
}

/** justFinished: opened by "Finish workout", so "Done" leads to Training; otherwise back to where it was opened from. */
export function renderSummary(root, ctx, svc, id, { justFinished }) {
  const { ui } = ctx;
  const w = svc.workout(id);
  if (!w) { ctx.navigate('training/history'); return; }
  const f = formatters(ctx);
  const records = svc.records().get(id) ?? [];
  const earlier = new Set(svc.workouts().filter((x) => x.startedAt < w.startedAt).map((x) => x.id));
  const parts = ctx.workoutSummary?.({ workoutId: id, earlier }) ?? [];

  root.append(
    ui.screenHead({ title: 'Summary', subtitle: `${w.dayName} · ${f.day(w.date)}` }),
    ui.card({}, ui.h('div', { class: 'fq-grid' },
      ui.stat({ label: 'Duration', value: ui.fmtDuration(w.durationSec) }),
      ui.stat({ label: 'Sets', value: String(w.setCount) }))),
    ...parts,
    ...(records.length ? [ui.card({ title: 'New strength records' }, recordList(ui, f, records))] : []),
    ...(parts.length || records.length ? [] : [ui.card({}, ui.h('p', { class: 'training-muted' }, 'No new bests in this workout. All sets are saved in your history.'))]),
    ui.h('div', { class: 'fq-row' },
      ui.button({ label: 'View workout', onClick: () => ctx.navigate(`training/history/${id}`) }),
      ui.button({ label: 'Done', variant: 'primary', onClick: () => (justFinished ? ctx.navigate('training') : ctx.back(`training/history/${id}`)) })));
}
