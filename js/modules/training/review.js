// History and progress charts. Owner: Training Developer.
import { matchExercise } from '../../core/exercises.js';
import { exerciseSeries, keyOf, toDisplayWeight, volumeOf } from './logic.js';
import { formatters, PR_LABELS } from './format.js';
import { recordList } from './summary.js';

/** Detail page of an exercise in the ranks module (docs/CONTRACT.md, addresses for other modules). */
const detailHref = (ex) => `#/progress/${encodeURIComponent(keyOf(ex))}`;

export function renderHistory(box, ctx, svc) {
  const { ui } = ctx;
  const f = formatters(ctx);
  const list = svc.workouts();
  if (!list.length) {
    box.append(ui.card({}, ui.emptyState({ title: 'No workouts yet', text: 'Finished workouts show up here.' })));
    return;
  }
  const records = svc.records();
  const trophies = (w) => (records.get(w.id)?.length ? ` · 🏆 ${records.get(w.id).length}` : '');
  box.append(ui.card({}, ui.list(list.map((w) => ui.listItem({
    title: `${w.dayName} · ${f.day(w.date)}`,
    meta: `${w.setCount} sets · ${f.volume(w.volumeKg)} · ${ui.fmtDuration(w.durationSec)}${trophies(w)}`,
    trail: ui.button({ label: 'View', size: 'sm', ariaLabel: `View ${w.dayName} ${w.date}`, onClick: () => ctx.navigate(`training/history/${w.id}`) }),
  })))));
}

