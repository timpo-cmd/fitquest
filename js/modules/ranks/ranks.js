// Ranks module: strength rank per logged exercise (#/progress) and its detail page (#/progress/<exercise key>). Owner: Rank Developer.
// Gets: ctx.profile (read-only), training.* events (incl. the boot-time history backfill of training),
// profile.updated / profile.bodyweight.* events; emits ranks.tier.changed (docs/CONTRACT.md, tiers in docs/ranks.md).
// Storage: ctx.db = namespace "ranks" (device-only, derived; see service.js). Rank-up highlight in ctx.slots.fx.
import { createRanks } from './service.js';
import { openCard } from './card-view.js';
import { renderExercise } from './detail.js';
import { gainsCard } from './summary.js';
import { renderProBenchmark } from './pro-view.js';
import { renderProgress, showRankUp, showStronger } from './views.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9L12 3Z"/></svg>';

let svc = null;
let offScreen = [];

export default {
  id: 'ranks',
  route: 'progress',
  title: 'Ranks',
  icon: ICON,

  init(ctx) {
    svc?.stop();
    svc = createRanks({ db: ctx.db, bus: ctx.bus, profile: ctx.profile });
    svc.onChange((change) => { if (change.live && change.up) showRankUp(ctx, change); });
    svc.onStronger((gain) => showStronger(ctx, gain));
    // after training's boot catch-up (also on app.ready, registered earlier): announce what changed silently
    ctx.bus.on('app.ready', () => svc.refresh());
    ctx.bus.on('app.data.changed', () => svc.refresh()); // after training's catch-up of synced workouts
  },

  /** Shell hook: the "Stronger" card in the summary of a finished workout. */
  workoutSummary: (ctx, { workoutId, earlier }) => gainsCard(ctx, svc.gainsOf(workoutId, earlier)),

  mount(root, ctx) {
    this.unmount();
    const [key] = ctx.params ?? [];
    const state = { metric: 'score' };
    const pro = {}; // Pro Benchmark: typed numbers and chosen position, kept while the page is open, never stored
    const draw = () => {
      ctx.ui.clear(root);
      if (key === 'pro-benchmark') renderProBenchmark(root, ctx, { view: svc.view(), state: pro });
      else if (key) renderExercise(root, ctx, svc.view(), key, state); else renderProgress(root, ctx, svc.view(), { shareCard: openCard });
    };
    draw();
    offScreen = ['ranks.tier.changed', 'app.settings.changed', 'profile.updated', 'profile.bodyweight.logged', 'profile.bodyweight.removed', 'training.set.logged', 'training.set.unlogged',
      'training.workout.deleted', 'training.workout.discarded'].map((type) => ctx.bus.on(type, draw));
  },

  unmount() {
    offScreen.forEach((off) => off());
    offScreen = [];
  },
};
