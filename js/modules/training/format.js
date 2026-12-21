// Display helpers shared by the training views. Owner: Training Developer.
import { matchExercise } from '../../core/exercises.js';
import { toDisplayWeight } from './logic.js';

export const PR_LABELS = { weight: 'Heaviest weight', reps: 'Most reps', e1rm: 'Est. 1RM', volume: 'Session volume' };

export function formatters(ctx) {
  const { ui } = ctx;
  const units = ctx.settings.get().units;
  const weight = (kg) => `${ui.fmt(toDisplayWeight(kg, units), 2)} ${units}`;
  const volume = (kg) => `${ui.fmt(toDisplayWeight(kg, units))} ${units}`;
  const day = (key) => ui.fmtDate(key, { weekday: 'short', day: 'numeric', month: 'short' });
  /** name: the exercise, so added weight is shown as such ("+10 kg × 8", "bodyweight × 8"). */
  const set = (s, name) => {
    if (matchExercise(name)?.load !== 'bodyweight') return `${weight(s.weightKg)} × ${s.reps}`;
    return `${s.weightKg > 0 ? `+${weight(s.weightKg)}` : 'bodyweight'} × ${s.reps}`;
  };
  /** Logged weight of an exercise: "40 kg", for pull-ups and dips "+10 kg" / "bodyweight". */
  const load = (kg, name) => (matchExercise(name)?.load !== 'bodyweight' ? weight(kg) : kg > 0 ? `+${weight(kg)}` : 'bodyweight');
  /** A strength record as text, e.g. "Most reps: 10 reps at 40 kg (before 8)". */
  const pr = (p) => {
    const value = (v) => (p.kind === 'weight' ? load(v, p.exerciseName) : weight(v));
    if (p.kind === 'reps') return `${PR_LABELS.reps}: ${p.value} ${p.value === 1 ? 'rep' : 'reps'} at ${load(p.weightKg, p.exerciseName)} (before ${p.previous})`;
    const note = p.kind === 'e1rm' && matchExercise(p.exerciseName)?.load === 'bodyweight' ? ' incl. bodyweight' : '';
    return `${PR_LABELS[p.kind]}${note}: ${value(p.value)} (before ${value(p.previous)})`;
  };
  /** Several sets in short: "45 kg × 8", "42.5 kg × 8, 8, 7", "+10 kg × 8 · bodyweight × 8, 8". */
  const setList = (sets, name) => {
    const groups = [];
    for (const s of sets) {
      if (groups.at(-1)?.weightKg === s.weightKg) groups.at(-1).reps.push(s.reps); else groups.push({ weightKg: s.weightKg, reps: [s.reps] });
    }
    return groups.map((g) => `${load(g.weightKg, name)} × ${g.reps.every((r) => r === g.reps[0]) ? g.reps[0] : g.reps.join(', ')}`).join(' · ');
  };
  return { units, weight, volume, day, set, setList, pr };
}
