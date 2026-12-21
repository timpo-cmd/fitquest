// Training module. Owner: Training Developer (only files in js/modules/training/).
// Contract: emits training.* events (docs/CONTRACT.md). Storage: ctx.db -> namespace "training".
// Weights are stored and emitted in kg; display in ctx.settings.get().units.
// Routes: training (plans) · training/plan/<id|new> · training/workout · training/history[/<id>] · training/progress[/<exerciseId>]
//         training/finished/<id> (summary after "Finish workout") · training/summary/<id> (the same, from the history)

import { createTraining } from './service.js';
import { renderPlans, renderEditor } from './plans.js';
import { renderWorkout } from './workout.js';
import { renderHistory, renderDetail, renderProgress } from './review.js';
import { renderSummary } from './summary.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12"/></svg>';

const FILES = ['logic.js', 'service.js', 'format.js', 'plans.js', 'picker.js', 'workout.js', 'review.js', 'suggest.js', 'summary.js'];
let svc = null;
let stopView = null; // timers of the workout view
let offSettings = null;

/** The service worker does not precache these files and does not control the very first load,
 *  so request them once more as soon as it does: the app then works offline after one visit. */
function warmOfflineCache() {
  const sw = globalThis.navigator?.serviceWorker;
  if (!sw) return;
  const warm = () => FILES.forEach((file) => fetch(new URL(file, import.meta.url)).catch(() => {}));
  if (!sw.controller) sw.addEventListener('controllerchange', warm, { once: true });
}

export default {
  id: 'training',
  route: 'training',
  title: 'Training',
  icon: ICON,

  init(ctx) {
    svc = createTraining({ db: ctx.db, bus: ctx.bus, bodyweightOn: (date) => ctx.profile?.bodyweightOn(date) });
    // once all modules listen: announce finished workouts this device never sent as live events (history, imports)
    ctx.bus.on('app.ready', () => {
      try { svc.reconcile(); } catch (err) { console.error('[training] history catch-up failed', err); }
    });
    warmOfflineCache();
  },

  /** Old browser entries can point to a workout that is finished or deleted by now: replace them, so "back" never ends there. */
  redirect({ route, params: [view, id] }) {
    if (route !== 'training') return null;
    if (view === 'workout' && !svc.active()) return 'training';
    if (['finished', 'summary', 'history'].includes(view) && id && !svc.workout(id)) return 'training/history';
    return null;
  },

  /** ctx.params holds sub-route parts, e.g. #/training/history/w-1 -> ['history', 'w-1']. */
  mount(root, ctx) {
    this.unmount(); // the shell does not unmount between sub-routes of the same module
    const { ui } = ctx;
    const [view = 'plans', id] = ctx.params;
    const draw = () => {
      stopView?.();
      stopView = null;
      ui.clear(root);
      if (view === 'workout') { stopView = renderWorkout(root, ctx, svc); return; }
      if (view === 'plan' && id) { renderEditor(root, ctx, svc, id); return; }
      if (view === 'history' && id) { renderDetail(root, ctx, svc, id); return; }
      if ((view === 'finished' || view === 'summary') && id) { renderSummary(root, ctx, svc, id, { justFinished: view === 'finished' }); return; }

      const tab = ['history', 'progress'].includes(view) ? view : 'plans';
      const running = svc.active();
      const box = ui.h('div', { class: 'training-stack' });
      root.append(
        ui.screenHead({ title: 'Training', subtitle: 'Plans, workouts & records' }),
        running ? ui.card({ glow: true, title: 'Workout in progress', subtitle: `${running.planName} · ${running.dayName}` },
          ui.button({ label: 'Resume workout', variant: 'primary', block: true, onClick: () => ctx.navigate('training/workout') })) : '',
        ui.segmented({ label: 'Training view', value: tab, onChange: (v) => ctx.navigate(v === 'plans' ? 'training' : `training/${v}`),
          options: [{ value: 'plans', label: 'Plans' }, { value: 'history', label: 'History' }, { value: 'progress', label: 'Charts' }] }),
        box);
      if (tab === 'history') renderHistory(box, ctx, svc);
      else if (tab === 'progress') renderProgress(box, ctx, svc, id);
      else renderPlans(box, ctx, svc);
    };
    draw();
    // unit switch in the settings sheet: redraw (but never throw away an unsaved plan draft)
    if (view !== 'plan') offSettings = ctx.bus.on('app.settings.changed', draw);
  },

  unmount() {
    stopView?.();
    offSettings?.();
    stopView = offSettings = null;
  },
};
