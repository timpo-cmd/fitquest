// Ranks: screen rendering for #/progress + the rank-up highlight. Owner: Rank Developer.
// Emblems are static SVG built only from the tier index (never from user data), coloured by --fq-tier-<id>.
import { TIERS, tierLabel, previewSet, weightForRatio } from './logic.js';
import { muscleRanks } from './muscles.js';
import { MIN_LIFTS, MIN_MUSCLES, muscleBalance, suggestExercises } from './balance.js';
import { figure, loadFigure } from './figure.js';

const LB_PER_KG = 2.2046226218;

/** Original tier emblems: a ring for Unranked, shields with 1–3 chevrons (Bronze–Gold), gems (Platinum, Diamond),
 *  a starred hexagon (Master) and a crowned hexagon (Grandmaster). */
export function emblemSvg(tierId) {
  const i = Math.max(0, TIERS.findIndex((t) => t.id === tierId));
  const open = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  const shield = '<path d="M24 4 40 10v12c0 10-7 17-16 22C15 39 8 32 8 22V10Z" fill="currentColor" fill-opacity=".14"/>';
  const hex = '<path d="M24 3 42 13.5v21L24 45 6 34.5v-21Z" fill="currentColor" fill-opacity=".14"/>';
  const chevron = (y) => `<path d="M16 ${y} 24 ${y + 6} 32 ${y}"/>`;
  let body;
  if (i === 0) body = '<circle cx="24" cy="24" r="17" stroke-dasharray="4 5"/><path d="M19 24h10"/>';
  else if (i <= 3) body = shield + [14, 21, 28].slice(0, i).map(chevron).join('');
  else if (i <= 5) body = hex + '<path d="M17 20 21 14h6l4 6-7 12Z" fill="currentColor" fill-opacity=".35"/><path d="M17 20h14"/>'
    + (i === 5 ? '<path d="M24 32v5M18 36l2-3M30 36l-2-3"/>' : '');
  else body = hex + '<path d="m24 15 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8Z" fill="currentColor" fill-opacity=".4"/>'
    + (i === 7 ? '<path d="M15 9l4 3 5-5 5 5 4-3"/>' : '');
  return `${open}${body}</svg>`;
}

export function emblem(ui, tierId, { size = 'md' } = {}) {
  return ui.h('span', { class: ['ranks-emblem', `ranks-emblem--${size}`, `ranks-tier--${tierId}`], html: emblemSvg(tierId) });
}

/** kg(x) = calculated weights with one decimal, logged(x) = a logged weight exactly as in Training, number(x) = without the unit. */
export function weightFormat(ctx) {
  const units = ctx.settings?.get?.().units === 'lb' ? 'lb' : 'kg';
  const conv = (kg) => Math.round((units === 'lb' ? kg * LB_PER_KG : kg) * 10) / 10;
  return { units, number: conv, kg: (kg) => `${ctx.ui.fmt(conv(kg), 1).replace(/[.,]0$/, '')} ${units}`,
    logged: (kg) => `${ctx.ui.fmt(units === 'lb' ? kg * LB_PER_KG : kg, 2)} ${units}` };
}

/** The logged weight of a set as text: "+10 kg" / "bodyweight" for pull-ups and dips, "30 kg" for all others. */
export const setWeight = (e, text, weight) => (e.load !== 'bodyweight' ? text : weight > 0 ? `+${text}` : 'bodyweight');

export const DAY = { day: 'numeric', month: 'short', year: 'numeric' };

/** Bar towards the next tier, in its colour: "label … 62 %". */
function tierProgress(ui, label, progress, nextId) {
  const pct = Math.round(progress * 100);
  return ui.h('div', { class: 'ranks-progress' },
    ui.h('div', { class: 'fq-progress__label' }, ui.h('span', {}, label), ui.h('strong', {}, `${pct} %`)),
    ui.progressBar({ value: pct, max: 100, color: `var(--fq-tier-${nextId})` }));
}