export function renderDetail(root, ctx, svc, id) {
  const { ui } = ctx;
  const f = formatters(ctx);
  const w = svc.workout(id);
  if (!w) { ctx.navigate('training/history'); return; }
  const records = svc.records().get(w.id) ?? [];
  root.append(
    ui.screenHead({ title: w.dayName, subtitle: `${w.planName} · ${f.day(w.date)}`,
      actions: ui.button({ label: 'Back', size: 'sm', variant: 'ghost', onClick: () => ctx.navigate('training/history') }) }),
    ui.card({ glow: true }, ui.h('div', { class: 'fq-grid training-grid-3' },
      ui.stat({ label: 'Duration', value: ui.fmtDuration(w.durationSec) }),
      ui.stat({ label: 'Sets', value: String(w.setCount) }),
      ui.stat({ label: 'Volume', value: ui.fmt(toDisplayWeight(w.volumeKg, f.units)), unit: f.units }))),
    ui.button({ label: 'Summary', block: true, onClick: () => ctx.navigate(`training/summary/${w.id}`) }),
    records.length ? ui.card({ title: '🏆 Personal records' }, recordList(ui, f, records)) : '',
    ...w.exercises.map((ex) => ui.card({
      title: ui.h('a', { class: 'training-link', href: detailHref(ex) }, ex.name), subtitle: f.volume(volumeOf(ex.sets)),
      actions: ui.h('a', { class: 'fq-btn fq-btn--sm fq-btn--ghost', href: detailHref(ex), 'aria-label': `Details of ${ex.name}` }, 'Details'),
    }, ui.list(ex.sets.map((s, i) => ui.listItem({
      title: `Set ${i + 1}`,
      trail: ui.h('span', { class: 'training-trail' }, f.set(s, ex.name),
        ui.h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Delete ${ex.name} set ${i + 1}`, onClick: async () => {
          if (!await ui.confirmDialog({ title: 'Delete set?', text: `${ex.name}: ${f.set(s, ex.name)} disappears from history, records and ranks.`, confirmLabel: 'Delete', danger: true })) return;
          svc.deleteSet(w.id, ex.exerciseId, s.setIndex);
          ctx.navigate(svc.workout(w.id) ? `training/history/${w.id}` : 'training/history');
        } }, '✕')),
    }))))),
    ui.button({ label: 'Delete workout', variant: 'danger', block: true, onClick: async () => {
      if (!await ui.confirmDialog({ title: 'Delete workout?', text: 'It disappears from history, charts and records.', confirmLabel: 'Delete', danger: true })) return;
      svc.deleteWorkout(w.id);
      ctx.navigate('training/history');
    } }));
}

const NS = 'http://www.w3.org/2000/svg';
function el(tag, attrs, text) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

/** Single-series line chart. Sessions are evenly spaced; tapping a point shows its value. */
function lineChart(points, { format, title, onPick }) {
  const W = 340, H = 180, L = 44, R = 12, T = 12, B = 24;
  let lo = Math.min(...points.map((p) => p.value));
  let hi = Math.max(...points.map((p) => p.value));
  const pad = (hi - lo) * 0.15 || Math.max(1, hi * 0.1);
  lo = Math.max(0, lo - pad); hi += pad;
  const x = (i) => (points.length === 1 ? (L + W - R) / 2 : L + 8 + (i * (W - L - R - 16)) / (points.length - 1));
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);

  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'training-chart', role: 'group', 'aria-label': title });
  for (const v of [lo, (lo + hi) / 2, hi]) {
    svg.append(el('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'training-chart__grid' }),
      el('text', { x: L - 6, y: y(v) + 3, 'text-anchor': 'end', class: 'training-chart__axis' }, format(v)));
  }
  svg.append(el('text', { x: x(0), y: H - 6, 'text-anchor': points.length === 1 ? 'middle' : 'start', class: 'training-chart__axis' }, points[0].label));
  if (points.length > 1) svg.append(el('text', { x: x(points.length - 1), y: H - 6, 'text-anchor': 'end', class: 'training-chart__axis' }, points.at(-1).label));
  svg.append(el('polyline', { points: points.map((p, i) => `${x(i)},${y(p.value)}`).join(' '), class: 'training-chart__line' }));

  const dots = points.map((p, i) => el('circle', { cx: x(i), cy: y(p.value), r: 4, class: 'training-chart__dot' }));
  const pick = (i) => { dots.forEach((d, j) => d.setAttribute('r', j === i ? 6 : 4)); onPick(points[i]); };
  svg.append(...dots);
  points.forEach((p, i) => {
    const hit = el('circle', { cx: x(i), cy: y(p.value), r: 16, class: 'training-chart__hit', tabindex: 0, role: 'button', 'aria-label': `${p.label}: ${p.text}` });
    for (const type of ['pointerenter', 'click', 'focus']) hit.addEventListener(type, () => pick(i));
    svg.append(hit);
  });
  pick(points.length - 1);
  return svg;
}

export function renderProgress(box, ctx, svc, wanted) {
  const { ui } = ctx;
  const f = formatters(ctx);
  const workouts = svc.workouts();
  const names = new Map(); // newest name wins (workouts are newest first)
  for (const w of workouts) for (const e of w.exercises) if (!names.has(keyOf(e))) names.set(keyOf(e), e.name);
  if (!names.size) {
    box.append(ui.card({}, ui.emptyState({ title: 'No progress yet', text: 'Finish a workout to see charts and records.' })));
    return;
  }

  let exerciseId = names.has(wanted) ? wanted : names.keys().next().value;
  let metric = null;
  const out = ui.h('div', { class: 'training-stack' });
  const select = ui.h('select', { class: 'fq-input', onChange: (e) => { exerciseId = e.target.value; metric = null; render(); } },
    [...names].map(([id, name]) => ui.h('option', { value: id }, name)));
  select.value = exerciseId;

  function render() {
    ui.clear(out);
    const name = names.get(exerciseId);
    const added = matchExercise(name)?.load === 'bodyweight';
    const series = exerciseSeries(workouts, exerciseId, (date) => svc.baseKg(name, date));
    const best = (k) => Math.max(...series.map((p) => p[k]));
    const loaded = best('weight') > 0;
    metric ??= loaded ? 'weight' : 'reps';
    const metrics = {
      weight: { label: 'Weight', title: added ? 'Top added weight' : 'Top weight', format: f.weight },
      e1rm: { label: '1RM', title: added ? 'Estimated 1RM incl. bodyweight' : 'Estimated 1RM', format: f.weight },
      volume: { label: 'Volume', title: 'Session volume', format: f.volume },
      reps: { label: 'Reps', title: 'Most reps in a set', format: (v) => `${ui.fmt(v)} reps` },
    };
    const m = metrics[metric];
    const axis = (v) => ui.fmt(metric === 'reps' ? v : toDisplayWeight(v, f.units));
    const points = series.map((p) => ({ value: p[metric], label: f.day(p.date), text: m.format(p[metric]) }));
    const readout = ui.h('p', { class: 'training-readout', 'aria-live': 'polite' });
    out.append(
      ui.card({ title: 'Records' }, ui.h('div', { class: 'fq-grid' },
        ui.stat({ label: added ? 'Most added weight' : PR_LABELS.weight, value: f.weight(best('weight')) }),
        ui.stat({ label: added ? '1RM incl. bodyweight' : PR_LABELS.e1rm, value: f.weight(best('e1rm')) }),
        ui.stat({ label: PR_LABELS.reps, value: String(best('reps')) }),
        ui.stat({ label: PR_LABELS.volume, value: f.volume(best('volume')) }))),
      ui.segmented({ label: 'Chart value', value: metric, onChange: (v) => { metric = v; render(); },
        options: Object.entries(metrics).map(([value, x]) => ({ value, label: x.label })) }),
      ui.card({ title: m.title, subtitle: `${series.length} session${series.length === 1 ? '' : 's'}` },
        readout,
        lineChart(points, { format: axis, title: `${m.title} per session`, onPick: (p) => { readout.textContent = `${p.label}: ${p.text}`; } })),
      ui.card({ title: 'Sessions' }, ui.list([...points].reverse().map((p) => ui.listItem({ title: p.label, trail: p.text })))));
  }
  render();
  box.append(ui.field({ label: 'Exercise', input: select }), out);
}
