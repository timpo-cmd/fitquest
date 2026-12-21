// Profile module (#/profile, onboarding on first start). Owner: Onboarding Developer.
// ctx.profile here is the writable profile service (js/core/profile.js).
// Storage: ctx.db = namespace "profile"; the names "profile" and "bodyweight" are reserved for js/core/profile.js.
//   doc targets  { calories, protein, carbs, fat, weightKg, updatedAt }  = what nutrition last computed from the profile
import { createViews } from './views.js';

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>';

let views = null;

export default {
  id: 'profile',
  route: 'profile',
  title: 'Profile',
  icon: ICON,
  tab: false, // no tab: reached through Settings and the first-start redirect
  init(ctx) {
    views = createViews();
    const targets = ctx.db.doc('targets');
    let stamp = 0;
    ctx.bus.on('nutrition.goals.updated', ({ payload }) => {
      if (payload.source !== 'profile') return;
      const { calories, protein, carbs, fat } = payload;
      stamp = Math.max(Date.now(), stamp + 1);
      targets.set({ calories, protein, carbs, fat, weightKg: ctx.profile.latestBodyweight()?.weightKg ?? null, updatedAt: stamp });
    });
  },
  /** Shell hook, runs before every screen: until the profile is complete, every route leads to the setup. */
  redirect({ route }, ctx) {
    return route !== 'profile' && !ctx.profile.isComplete() ? 'profile/setup' : null;
  },
  /** Shell hook: section shown at the top of the Settings sheet. */
  settings(ctx, { close }) {
    return ctx.ui.button({ label: 'Profile & goals', block: true, onClick: () => { close(); ctx.navigate('profile'); } });
  },
  mount(root, ctx) {
    views.mount(root, ctx);
  },
  unmount() {
    views.unmount();
  },
};
