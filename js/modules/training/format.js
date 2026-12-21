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
  const prValue = (pr, v) => (pr.unit === 'reps' ? `${v} reps` : pr.kind === 'volume' ? volume(v) : weight(v));
  const pr = (p) => `${PR_LABELS[p.kind]}: ${prValue(p, p.value)} (before ${prValue(p, p.previous)})`;
  return { units, weight, volume, day, set, pr };
}