function overallCard(ctx, overall, onShare) {
  const { ui } = ctx;
  const next = TIERS[overall.tierIndex + 1];
  // ladder: every tier above Unranked as a step, reached steps filled in their own colour
  const ladder = ui.h('div', { class: 'ranks-ladder', role: 'img',
    'aria-label': `Step ${overall.tierIndex} of ${TIERS.length - 1}: ${tierLabel(overall.tier)}` },
    TIERS.slice(1).map((t, i) => ui.h('span', {
      class: ['ranks-ladder__step', `ranks-tier--${t.id}`, i + 1 <= overall.tierIndex && 'is-reached', i + 1 === overall.tierIndex && 'is-current'] })));
  return ui.card({ class: ['ranks-overall', `ranks-tier--${overall.tier}`] },
    ui.h('div', { class: 'ranks-overall__row' },
      emblem(ui, overall.tier, { size: 'lg' }),
      ui.h('div', {},
        ui.h('div', { class: 'ranks-overall__kicker' }, 'Overall rank'),
        ui.h('div', { class: ['ranks-overall__tier', `ranks-tier--${overall.tier}`] }, tierLabel(overall.tier)),
        ui.h('div', { class: 'fq-card__subtitle' }, `Strength score ${overall.score} / 1000 · ${overall.lifts} ranked ${overall.lifts === 1 ? 'lift' : 'lifts'}`))),
    ladder,
    next ? tierProgress(ui, `Towards ${next.label}`, overall.progress, next.id) : null,
    ui.h('div', { class: 'ranks-overall__share' }, ui.button({ label: 'Share rank card', size: 'sm', onClick: onShare })));
}

/** Address of the detail page of an exercise (exercise = its key, exerciseKey(name)). */
export const detailHref = (exerciseId) => `#/progress/${encodeURIComponent(exerciseId)}`;

/** Emblem, name, tier and score of an exercise. href: the whole head is a link (Ranks tab). */
export function exerciseHead(ctx, e, { href = null } = {}) {
  const { ui } = ctx;
  const score = e.score != null
    ? ui.h('div', { class: ['ranks-score', `ranks-tier--${e.tier}`], 'aria-label': `Strength score ${e.score} of 1000` },
      ui.h('span', { class: 'ranks-score__value' }, String(e.score)), ui.h('span', { class: 'ranks-score__unit' }, 'score'))
    : null;
  return ui.h(href ? 'a' : 'div', { class: 'ranks-ex__head', href },
    e.tier ? emblem(ui, e.tier) : null,
    ui.h('div', { class: 'ranks-ex__title' },
      ui.h('div', { class: 'fq-card__title' }, e.name),
      ui.h('div', { class: 'ranks-ex__meta' },
        ui.h('span', { class: ['ranks-ex__tier', e.tier ? `ranks-tier--${e.tier}` : 'ranks-ex__tier--none'] }, e.tier ? tierLabel(e.tier) : 'No rank standard'),
        e.standardLabel && e.standardLabel.toLowerCase() !== e.name.trim().toLowerCase() ? ui.h('span', { class: 'ranks-ex__std' }, e.standardLabel) : null)),
    score);
}

/** What is left to the next rank, or why there is none. */
export function rankLine(ctx, e) {
  const { ui } = ctx;
  const w = weightFormat(ctx);
  if (!e.standardId) return ui.h('p', { class: 'ranks-note' }, 'Tracked with 1RM and history – there is no strength standard for this exercise.');
  if (e.needsProfile) return ui.h('p', { class: 'ranks-note' }, 'Add sex and bodyweight in your profile to rank this lift.');
  if (!e.nextTier) return e.score != null ? ui.h('p', { class: 'ranks-note' }, 'Top rank reached.') : null;
  const next = TIERS.find((t) => t.id === e.nextTier);
  return tierProgress(ui, `+${w.kg(e.kgToNext)} to ${next.label} (1RM ${w.kg(e.nextTargetKg)})`, e.progress, next.id);
}

/** Old → new tier as two pills. */
export function tierPath(ui, from, to) {
  const pill = (id) => ui.h('span', { class: ['ranks-ex__tier', `ranks-tier--${id}`] }, tierLabel(id));
  return ui.h('span', { class: 'ranks-ups__path' }, pill(from), ui.h('span', { class: 'ranks-rankup__arrow', role: 'img', 'aria-label': 'to' }, '→'), pill(to));
}

/** Rank-ups, newest first: date, old → new tier; with the exercise (as a link) where several are mixed. */
export function rankUpList(ctx, ups, { names = false } = {}) {
  const { ui } = ctx;
  return ui.h('ol', { class: 'ranks-ups' }, ups.map((u) => {
    const text = [
      ui.h('span', { class: 'ranks-ups__dot', 'aria-hidden': 'true' }),
      ui.h('span', { class: 'ranks-ups__body' },
        ui.h('span', { class: 'ranks-ups__main' },
          names ? ui.h('span', { class: 'ranks-ups__name' }, u.name) : null,
          ui.h('span', { class: 'ranks-ups__date' }, ui.fmtDate(u.date, DAY))),
        tierPath(ui, u.previousTier, u.tier))];
    return ui.h('li', { class: `ranks-tier--${u.tier}` }, names
      ? ui.h('a', { class: 'ranks-ups__row', href: detailHref(u.exerciseId) }, text)
      : ui.h('div', { class: 'ranks-ups__row' }, text));
  }));
}

