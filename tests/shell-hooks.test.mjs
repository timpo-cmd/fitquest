// Shell hook points for the profile + ranks modules (route redirect, hidden tab, Settings section). Owner: Architect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText } from './fake-dom.mjs';
import { followRedirects } from '../js/core/router.js';

test('router: followRedirects sends a route on until no module redirects (max 3 hops)', () => {
  const routes = ['nutrition', 'profile', 'progress'];
  const toSetup = ({ route }) => (route === 'profile' ? null : 'profile/setup');
  assert.deepEqual(followRedirects({ route: 'progress', params: [] }, toSetup, routes, 'nutrition'), { route: 'profile', params: ['setup'], redirected: true });
  assert.deepEqual(followRedirects({ route: 'progress', params: ['x'] }, () => null, routes, 'nutrition'), { route: 'progress', params: ['x'], redirected: false });
  const loop = followRedirects({ route: 'nutrition', params: [] }, ({ route }) => (route === 'nutrition' ? 'progress' : 'nutrition'), routes, 'nutrition');
  assert.ok(routes.includes(loop.route), 'a redirect loop stops instead of hanging');
  assert.equal(followRedirects({ route: 'nutrition', params: [] }, () => 'nope', routes, 'nutrition').route, 'nutrition', 'unknown target -> default');
});

const document = installDom({ hash: '#/progress' });
// without a complete profile every route leads to the first-start setup
globalThis.localStorage.setItem('fq:d:profile:profile', JSON.stringify({ value: { sex: 'male', age: 30, heightCm: 180, activity: 'light', goal: 'maintain', weeklyPaceKg: 0, completedAt: 1 } }));
globalThis.localStorage.setItem('fq:c:profile:bodyweight', JSON.stringify({ 'bw-2026-12-01': { id: 'bw-2026-12-01', date: '2026-12-01', weightKg: 80 } }));
await import('../js/app.js');
const app = globalThis.window.__fitquest;
const sheets = () => document.getElementById('sheets');

test('#/progress mounts the ranks module; the profile module has a route but no tab', () => {
  assert.ok(document.getElementById('screen').querySelector('.screen--ranks'));
  const tabs = document.getElementById('tabbar').querySelectorAll('.tab').map((t) => t.dataset.route);
  assert.deepEqual(tabs, ['nutrition', 'training', 'progress']);
});

test('the backup card is above the start pages only, and never while a workout is running', async () => {
  const screen = document.getElementById('screen');
  const { default: training } = await import('../js/modules/training/training.js');
  const { createBackupView } = await import('../js/core/backup-view.js');
  const { createBackup } = await import('../js/core/backup.js');
  assert.equal(screen.querySelector('.backup'), null, 'no card without old data');
  const old = Date.now() - 20 * 86_400_000;
  globalThis.localStorage.setItem('fq:c:nutrition:entries', JSON.stringify({ a: { id: 'a', createdAt: old, updatedAt: old } }));
  assert.ok(createBackupView({ store: app.store, backup: createBackup({ store: app.store }) }).card());
  assert.equal(training.busy(), false);
  app.store.doc('training', 'activeWorkout', { local: true }).set({ id: 'w', exercises: [] });
  assert.equal(training.busy(), true);
  app.store.doc('training', 'activeWorkout', { local: true }).set(null);
  assert.equal(training.busy(), false);
  globalThis.localStorage.removeItem('fq:c:nutrition:entries');
});

test('the shell exposes the shared profile service', () => {
  assert.equal(typeof app.profile.save, 'function');
  assert.equal(app.profile.get().heightCm, 180);
});

test('Settings shows the sections modules hand in; "Profile & goals" opens #/profile', async () => {
  await document.getElementById('settings-btn').click();
  const btn = byText(sheets(), 'button', 'Profile & goals');
  assert.ok(btn, 'profile settings section is shown');
  await btn.click();
  assert.equal(globalThis.location.hash, '#/profile');
  assert.equal(sheets().querySelectorAll('.fq-sheet').length, 0, 'the sheet closes');
});
