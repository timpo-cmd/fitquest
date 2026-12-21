// Page #/nutrition/week/<Monday>: calories of 7 days, average per day beside the current goal. Owner: Nutrition Developer.
// Goals of earlier days are not stored, so the goal is always called "Current goal". No streaks, no colours for good or bad.
import { addDays, mondayOf, weekFrom, weekOverview } from './week.js';

const MACROS = [['calories', 'Calories', 'kcal'], ['protein', 'Protein', 'g'], ['carbs', 'Carbs', 'g'], ['fat', 'Fat', 'g']];

export function renderWeek(root, ctx, tracker) {
  const { ui } = ctx;
  const today = ui.todayKey();
  const monday = weekFrom(ctx.params?.[1], today);
  const sunday = addDays(monday, 6);
  const { days, average, counted } = weekOverview({ monday, today, entries: tracker.entriesBetween(monday, sunday) });
  const goals = tracker.goals();
  const goalLabel = tracker.hasGoals() ? 'Current goal' : 'Example goal';

  const day = (key, year) => ui.fmtDate(key, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
  const range = `${day(monday, monday.slice(0, 4) !== sunday.slice(0, 4))} – ${day(sunday, true)}`;

  /** The page is drawn anew: the focus goes back to the button that was pressed (or its neighbour at the end). */
  function turn(weeks) {
    ctx.navigate(`nutrition/week/${addDays(monday, 7 * weeks)}`, { replace: true });
    const [previous, next] = root.ownerDocument?.querySelectorAll?.('.nutrition-week__nav button') ?? [];
    const pressed = weeks < 0 ? previous : next;
    (pressed?.disabled ? (weeks < 0 ? next : previous) : pressed)?.focus();
  }
  const first = tracker.firstDate();
  const nav = ui.h('div', { class: 'nutrition-week__nav' },
    ui.button({ label: '‹', ariaLabel: 'Previous week', disabled: !first || first >= monday, onClick: () => turn(-1) }),
    ui.h('h2', {}, range),
    ui.button({ label: '›', ariaLabel: 'Next week', disabled: monday >= mondayOf(today), onClick: () => turn(1) }));

  const max = Math.max(goals.calories, ...days.map((d) => d.totals?.calories ?? 0));
  const share = (kcal) => `${Math.round((kcal / max) * 1000) / 10}%`;
  const TEXT = { none: 'No entries', today: 'Nothing yet', future: '–' };
  const row = (d) => ui.h('li', { class: ['nutrition-week__day', `is-${d.state}`] },
    ui.h('span', { class: 'nutrition-week__date' }, ui.fmtDate(d.date, { weekday: 'short', day: 'numeric' }),
      d.state === 'today' ? ui.h('span', { class: 'nutrition-week__today' }, 'Today, so far') : null),
    ui.h('span', { class: 'nutrition-week__track', 'aria-hidden': 'true', style: { '--goal': share(goals.calories), '--w': share(d.totals?.calories ?? 0) } },
      d.totals ? ui.h('span', { class: 'nutrition-week__bar' }) : null),
    ui.h('span', { class: 'nutrition-week__kcal' }, d.totals ? `${ui.fmt(d.totals.calories)} kcal` : TEXT[d.state]));

  root.append(
    ui.screenHead({ title: 'Week', subtitle: 'Calories and macros per day', actions: ui.button({ label: 'Back', size: 'sm', variant: 'ghost', onClick: () => ctx.back('nutrition') }) }),
    nav,
    ui.card({ title: 'Average per day', subtitle: average ? `From ${counted} ${counted === 1 ? 'day' : 'days'} with entries${days.some((d) => d.state === 'today') ? ', without today' : ''}` : 'No finished day with entries in this week' },
      ui.h('table', { class: 'nutrition-week__table' },
        ui.h('thead', {}, ui.h('tr', {}, ui.h('td'), ui.h('th', { scope: 'col' }, 'Average'), ui.h('th', { scope: 'col' }, goalLabel))),
        ui.h('tbody', {}, MACROS.map(([key, label, unit]) => ui.h('tr', {}, ui.h('th', { scope: 'row' }, label),
          ui.h('td', {}, average ? `${ui.fmt(average[key])} ${unit}` : '–'), ui.h('td', {}, `${ui.fmt(goals[key])} ${unit}`)))))),
    ui.card({ title: 'Calories', subtitle: `Vertical line: ${goalLabel.toLowerCase()}, ${ui.fmt(goals.calories)} kcal` },
      ui.h('ul', { class: 'nutrition-week__days' }, days.map(row))));
}