const TIMELINE_FIRST = 5;
let timelineOpen = false; // stays open when coming back from a detail page

function timelineCard(ctx, timeline) {
  const { ui } = ctx;
  if (!timeline.length) return null;
  const box = ui.h('div', { class: 'ranks-timeline' });
  const draw = () => {
    ui.clear(box);
    box.append(rankUpList(ctx, timelineOpen ? timeline : timeline.slice(0, TIMELINE_FIRST), { names: true }));
    if (timeline.length > TIMELINE_FIRST) {
      box.append(ui.button({ label: timelineOpen ? 'Show less' : `Show all ${timeline.length}`, size: 'sm', block: true,
        onClick: () => { timelineOpen = !timelineOpen; draw(); } }));
    }
  };
  draw();
  return ui.card({ title: 'Rank history', subtitle: 'When you reached each rank' }, box);
}

function exerciseCard(ctx, e) {
  const { ui } = ctx;
  const w = weightFormat(ctx);
  const best = e.best
    ? ui.h('div', { class: 'ranks-best' },
      ui.stat({ label: `Estimated 1-rep max${{ bodyweight: ' incl. bodyweight', dumbbell: ' per dumbbell' }[e.load] ?? ''}`, value: w.kg(e.best.e1rm) }),
      ui.h('div', { class: 'fq-card__subtitle' }, `Best set ${setWeight(e, w.logged(e.best.weightKg), e.best.weightKg)} × ${e.best.reps} · ${ui.fmtDate(e.best.date, DAY)}`))
    : e.load === 'bodyweight' ? null // no bodyweight in the profile yet: the note below says so
      : ui.h('p', { class: 'fq-card__subtitle' }, 'Only bodyweight sets so far – add weight to get a 1RM.');
  const href = detailHref(e.exerciseId);
  const sets = `${e.setCount} ${e.setCount === 1 ? 'set' : 'sets'}`;
  return ui.card({ class: ['ranks-ex', e.tier && `ranks-tier--${e.tier}`, e.tier && 'ranks-ex--ranked'] },
    exerciseHead(ctx, e, { href }), best, rankLine(ctx, e), trySlider(ctx, e),
    ui.h('a', { class: 'ranks-more', href, 'aria-label': `History of ${e.name}, ${sets}` },
      ui.h('span', {}, `History · ${sets}`), ui.h('span', { 'aria-hidden': 'true' }, '›')));
}

