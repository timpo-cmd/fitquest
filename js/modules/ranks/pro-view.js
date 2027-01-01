// Ranks: the Pro Benchmark page (#/progress/pro-benchmark). Rendering only: every number comes from pro-benchmark.js
// (computeBenchmark), this file converts units and puts it into words. Nothing is stored, nothing earns a rank.
import * as calculation from './pro-benchmark.js';
import { bodyweightLookup, PROFILE_LIMITS } from '../../core/profile.js';
import { DAY, weightFormat } from './views.js';
import { progressChart } from '../../core/chart.js';

export const PRO_HREF = '#/progress/pro-benchmark';

const LB_PER_KG = 2.2046226218;
const LIFTS = [['squat', 'Squat'], ['bench', 'Bench press'], ['deadlift', 'Deadlift']];
const NOUN = { squat: 'squat', bench: 'bench press', deadlift: 'deadlift' };
const POOLS = {
  competitors: { title: 'All powerlifting competitors', people: 'competitors',
    note: 'Best three lifts of judged, raw, full-meet results in your bodyweight group: all ages, elite included.' },
  powerlifting: { title: 'Elite powerlifters (IPF international meets)', people: 'lifters',
    note: 'Best three lifts of judged, raw, full-meet results in your bodyweight group.' },
};
/** The choice of the powerlifting card, also the names of the bars in "Where you stand". */
const LADDER = [{ value: 'competitors', label: 'All competitors' }, { value: 'powerlifting', label: 'Elite' }];
const MARKS = { p10: '10th percentile', p25: '25th percentile', median: 'Median', p75: '75th percentile', p90: '90th percentile' };
const REASONS = {
  'small-sample': 'Fewer than 20 people in this group, too few for a fair comparison.',
  'no-data': 'No reference data is available for this comparison.',
};
/** Shares of the median closer together than this are not ranked: a 1RM estimate is not that exact (our choice). */
const BALANCE_POINTS = 5;
/** The example of "Try other numbers", in kg: a well trained lifter, so the strips have something to show. */
export const EXAMPLE = { sex: 'male', bodyweightKg: 80,
  lifts: { squat: { weightKg: 200, reps: 3 }, bench: { weightKg: 140, reps: 3 }, deadlift: { weightKg: 240, reps: 3 } } };
export const FORM_LIMITS = { bodyweightKg: PROFILE_LIMITS.weightKg, weightKg: [0, 500], reps: [1, 30] };

/** Who the sentences talk about. */
const owner = (source, example) => (source !== 'form' ? 'Your' : example ? 'The example' : 'The entered');

