// Nutrition module: one-screen tracker. Owner: Nutrition Developer (only files in js/modules/nutrition/).
// Contract: emits nutrition.* events (docs/CONTRACT.md). Storage: ctx.db -> namespace "nutrition".
import { createTracker } from './tracker.js';
import { createViews } from './views.js';
import { createOffClient } from './off.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7c-3-3-8-1-8 4 0 5 4 10 8 10s8-5 8-10c0-5-5-7-8-4Z"/><path d="M12 7c0-2 1-4 3-5"/></svg>';

let tracker = null;
let views = null;

export default {
  id: 'nutrition',
  route: 'nutrition',
  title: 'Nutrition',
  icon: ICON,

  init(ctx) {
    // data of the removed goal calculator (core copies it into the shared profile once): stays device-only
    ctx.db.doc('profile', { local: true });
    tracker = createTracker({ db: ctx.db, bus: ctx.bus, profile: ctx.profile });
    views = createViews({ tracker, off: createOffClient(), db: ctx.db });
    // after app.ready, so every module is already listening
    ctx.bus.once('app.ready', () => {
      tracker.closeDay();
    });
  },

  mount(root, ctx) {
    views.mount(root, ctx);
  },

  unmount() {
    views.unmount();
  },
};