/** "Try a heavier set": drag the weight to the right and watch score and tier climb (preview only, nothing is logged). */
function trySlider(ctx, e) {
  const { ui } = ctx;
  if (!e.best || !e.thresholds || !e.bodyweightKg || e.tierIndex == null) return null;
  const w = weightFormat(ctx);
  const lb = w.units === 'lb';
  const toD = (kg) => (lb ? kg * LB_PER_KG : kg);
  const toKg = (d) => (lb ? d / LB_PER_KG : d);
  const step = lb ? 1 : 0.5;
  const snap = (d, fn) => fn(d / step) * step;
  const reps = e.best.reps;
  const bw = e.bodyweightKg;
  const base = e.load === 'bodyweight' ? bw : 0; // the slider moves the added weight only
  const weightFor = (ratio) => weightForRatio(ratio, reps, bw) - base;
  const th = e.thresholds;
  const k = e.tierIndex; // th[k] = ratio of the next tier, th[k + 1] = the one after
  const target = k >= th.length ? th.at(-1) * 1.3 : k + 1 < th.length ? th[k + 1] * 1.03 : th[k] * 1.15;
  const min = snap(toD(e.best.weightKg), Math.floor);
  const max = Math.max(min + 10 * step, snap(toD(weightFor(target)), Math.ceil));
  const pos = (d) => (d - min) / (max - min);
  const num = (d) => ui.fmt(d, 1);
  const shown = (d) => setWeight(e, `${num(d)} ${w.units}`, d);

  const weightEl = ui.h('span', { class: 'ranks-try__weight' });
  const scoreEl = ui.h('span', { class: 'ranks-try__score' });
  const tierEl = ui.h('span', { class: 'ranks-ex__tier' });
  const hintEl = ui.h('p', { class: 'ranks-try__hint' });
  const range = ui.h('input', { type: 'range', class: 'ranks-try__range', min: String(min), max: String(max), step: String(step),
    'aria-label': `Try a weight for ${reps} reps` });
  range.value = String(min);
  const ticks = ui.h('div', { class: 'ranks-try__ticks', 'aria-hidden': 'true' },
    th.map((r, i) => ({ d: toD(weightFor(r)), tier: TIERS[i + 1].id }))
      .filter((t) => t.d > min && t.d <= max)
      .map((t) => ui.h('span', { class: ['ranks-try__tick', `ranks-tier--${t.tier}`], style: { '--pos': pos(t.d).toFixed(4) } })));
  const box = ui.h('div', { class: 'ranks-try' },
    ui.h('div', { class: 'ranks-try__head' },
      ui.h('span', { class: 'ranks-overall__kicker' }, 'Try a heavier set'),
      ui.h('span', { class: 'ranks-try__note' }, 'Preview at today\'s bodyweight')),
    ui.h('div', { class: 'ranks-try__readout' }, weightEl, ui.h('span', { class: 'ranks-try__right' }, tierEl, scoreEl)),
    ui.h('div', { class: 'ranks-try__track' }, range, ticks),
    hintEl);

  let shownTier = null;
  function update() {
    const d = Number(range.value);
    const p = previewSet({ weightKg: toKg(d) + base, reps, bodyweightKg: bw, thresholds: th });
    weightEl.textContent = `${shown(d)} × ${reps}`;
    scoreEl.textContent = String(p.score);
    tierEl.textContent = tierLabel(p.tier);
    const pop = shownTier !== null && p.tier !== shownTier && ui.motionAllowed();
    tierEl.className = `ranks-ex__tier ranks-tier--${p.tier}`;
    if (pop) { void tierEl.offsetWidth; tierEl.className += ' is-pop'; } // restart the pop on every new tier
    box.className = ['ranks-try', `ranks-tier--${p.tier}`, p.tierIndex > k && 'is-up'].filter(Boolean).join(' ');
    box.style.setProperty('--fill', `${(pos(d) * 100).toFixed(2)}%`);
    shownTier = p.tier;
    const next = TIERS[p.tierIndex + 1];
    const nextD = next && th[p.tierIndex] != null ? snap(toD(weightFor(th[p.tierIndex])), Math.ceil) : null;
    hintEl.textContent = p.tierIndex > k
      ? `${tierLabel(p.tier)} unlocked: lift ${shown(d)} for ${reps} ${reps === 1 ? 'rep' : 'reps'}`
      : next && nextD !== null ? `${next.label} at ${shown(nextD)} × ${reps}` : 'Top rank';
    range.setAttribute('aria-valuetext', `${shown(d)} × ${reps}: score ${p.score}, ${tierLabel(p.tier)}`);
  }
  range.addEventListener('input', update);
  update();
  return box;
}

/** The muscle figure with every measured muscle group in the colour of its tier. Only fixed tier ids go into the markup. */
function paint(svg, byId) {
  return svg.replace(/class="mm-muscle" data-muscle="([a-z]+)"/g, (all, id) => {
    const tier = byId[id]?.tier;
    return tier && TIERS.some((t) => t.id === tier) ? `class="mm-muscle ranks-tier--${tier} is-ranked" data-muscle="${id}"` : all;
  });
}

/** Box of the figure, always the same size: a placeholder while the artwork loads, or a hint with "Try again" if it does not come. */
function muscleFigure(ui, byId, sex, label) {
  const box = ui.h('div', { class: 'ranks-muscles__figure' });
  const show = (svg) => {
    box.className = 'ranks-muscles__figure';
    box.removeAttribute('aria-busy');
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', label);
    box.innerHTML = paint(svg, byId); // static artwork + fixed tier ids
  };
  const load = () => {
    ui.clear(box);
    box.className = 'ranks-muscles__figure is-loading';
    box.setAttribute('aria-busy', 'true');
    // every box belongs to one sex: a late answer for the other figure only reaches its own, removed box
    return loadFigure(sex).then(show, () => {
      ui.clear(box);
      box.className = 'ranks-muscles__figure is-failed';
      box.removeAttribute('aria-busy');
      box.append(ui.h('p', { role: 'status' }, 'The figure could not be loaded. The list below is complete.'),
        ui.button({ label: 'Try again', size: 'sm', onClick: load }));
    });
  };
  if (figure(sex)) show(figure(sex)); else load();
  return box;
}

