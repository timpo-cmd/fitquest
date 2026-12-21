// Weekly macro overview (pure, no DOM). Owner: Nutrition Developer. Weeks start on Monday.
import { MACRO_KEYS, round1, sumMacros } from './logic.js';

const DAY_MS = 864e5;
const number = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / DAY_MS; };
const keyOf = (n) => new Date(n * DAY_MS).toISOString().slice(0, 10);

export const addDays = (key, n) => keyOf(number(key) + n);
/** Day 0 (1970-01-01) was a Thursday. */
export const mondayOf = (key) => { const n = number(key); return keyOf(n - ((((n + 3) % 7) + 7) % 7)); };

/** The Monday asked for in the address; anything that is not a day, or lies in the future, leads to the current week. */
export function weekFrom(param, today) {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(param ?? '') && Number.isFinite(number(param)) && keyOf(number(param)) === param;
  return mondayOf(valid && param < today ? param : today);
}

/**
 * → { days: 7 × { date, state: 'logged' | 'none' | 'today' | 'future', totals | null }, average | null, counted }
 * The average is taken over the finished days with entries: neither days without entries nor today count.
 */
export function weekOverview({ monday, today, entries }) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const mine = entries.filter((e) => e.date === date);
    const state = date === today ? 'today' : date > today ? 'future' : mine.length ? 'logged' : 'none';
    return { date, state, totals: mine.length ? sumMacros(mine) : null };
  });
  const full = days.filter((d) => d.state === 'logged');
  const average = full.length ? Object.fromEntries(MACRO_KEYS.map((k) => [k, round1(full.reduce((s, d) => s + d.totals[k], 0) / full.length)])) : null;
  return { days, average, counted: full.length };
}
