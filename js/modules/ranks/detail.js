// Detail page of one exercise (#/progress/<exercise key>): chart, best sets, rank-ups, all logged sets. Owner: Rank Developer.
// Everything comes from the entry of this exercise in the computeRanks() view, the same one the Ranks tab shows.
import { DAY, exerciseHead, rankLine, rankUpList, setWeight, weightFormat } from './views.js';
import { progressChart } from '../../core/chart.js';

const E1RM_NOTE = { bodyweight: ' incl. bodyweight', dumbbell: ' per dumbbell' };

function chartCard(ctx, e, state) {
  const { ui } = ctx;
  const w = weightFormat(ctx);
  const days = [...e.history].reverse();
  const metrics = {
    score: { label: 'Strength score', title: 'Strength score', subtitle: 'Best set of each training day, 1–1000',
      points: days.filter((d) => d.score !== null).map((d) => ({ date: d.date, value: d.score })),
      axis: (v) => ui.fmt(v), text: (v) => ui.fmt(v) },
    e1rm: { label: 'Est. 1RM', title: `Estimated 1RM${E1RM_NOTE[e.load] ?? ''}`, subtitle: 'Best set of each training day',
      points: days.filter((d) => d.e1rm > 0).map((d) => ({ date: d.date, value: w.number(d.e1rm) })),
      axis: (v) => ui.fmt(v, 1), text: (v) => `${ui.fmt(v, 1)} ${w.units}` },
  };
  const offered = Object.keys(metrics).filter((k) => k !== 'score' || e.thresholds);
  const box = ui.h('div', { class: 'ranks-stack' });
  const draw = () => {
    ui.clear(box);
    const m = metrics[offered.includes(state.metric) ? state.metric : offered[0]];
    box.append(ui.card({ title: m.title, subtitle: m.subtitle }, m.points.length
      ? progressChart(ui, m.points, { title: `${m.title} of ${e.name} per training day`, axis: m.axis, text: m.text })
      : ui.h('p', { class: 'ranks-note' }, e.load === 'bodyweight' ? 'Add your bodyweight in the profile to see a chart.' : 'No sets with weight yet. Log one to start the chart.')));
  };
  draw();
  const toggle = offered.length > 1
    ? ui.segmented({ label: 'Chart value', value: state.metric, onChange: (v) => { state.metric = v; draw(); },
      options: offered.map((k) => ({ value: k, label: metrics[k].label })) })
    : null;
  return ui.h('div', { class: 'ranks-stack' }, toggle, box);
}

/** Renders the page into root. state = { metric } is kept by the module, so a redraw does not switch the chart back. */
export function renderExercise(root, ctx, view, key, state) {
  const { ui } = ctx;
  const back = ui.button({ label: 'Back', size: 'sm', variant: 'ghost', onClick: () => ctx.back('progress') });
  const e = view.exercises.find((x) => x.exerciseId === key);
  if (!e) {
    root.append(ui.screenHead({ title: 'Exercise', actions: back }),
      ui.card({}, ui.emptyState({ title: 'No sets logged', text: 'There are no sets of this exercise on this device.' })));
    return;
  }
  const w = weightFormat(ctx);
  const day = (key) => ui.fmtDate(key, DAY);
  const set = (s) => `${setWeight(e, w.logged(s.weightKg), s.weightKg)} × ${s.reps}`;
  const row = (title, s, value) => ui.listItem({ title, meta: s ? day(s.date) : null, trail: ui.h('strong', { class: 'ranks-value' }, value) });

  root.append(
    ui.screenHead({ title: e.name, subtitle: `${e.setCount} ${e.setCount === 1 ? 'set' : 'sets'} · ${e.history.length} training ${e.history.length === 1 ? 'day' : 'days'}`, actions: back }),
    ui.h('div', { class: 'ranks-stack' },
      ui.card({ class: ['ranks-ex', e.tier && `ranks-tier--${e.tier}`, e.tier && 'ranks-ex--ranked'] }, exerciseHead(ctx, e), rankLine(ctx, e)),
      chartCard(ctx, e, state),
      ui.card({ title: 'Best sets', subtitle: e.load === 'dumbbell' ? 'Weight of one dumbbell' : null }, ui.list([
        row('Heaviest set', e.heaviest, set(e.heaviest)),
        e.bestE1rm ? row(`Best est. 1RM${E1RM_NOTE[e.load] ?? ''}`, e.bestE1rm, w.kg(e.bestE1rm.e1rm)) : null])),
      e.standardId ? ui.card({ title: 'Rank-ups' }, e.rankUps.length ? rankUpList(ctx, e.rankUps)
        : ui.h('p', { class: 'ranks-note' }, 'No rank reached yet.')) : null,
      ui.card({ title: 'All sets' }, ui.list(e.history.map((d) => ui.listItem({
        title: day(d.date), meta: ui.h('span', { class: 'ranks-sets' }, d.items.map((s) => ui.h('span', {}, set(s)))),
        trail: d.e1rm ? `1RM ${w.kg(d.e1rm)}` : null }))))));
}