function muscleCard(ctx, view) {
  const { ui } = ctx;
  const muscles = muscleRanks(view.exercises);
  if (!muscles.some((m) => m.tier)) return null;
  const byId = Object.fromEntries(muscles.map((m) => [m.id, m]));
  const sex = view.sex === 'female' ? 'female' : 'male';
  const summary = muscles.map((m) => `${m.label} ${m.tier ? tierLabel(m.tier) : 'not ranked yet'}`).join(', ');
  return ui.card({ class: 'ranks-muscles', title: 'Muscle map', subtitle: 'Each muscle shows the best rank of the lifts that train it' },
    muscleFigure(ui, byId, sex, `Muscle map (${sex} figure): ${summary}`),
    ui.h('div', { class: 'ranks-muscles__views', 'aria-hidden': 'true' }, ui.h('span', {}, 'Front'), ui.h('span', {}, 'Back')),
    ui.h('ul', { class: 'ranks-muscles__legend' }, muscles.map((m) => ui.h('li', { class: m.tier ? `ranks-tier--${m.tier}` : 'is-none' },
      ui.h('span', { class: 'ranks-muscles__dot', 'aria-hidden': 'true' }),
      ui.h('span', { class: 'ranks-muscles__name' }, m.label),
      ui.h('span', { class: 'ranks-muscles__tier' }, m.tier ? tierLabel(m.tier) : '–')))));
}

/** Muscle groups clearly behind the others with exercises for them. Information only, no score and no reward. */
function balanceCard(ctx, exercises) {
  const { ui } = ctx;
  const { enough, lagging, missing } = muscleBalance(exercises);
  const suggestion = (s) => {
    const text = [ui.h('span', {}, s.name), s.ranked ? ui.chip('Rank', { accent: true }) : null];
    return ui.h('li', {}, s.exerciseId
      ? ui.h('a', { class: 'ranks-balance__ex', href: detailHref(s.exerciseId) }, text, ui.h('span', { 'aria-hidden': 'true' }, '›'))
      : ui.h('span', { class: 'ranks-balance__ex' }, text));
  };
  const note = !enough ? `Shown once at least ${MIN_MUSCLES} muscle groups have a rank, from ${MIN_LIFTS} different ranked lifts.`
    : lagging.length ? null : 'No muscle group is clearly behind the others.';
  return ui.card({ class: 'ranks-balance', title: 'Muscle balance', subtitle: 'Each muscle compared with your others' },
    note ? ui.h('p', { class: 'ranks-note' }, note) : null,
    lagging.map((m) => ui.h('div', { class: ['ranks-balance__item', `ranks-tier--${m.tier}`] },
      ui.h('p', { class: 'ranks-balance__text' }, ui.h('strong', {}, `${m.label}: ${tierLabel(m.tier)}`), `, your typical rank: ${tierLabel(m.typicalTier)}`),
      ui.h('ul', { class: 'ranks-balance__list', 'aria-label': `Exercises for ${m.label}` }, suggestExercises(m.id, exercises).map(suggestion)))),
    missing.length ? ui.h('p', { class: 'ranks-balance__missing' }, ui.h('strong', {}, 'Not measured yet: '), missing.map((m) => m.label).join(', ')) : null);
}

/** Way into the Pro Benchmark page (pro-view.js). */
export function proEntry(ui) {
  return ui.card({ class: 'ranks-pro-entry', title: 'Compare with the pros', subtitle: 'Your squat, bench press and deadlift next to powerlifting competitors and the elite' },
    ui.h('a', { class: 'fq-btn fq-btn--block', href: '#/progress/pro-benchmark' }, 'Open Pro Benchmark'));
}