function formatters(ctx) {
  const { ui } = ctx;
  const w = weightFormat(ctx);
  return { w, num: (v) => ui.fmt(Math.round(v * 10) / 10, 1),
    when: (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') ? ui.fmtDate(d, { month: 'short', year: 'numeric' }) : String(d ?? '')) };
}

/** The one plain sentence of a comparison. */
export function headline(ctx, c, who = 'Your') {
  const { num } = formatters(ctx);
  if (c.pool === 'powerlifting') {
    return `${who} ${NOUN[c.lift]} is ${num(c.percentOfMedian)}\u00a0% of the median elite lifter in this bodyweight group.`;
  }
  const p = c.percentile;
  return p < 1 || p > 99 ? `${who} ${NOUN[c.lift]} is ${percentileText(ctx, p).replace(/^./, (l) => l.toLowerCase())}.`
    : `${who} ${NOUN[c.lift]} is stronger than about ${num(p)}\u00a0% of ${ctx.ui.fmt(c.reference.n)} competitors in this bodyweight group.`;
}

export function gapText(ctx, c) {
  const { w } = formatters(ctx);
  const side = c.gapToMedian > 0 ? 'below' : 'above';
  if (Math.abs(c.gapToMedian) < 0.05) return 'Level with the median';
  return `${w.kg(Math.abs(c.gapToMedian))} ${side} the median`;
}

export function nextText(ctx, c) {
  const { w } = formatters(ctx);
  if (!c.nextMark) return 'At or above the 90th percentile';
  return `${MARKS[c.nextMark.id]} at ${w.kg(c.nextMark.value)} (+${w.kg(c.nextMark.gap)})`;
}

function percentileText(ctx, p) {
  const { num } = formatters(ctx);
  if (p < 1) return 'Weaker than almost everyone in this group';
  if (p > 99) return 'Stronger than almost everyone in this group';
  return `Stronger than about ${num(p)} % of this group`;
}

function basisText(ctx, c) {
  const { w } = formatters(ctx);
  const u = c.user;
  const e1rm = w.kg(u.e1rmKg);
  const set = `${w.logged(u.weightKg)} × ${u.reps}${u.date ? `, ${ctx.ui.fmtDate(u.date, DAY)}` : ''}`;
  return u.quality === 'measured' ? `1RM ${e1rm}, lifted once (${set})` : `Estimated 1RM ${e1rm} (set: ${set})`;
}

/** p10–p90 line, middle half as a bar, median tick and the user's dot, also when it lies outside the range. */
function strip(ctx, c, who) {
  const { ui } = ctx;
  const { kg } = formatters(ctx).w;
  const r = c.reference;
  const me = c.user.e1rmKg;
  const low = Math.min(r.p10, me);
  const high = Math.max(r.p90, me);
  const pad = (high - low || 1) * 0.04;
  const pos = (v) => ((v - low + pad) / (high - low + 2 * pad)).toFixed(4);
  const you = who === 'Your' ? 'You' : who === 'The example' ? 'Example' : 'Entered';
  return ui.h('div', { class: 'ranks-pro-strip', role: 'img',
    'aria-label': `${you}: ${kg(me)}. Middle half of the group: ${kg(r.p25)} to ${kg(r.p75)}, median ${kg(r.median)}. 10th to 90th percentile: ${kg(r.p10)} to ${kg(r.p90)}.`,
    style: { '--p10': pos(r.p10), '--p25': pos(r.p25), '--med': pos(r.median), '--p75': pos(r.p75), '--p90': pos(r.p90), '--me': pos(me) } },
    ui.h('div', { class: 'ranks-pro-strip__you', 'aria-hidden': 'true' }, ui.h('span', {}, `${you} ${kg(me)}`)),
    ui.h('div', { class: 'ranks-pro-strip__track', 'aria-hidden': 'true' },
      ['whisker', 'box', 'median', 'me'].map((part) => ui.h('span', { class: `ranks-pro-strip__${part}` }))),
    // a key, not an axis: labels under fixed places would sit below a dot that is far outside the range
    ui.h('ul', { class: 'ranks-pro-strip__key', 'aria-hidden': 'true' },
      [['median', 'Median', kg(r.median)], ['box', 'Middle half', `${kg(r.p25)} to ${kg(r.p75)}`],
        ['whisker', '10th to 90th percentile', `${kg(r.p10)} to ${kg(r.p90)}`]].map(([part, label, text]) =>
        ui.h('li', {}, ui.h('span', { class: `ranks-pro-key ranks-pro-key--${part}` }), `${label}: ${text}`))));
}

function comparisonNode(ctx, c, who) {
  const { ui } = ctx;
  const { when, w } = formatters(ctx);
  const title = ui.h('h3', {}, c.liftLabel);
  const box = (...children) => ui.h('div', { class: 'ranks-pro-item', dataset: { id: c.id } }, title, children);
  if (c.status === 'no-lift') return box(ui.h('p', { class: 'ranks-note' }, `No ${NOUN[c.lift]} ${who === 'Your' ? 'logged yet' : 'entered'}, so there is nothing to compare.`));
  if (c.status !== 'ok') return box(ui.h('p', { class: 'ranks-note' }, REASONS[c.reason] ?? REASONS['no-data']));
  const r = c.reference;
  const fact = (label, text) => ui.h('div', {}, ui.h('dt', {}, label), ui.h('dd', {}, text));
  const [ciLow, ciHigh] = r.medianCi;
  // in a large group both ends fall on the same plate step: no interval worth showing
  const ci = ciLow < ciHigh ? ` 95\u00a0% interval of the median: ${w.kg(ciLow)} to ${w.kg(ciHigh)}.` : '';
  return box(
    ui.h('p', { class: 'ranks-pro-item__headline' }, headline(ctx, c, who)),
    strip(ctx, c, who),
    ui.h('dl', { class: 'ranks-pro-facts' },
      fact('Gap', gapText(ctx, c)), fact('Next mark', nextText(ctx, c)),
      c.pool === 'powerlifting' ? fact('Percentile', percentileText(ctx, c.percentile)) : null), // the other group has it in the headline
    c.user.quality === 'rough'
      ? ui.h('p', { class: 'ranks-pro-warn' }, `Rough estimate: the set had ${c.user.reps} reps, and 1RM formulas lose accuracy above 10. A heavy set of 1 to 5 reps gives a better number.`)
      : null,
    ui.h('p', { class: 'ranks-pro-meta' }, basisText(ctx, c), '.'),
    ui.h('p', { class: 'ranks-pro-meta' },
      `${r.label} · ${ui.fmt(r.n)} ${POOLS[c.pool].people} · ${when(r.from)} to ${when(r.to)}.${ci}`));
}

/** Per lift the share of both groups that is weaker, as bars from 0 to 100 %. */
function standing(ctx, comparisons, who) {
  const { ui } = ctx;
  const { num } = formatters(ctx);
  const share = (p) => `${p < 1 ? '< 1' : p > 99 ? '> 99' : num(p)}\u00a0%`;
  const lifts = LIFTS.map(([lift, label]) => ({ label,
    bars: LADDER.map((g) => ({ ...g, c: comparisons.find((c) => c.lift === lift && c.pool === g.value && c.status === 'ok') })).filter((g) => g.c) }))
    .filter((l) => l.bars.length);
  if (!lifts.length) return null;
  const [title, subject] = who === 'Your' ? ['Where you stand', 'you are'] : who === 'The example' ? ['Where the example stands', 'the example is'] : ['Where these numbers stand', 'these numbers are'];
  return ui.card({ class: ['ranks-pro-glance', 'ranks-pro-standing'], title, subtitle: `Share of each group ${subject} stronger than, same sex and bodyweight group.` },
    lifts.map((l) => ui.h('section', {}, ui.h('h3', {}, l.label),
      ui.h('ul', {}, l.bars.map((g) => ui.h('li', {},
        ui.h('span', {}, g.label),
        ui.h('span', { class: 'ranks-pro-bar', 'aria-hidden': 'true', style: { '--v': (g.c.percentile / 100).toFixed(4) } }, ui.h('span', {})),
        ui.h('strong', {}, share(g.c.percentile))))))));
}

/** The three lifts side by side as a share of the elite median. */
function glance(ctx, comparisons) {
  const { ui } = ctx;
  const { num } = formatters(ctx);
  const ok = comparisons.filter((c) => c.pool === 'powerlifting' && c.status === 'ok');
  if (ok.length < 2) return null;
  const scale = Math.max(110, ...ok.map((c) => c.percentOfMedian));
  return ui.card({ class: 'ranks-pro-glance', title: 'At a glance', subtitle: 'Share of the median elite lifter. The line marks 100\u00a0%.' },
    ui.h('ul', {}, ok.map((c) => ui.h('li', {},
      ui.h('span', {}, c.liftLabel),
      ui.h('span', { class: 'ranks-pro-bar', 'aria-hidden': 'true',
        style: { '--v': (c.percentOfMedian / scale).toFixed(4), '--ref': (100 / scale).toFixed(4) } }, ui.h('span', {})),
      ui.h('strong', {}, `${num(c.percentOfMedian)}\u00a0%`)))),
    ui.h('p', { class: 'ranks-pro-glance__verdict' }, verdictText(ctx, ok)));
}

/** The share of the elite median month by month, for the lifts that have at least two months. */
function overTime(ctx, { groupLabel, lifts }, state) {
  const { ui } = ctx;
  const { num } = formatters(ctx);
  const offered = LIFTS.filter(([id]) => lifts[id].length >= 2);
  if (!offered.length) return null;
  const box = ui.h('div', {});
  const current = () => offered.find(([id]) => id === state.historyLift) ?? offered[0];
  const draw = () => {
    const [id, label] = current();
    ui.clear(box);
    box.append(progressChart(ui, lifts[id], { title: `${label}: share of the median elite lifter per month`,
      axis: (v) => `${num(v)}\u00a0%`, text: (v) => `${num(v)}\u00a0%` }));
  };
  draw();
  return ui.card({ class: 'ranks-pro-history', title: 'Your share over time',
    subtitle: `Best set of each month (up to 10 reps) as a share of the median elite lifter. All months use today’s bodyweight group (${groupLabel.replace(/^./, (l) => l.toLowerCase())}).` },
    offered.length > 1 ? ui.segmented({ label: 'Lift', value: current()[0], onChange: (v) => { state.historyLift = v; draw(); },
      options: offered.map(([value, label]) => ({ value, label })) }) : null,
    box);
}

/** Weakest against strongest lift, only from sets the estimate can carry, and what would close the difference. */
function verdictText(ctx, comparisons) {
  const { w } = formatters(ctx);
  const rough = comparisons.filter((c) => c.user.quality === 'rough');
  const firm = comparisons.filter((c) => c.user.quality !== 'rough').sort((a, b) => a.percentOfMedian - b.percentOfMedian);
  const left = rough.length ? ` Left out: ${rough.map((c) => NOUN[c.lift]).join(', ')} (more than 10 reps, too rough an estimate).` : '';
  if (firm.length < 2) return `No weakest or strongest lift: that needs two lifts from sets of 10 reps or fewer.${left}`;
  const [low, high] = [firm[0], firm.at(-1)];
  if (high.percentOfMedian - low.percentOfMedian <= BALANCE_POINTS) {
    return `These lifts are within ${BALANCE_POINTS} percentage points of each other, too close to call one the weakest.${left}`;
  }
  const missing = (high.percentOfMedian / 100) * low.reference.median - low.user.e1rmKg;
  return `Compared with elite lifters, the weakest of these lifts is the ${NOUN[low.lift]}, the strongest the ${NOUN[high.lift]}. To reach the same share as the ${NOUN[high.lift]}, the ${NOUN[low.lift]} would need about +${w.kg(missing)} of estimated 1RM.${left}`;
}

const link = (ui, href, text) => ui.h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);

function sourceLine(ctx, source) {
  if (!source) return null;
  return ctx.ui.h('p', { class: 'ranks-pro-meta' }, 'Data: ', link(ctx.ui, source.url, source.title), source.licence ? ` (${source.licence})` : '');
}

/** lead = control above the title: its place does not depend on the text below. */
function poolCard(ctx, pool, comparisons, sources, who, lead) {
  const { ui } = ctx;
  const meta = POOLS[pool];
  return ui.card({ class: 'ranks-pro-pool' },
    lead,
    ui.h('h2', {}, meta.title),
    ui.h('p', { class: 'ranks-note' }, meta.note),
    comparisons.map((c) => comparisonNode(ctx, c, who)),
    sourceLine(ctx, sources.find((s) => s.id === comparisons[0].sourceId)));
}

function sourcesCard(ctx, sources, state) {
  const { ui } = ctx;
  const { when } = formatters(ctx);
  const details = ui.h('details', { class: 'ranks-pro-details', open: state.sourcesOpen },
    ui.h('summary', {}, 'Sources and method'),
    ui.h('div', { class: 'ranks-pro-details__body' },
      sources.map((s) => ui.h('section', {},
        ui.h('h3', {}, link(ui, s.url, s.title)),
        ui.h('p', {}, s.attribution),
        ui.h('p', {}, 'Licence: ', s.licenceUrl ? link(ui, s.licenceUrl, s.licence) : s.licence),
        ui.h('p', {}, `Version ${s.version} · data from ${when(s.from)} to ${when(s.to)}`),
        ui.h('p', {}, `Filter: ${s.filter}`))),
      ui.h('h3', {}, 'How it is calculated'),
      ui.h('p', {}, 'Your number is your best estimated 1-rep max per lift (Epley formula). A set of up to 10 reps is preferred if it reaches at least 90\u00a0% of your highest estimate, because longer sets estimate less exactly, so the Ranks tab can show a slightly higher number. Powerlifting groups use your sex and your bodyweight on the day of the set. The percentile counts everyone below you and half of those level with you.'),
      ui.h('h3', {}, 'Limits'),
      ui.h('ul', {},
        ['A gym estimate is compared with a judged competition lift (paused bench, squat depth).',
          'Competitors are people who enter meets, not average gym-goers; all ages are included.',
          'Raw powerlifting allows knee sleeves.',
          'Your all-time best is compared with the lifters’ results of one meet day.',
          'Elite powerlifters are not salaried professionals.',
          'No comparison controls for age or training years.',
          'These numbers are a reference, not a training target.'].map((t) => ui.h('li', {}, t))),
      ui.h('p', {}, 'Not affiliated with the IPF or OpenPowerlifting.')));
  details.addEventListener('toggle', () => { state.sourcesOpen = !!details.open; });
  return ui.card({}, details);
}

// ---------- "Try other numbers" ----------
/** Checks what was typed (in the unit of the user). Returns { input } for userFromForm, or { error, field }. */
export function readForm(ui, form, units = 'kg') {
  const toKg = (v) => (units === 'lb' ? v / LB_PER_KG : v);
  const shown = (kg) => Math.round(units === 'lb' ? kg * LB_PER_KG : kg);
  if (form.sex !== 'male' && form.sex !== 'female') return { error: 'Choose male or female.', field: 'sex' };
  const [bwMin, bwMax] = FORM_LIMITS.bodyweightKg;
  const bodyweightKg = toKg(ui.parseNumber(form.bodyweight));
  if (!(bodyweightKg >= bwMin - 0.3 && bodyweightKg <= bwMax + 0.3)) return { error: `Bodyweight: enter ${shown(bwMin)} to ${shown(bwMax)} ${units}.`, field: 'bodyweight' };
  const lifts = {};
  for (const [id, label] of LIFTS) {
    const { weight = '', reps = '' } = form.lifts[id] ?? {};
    lifts[id] = null;
    if (!String(weight).trim() && !String(reps).trim()) continue;
    const kg = toKg(ui.parseNumber(weight));
    const n = ui.parseNumber(reps);
    if (!(kg > FORM_LIMITS.weightKg[0] && kg <= FORM_LIMITS.weightKg[1] + 0.3)) return { error: `${label}: enter a weight above 0, up to ${shown(FORM_LIMITS.weightKg[1])} ${units}.`, field: `${id}-weight` };
    if (!(Number.isInteger(n) && n >= FORM_LIMITS.reps[0] && n <= FORM_LIMITS.reps[1])) return { error: `${label}: enter ${FORM_LIMITS.reps.join(' to ')} whole reps.`, field: `${id}-reps` };
    lifts[id] = { weightKg: kg, reps: n };
  }
  if (!Object.values(lifts).some(Boolean)) return { error: 'Enter at least one lift with weight and reps.', field: 'squat-weight' };
  return { input: { sex: form.sex, bodyweightKg, lifts } };
}

function formCard(ctx, state, { onSubmit, onExample }) {
  const { ui } = ctx;
  const w = weightFormat(ctx);
  const form = state.form;
  const fields = {};
  const error = ui.h('p', { class: 'ranks-pro-error', role: 'alert', id: 'ranks-pro-error' });
  const input = (key, value, set, props) => {
    const el = ui.numberInput({ name: key, ...props });
    el.value = value;
    el.addEventListener('input', () => { set(el.value); });
    fields[key] = el;
    return el;
  };
  const sex = ui.segmented({ label: 'Sex', value: form.sex, onChange: (v) => { form.sex = v; },
    options: [{ value: 'male', label: 'Male' }, { value: 'female', label: 'Female' }] });
  const node = ui.h('form', { class: 'fq-form', novalidate: true },
    ui.field({ label: 'Sex', input: sex }),
    ui.field({ label: `Bodyweight (${w.units})`, input: input('bodyweight', form.bodyweight, (v) => { form.bodyweight = v; }) }),
    LIFTS.map(([id, label]) => {
      const lift = (form.lifts[id] ??= { weight: '', reps: '' });
      return ui.h('fieldset', { class: 'ranks-pro-lift' }, ui.h('legend', {}, label),
        ui.field({ label: `Weight (${w.units})`, input: input(`${id}-weight`, lift.weight, (v) => { lift.weight = v; }) }),
        ui.field({ label: 'Reps', input: input(`${id}-reps`, lift.reps, (v) => { lift.reps = v; }, { inputmode: 'numeric' }) }));
    }),
    error,
    ui.button({ label: 'Compare these numbers', variant: 'primary', type: 'submit', block: true }),
    ui.button({ label: 'Use example numbers', variant: 'ghost', block: true, onClick: onExample }));
  node.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const read = readForm(ui, form, w.units);
    Object.values(fields).forEach((el) => el.removeAttribute('aria-invalid'));
    error.textContent = read.error ?? '';
    if (read.error) {
      const bad = fields[read.field];
      bad?.setAttribute('aria-invalid', 'true');
      bad?.setAttribute('aria-describedby', 'ranks-pro-error');
      bad?.focus();
      return;
    }
    onSubmit(read.input);
  });
  const details = ui.h('details', { class: 'ranks-pro-details', open: state.formOpen },
    ui.h('summary', {}, 'Try other numbers'),
    ui.h('div', { class: 'ranks-pro-details__body' },
      ui.h('p', {}, 'Leave a lift empty to skip it. Nothing is saved or added to your training log.'), node));
  details.addEventListener('toggle', () => { state.formOpen = !!details.open; });
  return ui.card({}, details);
}