/** Renders #/progress into root from a computeRanks() view. */
/** shareCard(ctx, view) opens the rank card (card-view.js). */
export function renderProgress(root, ctx, view, { shareCard } = {}) {
  const { ui } = ctx;
  root.append(ui.screenHead({ title: 'Ranks', subtitle: 'Only strength counts: lift more to rank up' }));
  if (!view.exercises.length) {
    root.append(ui.card({ glow: true }, ui.emptyState({
      title: 'No lifts yet',
      text: 'Check off sets in a workout: every exercise gets its estimated 1RM here, and lifts like squat, bench press or pull-ups get a rank from Unranked to Grandmaster.',
      action: ui.button({ label: 'Go to training', variant: 'primary', onClick: () => ctx.navigate('training') }),
    })));
    root.append(proEntry(ui));
    return;
  }
  const stack = ui.h('div', { class: 'ranks-stack' });
  if (!view.canRank) {
    stack.append(ui.card({ class: 'ranks-profile-hint' },
      ui.h('p', {}, 'Ranks compare your 1RM with your bodyweight. Add sex and bodyweight in your profile to unlock them.'),
      ui.button({ label: 'Open profile', variant: 'primary', onClick: () => ctx.navigate('profile') })));
  } else if (view.overall) {
    stack.append(overallCard(ctx, view.overall, () => shareCard(ctx, view)));
    const map = muscleCard(ctx, view);
    if (map) stack.append(map, balanceCard(ctx, view.exercises));
  }
  stack.append(proEntry(ui));
  const history = timelineCard(ctx, view.timeline);
  if (history) stack.append(history);
  stack.append(...view.exercises.map((e) => exerciseCard(ctx, e)));
  root.append(stack);
}

const HIGHLIGHT_MS = 4200;
const COUNT_MS = 900;

/** Counts the score shown in el from a to b (ease-out); without animation frames it shows b at once. */
function countUp(el, a, b, delay = 350) {
  const raf = globalThis.requestAnimationFrame;
  if (!raf || a === b) { el.textContent = String(b); return; }
  el.textContent = String(a);
  let start = null;
  const tick = (t) => {
    if (!el.isConnected) return;
    if (start === null) start = t + delay;
    const k = Math.min(1, Math.max(0, (t - start) / COUNT_MS));
    el.textContent = String(Math.round(a + (b - a) * (1 - (1 - k) ** 3)));
    if (k < 1) raf(tick);
  };
  raf(tick);
}

/** A set that made a ranked lift stronger within its tier: a short message with the gain and what is left to the next rank. */
export function showStronger(ctx, g) {
  const w = weightFormat(ctx);
  const next = g.nextTier ? ` · +${w.kg(g.kgToNext)} to ${tierLabel(g.nextTier)}` : '';
  ctx.ui.toast(`Stronger: ${g.exerciseName} ${g.score} (+${g.gain})${next}`, { variant: 'success' });
}

/** Rank-up: a message always (screen readers, reduced motion); the short highlight only when motion is allowed. */
export function showRankUp(ctx, change) {
  const { ui } = ctx;
  const label = tierLabel(change.tier);
  ui.toast(`Rank up: ${label} in ${change.exerciseName}`, { variant: 'success' });
  const fx = ctx.slots?.fx;
  if (!fx || !ctx.settings.motionAllowed()) return null;
  const prev = change.previousTier ?? 'unranked';
  const score = Number.isFinite(change.score) ? change.score : null;
  const from = Number.isFinite(change.previousScore) ? change.previousScore : 1;
  const numEl = ui.h('span', { class: 'ranks-rankup__num' }, String(score ?? ''));
  const pill = (id) => ui.h('span', { class: ['ranks-ex__tier', `ranks-tier--${id}`] }, tierLabel(id));
  // the whole screen is one tap target ("tap to continue"); the toast above already told screen readers
  const el = ui.h('div', { class: ['ranks-rankup', `ranks-tier--${change.tier}`], 'aria-hidden': 'true' },
    ui.h('div', { class: 'ranks-rankup__panel' },
      ui.h('div', { class: 'ranks-rankup__kicker' }, 'Rank up'),
      ui.h('div', { class: 'ranks-rankup__emblem' }, emblem(ui, change.tier, { size: 'xl' })),
      ui.h('div', { class: 'ranks-rankup__label' }, label),
      ui.h('div', { class: 'ranks-rankup__name' }, change.exerciseName),
      ui.h('div', { class: 'ranks-rankup__path' }, pill(prev), ui.h('span', { class: 'ranks-rankup__arrow' }, '→'), pill(change.tier)),
      score !== null ? ui.h('div', { class: 'ranks-rankup__score' },
        numEl, ui.h('span', { class: 'ranks-rankup__unit' }, 'score'),
        score > from ? ui.h('span', { class: 'ranks-rankup__gain' }, `+${score - from}`) : null) : null,
      ui.h('div', { class: 'ranks-rankup__tap' }, 'Tap to continue')));
  const close = () => { el.remove(); document.removeEventListener?.('keydown', onKey); };
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  el.addEventListener('click', close);
  document.addEventListener?.('keydown', onKey);
  fx.append(el);
  if (score !== null) countUp(numEl, from, score);
  setTimeout(close, HIGHLIGHT_MS).unref?.();
  return el;
}