// ---------- page ----------
/**
 * Renders the page into root. view = computeRanks() view; state is kept by the module, so a redraw keeps what was typed.
 * api = the calculation (pro-benchmark.js); tests may pass their own.
 */
export function renderProBenchmark(root, ctx, { view, state, api = calculation }) {
  const { ui } = ctx;
  const units = weightFormat(ctx).units;
  const page = ui.h('div', { class: 'ranks-stack ranks-pro' });
  root.append(
    ui.screenHead({ title: 'Pro Benchmark', subtitle: 'Your lifts next to competition results',
      actions: ui.button({ label: 'Back', size: 'sm', variant: 'ghost', onClick: () => ctx.back('progress') }) }),
    page);

  const sex = ctx.profile.get()?.sex ?? null;
  const log = ctx.profile.bodyweightLog();
  const latest = log.at(-1)?.weightKg ?? null;
  const asText = (kg) => (kg == null ? '' : ui.inputValue(units === 'lb' ? Math.round(kg * LB_PER_KG * 10) / 10 : kg));
  state.pool ??= LADDER[0].value;
  state.form ??= { sex: sex === 'female' ? 'female' : 'male', bodyweight: asText(latest), lifts: {}, units };
  // the unit was switched in the settings: what stands in the form is converted, not read as the other unit
  if (state.form.units && state.form.units !== units) {
    const convert = (text) => {
      const v = ui.parseNumber(text);
      return Number.isFinite(v) ? ui.inputValue(Math.round((units === 'lb' ? v * LB_PER_KG : v / LB_PER_KG) * 10) / 10) : text;
    };
    state.form.bodyweight = convert(state.form.bodyweight);
    for (const lift of Object.values(state.form.lifts)) lift.weight = convert(lift.weight);
    state.form.units = units;
  }

  const draw = ({ focus } = {}) => {
    ui.clear(page);
    const custom = state.custom;
    const user = custom ? api.userFromForm(custom.input)
      : api.userFromRanks({ exercises: view.exercises, sex, bodyweightOn: bodyweightLookup(log), latestBodyweightKg: latest });
    const model = api.computeBenchmark(user);
    const who = owner(model.source, custom?.example);
    const show = (input, example) => {
      state.custom = { input, example };
      state.formOpen = false;
      draw({ focus: 'banner' });
    };
    const tryExample = () => {
      state.form = { sex: EXAMPLE.sex, bodyweight: asText(EXAMPLE.bodyweightKg), units,
        lifts: Object.fromEntries(Object.entries(EXAMPLE.lifts).map(([id, l]) => [id, { weight: asText(l.weightKg), reps: String(l.reps) }])) };
      show(EXAMPLE, true);
    };

    let banner = null;
    if (custom) {
      banner = ui.h('div', { class: 'ranks-pro-banner', tabindex: '-1', role: 'status' },
        ui.h('p', {}, ui.h('strong', {}, custom.example ? 'Example numbers, not yours' : 'Entered numbers, not your training log'),
          ` · ${custom.input.sex}, ${weightFormat(ctx).kg(custom.input.bodyweightKg)}`),
        ui.button({ label: 'Back to my lifts', size: 'sm', onClick: () => { state.custom = null; draw({ focus: 'first' }); } }));
      page.append(banner);
    }

    let poolSwitch = null;
    if (model.status === 'needs-profile') {
      page.append(ui.card({ glow: true }, ui.emptyState({ title: 'Profile needed',
        text: 'The comparison groups depend on sex and bodyweight. Add both in your profile, or try other numbers below.',
        action: ui.button({ label: 'Open profile', variant: 'primary', onClick: () => ctx.navigate('profile') }) })));
    } else if (model.status === 'no-lifts') {
      page.append(ui.card({ glow: true }, ui.emptyState({ title: 'No squat, bench or deadlift yet',
        text: 'Check off a set of one of these three lifts in a workout and it is compared here.',
        action: ui.h('div', { class: 'ranks-pro-actions' },
          ui.button({ label: 'Go to training', variant: 'primary', onClick: () => ctx.navigate('training') }),
          ui.button({ label: 'See an example', variant: 'ghost', onClick: tryExample })) })));
    } else {
      poolSwitch = ui.segmented({ label: 'Compare with', value: state.pool, options: LADDER, onChange: (v) => { state.pool = v; draw({ focus: 'pool' }); } });
      page.append(...[
        standing(ctx, model.comparisons, who),
        glance(ctx, model.comparisons),
        custom ? null : overTime(ctx, api.shareHistory({ exercises: view.exercises, sex, bodyweightKg: latest }), state),
        poolCard(ctx, state.pool, model.comparisons.filter((c) => c.pool === state.pool), model.sources, who, poolSwitch),
      ].filter(Boolean));
    }
    page.append(formCard(ctx, state, { onSubmit: (input) => show(input, false), onExample: tryExample }));
    if (model.sources.length) page.append(sourcesCard(ctx, model.sources, state));

    if (focus === 'banner') banner?.focus();
    else if (focus === 'pool') poolSwitch?.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  };
  draw();
}
