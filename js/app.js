// FitQuest bootstrap. Owner: Architect.
// Wires store + bus + router + modules. Modules are registered in MODULES below and never import each other.
import { createStore } from './core/storage.js';
import { createBus } from './core/events.js';
import { createRouter } from './core/router.js';
import { createSync, httpAdapter, startAuto } from './core/sync.js';
import { createSyncView } from './core/sync-view.js';
import { createSafety } from './core/safety.js';
import { watchUpdates, createUpdateCheck } from './core/update.js';
import { createUpdateView } from './core/update-view.js';
import { createBackup, keepData } from './core/backup.js';
import { createBackupView } from './core/backup-view.js';
import * as ui from './core/ui.js';
import { SYNC_URL } from './config.js';
import * as contract from './core/contract.js';
import { createProfile, readonlyProfile } from './core/profile.js';

import nutrition from './modules/nutrition/nutrition.js';
import training from './modules/training/training.js';
import ranks from './modules/ranks/ranks.js';
import profile from './modules/profile/profile.js';

export const APP_VERSION = '0.1.0';
// Order = tab order. A module with `tab: false` has a route but no tab (profile: reached via Settings/onboarding).
const MODULES = [nutrition, training, ranks, profile];
const DEFAULT_ROUTE = nutrition.route;
const DEFAULT_SETTINGS = { units: 'kg', reducedMotion: 'system' }; // reducedMotion: system | on | off

const store = createStore();
store.migrate('core', {}); // core migrations go here: { 2: (store) => {...} }
const bus = createBus({ store });
const profileService = createProfile({ store, bus }); // shared profile + bodyweight log (js/core/profile.js)
const profileView = readonlyProfile(profileService);
const settingsDoc = store.doc('core', 'settings');
const backup = createBackup({ store }); // last backup + reminder (js/core/backup.js)
// sync between the user's own devices, off until a code is entered (js/core/sync.js, docs/CONTRACT.md §4)
const safety = createSafety();
const sync = createSync({ store, http: httpAdapter({ url: SYNC_URL }), safety, onApplied: dataArrived });
const syncView = createSyncView({ sync, store, safety, onRestore: restoreCopy });
const backupView = createBackupView({ store, backup, where: () => (sync.isOn() ? 'On this device, synced encrypted' : 'Stored only on this device') });
const getSettings = () => ({ ...DEFAULT_SETTINGS, ...settingsDoc.get({}) });

const els = {
  screen: document.getElementById('screen'),
  tabbar: document.getElementById('tabbar'),
  fx: document.getElementById('fx'),
};

function applyMotion() {
  const pref = getSettings().reducedMotion;
  const system = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reduced = pref === 'on' || (pref === 'system' && system);
  document.documentElement.dataset.reducedMotion = String(reduced);
  return reduced;
}
matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', () => applyMotion());

function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  settingsDoc.set(next);
  const reducedMotion = applyMotion();
  bus.emit('app.settings.changed', { reducedMotion, units: next.units });
}

/** The sign-in (= sync code) as far as a module may see it. */
const account = {
  signedIn: () => { const s = sync.state(); return s.on && s.status !== 'locked'; },
  token: () => sync.state().token ?? null,
  openSignIn,
  /** Sends what is waiting now. 'saved' = it is in the account. */
  async sync() {
    let r = await sync.run();
    if (r.status === 'ok' && sync.pendingCount()) r = await sync.run(); // a run that was already on its way
    return r.status === 'ok' && !sync.pendingCount() ? 'saved' : 'waiting';
  },
};

/** Context handed to each module. db is scoped to the module's own storage namespace. */
function contextFor(mod) {
  return {
    moduleId: mod.id,
    bus,
    db: {
      collection: (name, opts) => store.collection(mod.id, name, opts),
      doc: (name, opts) => store.doc(mod.id, name, opts),
      migrate: (migrations) => store.migrate(mod.id, migrations),
      transaction: (fn) => store.transaction(fn),
    },
    ui,
    contract,
    navigate: (path, opts) => router.navigate(path, opts),
    back: (fallback) => router.back(fallback),
    settings: { get: getSettings, motionAllowed: ui.motionAllowed },
    account,
    // profile: read-only for everyone; the profile module alone may save / log bodyweight.
    profile: mod.id === 'profile' ? profileService : profileView,
    slots: { fx: els.fx },
    // Hook: every module may add a card to the summary of a finished workout (docs/CONTRACT.md)
    workoutSummary: (info) => MODULES.flatMap((m) => {
      try { return m.workoutSummary?.(contexts.get(m.id), info) ?? []; }
      catch (err) { console.error(`[app] workout summary of "${m.id}" failed`, err); return []; }
    }),
  };
}

const contexts = new Map(MODULES.map((m) => [m.id, contextFor(m)]));

// ---- module init (once, even if their screen is never opened: e.g. ranks listens to training events) ----
for (const mod of MODULES) {
  try { mod.init?.(contexts.get(mod.id)); }
  catch (err) { console.error(`[app] init of module "${mod.id}" failed`, err); }
}

// ---- tab bar ----
for (const mod of MODULES.filter((m) => m.tab !== false)) {
  els.tabbar.append(ui.h('a', { class: ['tab', `tab--${mod.id}`], href: `#/${mod.route}`, dataset: { route: mod.route } },
    ui.h('span', { 'aria-hidden': 'true', html: mod.icon }), ui.h('span', {}, mod.title)));
}

/** The backup card is only for start pages (a tab without sub-route) and never appears while a workout is running. */
function backupCard(mod, params) {
  backupView.noCard();
  if (mod.tab === false || params.length) return null;
  try { return MODULES.some((m) => m.busy?.()) ? null : backupView.card(); }
  catch (err) { console.error('[app] backup card failed', err); return null; }
}

// ---- router ----
let active = null; // { mod }
const router = createRouter({
  routes: MODULES.map((m) => m.route),
  defaultRoute: DEFAULT_ROUTE,
  // Hook: a module's redirect({ route, params }, ctx) → 'path' | null runs before every screen (onboarding gate).
  redirect: (target) => {
    for (const m of MODULES) {
      try { const to = m.redirect?.(target, contexts.get(m.id)); if (to) return to; }
      catch (err) { console.error(`[app] redirect of "${m.id}" failed`, err); }
    }
    return null;
  },
  onChange({ route, params, scrollY }) {
    const mod = MODULES.find((m) => m.route === route);
    if (active && active.mod !== mod) { try { active.mod.unmount?.(); } catch (e) { console.error(e); } }
    for (const a of els.tabbar.querySelectorAll('.tab')) {
      if (a.dataset.route === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    }
    ui.clear(els.screen);
    const root = ui.h('section', { class: ['screen', `screen--${mod.id}`], 'aria-label': mod.title });
    const card = backupCard(mod, params);
    if (card) els.screen.append(card);
    els.screen.append(root);
    document.title = `${mod.title} · FitQuest`;
    try { mod.mount(root, { ...contexts.get(mod.id), params }); }
    catch (err) {
      console.error(`[app] mount of "${mod.id}" failed`, err);
      root.append(ui.card({}, ui.emptyState({ title: 'Something went wrong', text: String(err.message || err) })));
    }
    active = { mod };
    els.screen.focus({ preventScroll: true });
    window.scrollTo(0, scrollY);
    bus.emit('app.route.changed', { route, params });
  },
});

// ---- data from another device ----
const busyNow = () => MODULES.some((m) => { try { return !!m.busy?.(); } catch { return false; } });
/** After a merge: modules catch up (app.data.changed), the screen is drawn again unless the user is typing or a sheet is open. */
function dataArrived(modules) {
  bus.emit('app.data.changed', { source: 'sync', modules });
  const typing = document.activeElement?.matches?.('input, textarea, select, [contenteditable]');
  if (!typing && !document.querySelector('#sheets > *') && !busyNow()) router.refresh();
}
function restoreCopy(dump) {
  try {
    store.importAll(dump);
    ui.toast('Safety copy restored – reloading', { variant: 'success' });
    setTimeout(() => location.reload(), 600);
  } catch (e) { ui.toast(`Restore failed: ${e.message}`, { variant: 'danger' }); }
}

// ---- settings sheet (shell-owned) ----
/** Hook: a module's settings(ctx, { close }) → Node | null is shown in the Settings sheet (module order). */
function moduleSettings(close) {
  return MODULES.map((m) => {
    try { return m.settings?.(contexts.get(m.id), { close }) ?? null; }
    catch (err) { console.error(`[app] settings of "${m.id}" failed`, err); return null; }
  });
}

// read before the service worker can switch versions: the version this page was started from
const updateView = createUpdateView({ check: createUpdateCheck({ container: 'serviceWorker' in navigator ? navigator.serviceWorker : undefined }) });

function openSettings() {
  const s = getSettings();
  ui.sheet({
    title: 'Settings',
    content: (close) => ui.h('div', { class: 'fq-form' },
      ...moduleSettings(close),
      ui.field({ label: 'Animations', input: ui.segmented({ label: 'Animations', value: s.reducedMotion,
        options: [{ value: 'system', label: 'System' }, { value: 'off', label: 'Full' }, { value: 'on', label: 'Reduced' }],
        onChange: (v) => saveSettings({ reducedMotion: v }) }) }),
      ui.field({ label: 'Weight unit', input: ui.segmented({ label: 'Weight unit', value: s.units,
        options: [{ value: 'kg', label: 'kg' }, { value: 'lb', label: 'lb' }], onChange: (v) => saveSettings({ units: v }) }) }),
      syncView.settings(),
      backupView.settings({ onImport: importBackup }),
      updateView.settings(),
      ui.button({ label: 'Reset all data', variant: 'danger', block: true, onClick: resetAll }),
      ui.h('p', { class: 'fq-card__subtitle' }, `FitQuest v${APP_VERSION} · contract v${contract.CONTRACT_VERSION}`)),
  });
}

/** Only the sync card, for "Sign in" (e.g. from the photo sheet). The screen is redrawn afterwards with the account's data. */
function openSignIn() {
  ui.sheet({ title: 'Sign in', content: ui.h('div', { class: 'fq-form' }, syncView.settings()), onClose: () => {
    // a new device that just got its profile from the account leaves the setup screen
    if (location.hash.startsWith('#/profile/setup') && profileService.isComplete()) router.navigate(DEFAULT_ROUTE);
    else router.refresh();
  } });
}

function importBackup() {
  // some phones label a downloaded .json as plain text or unknown and would grey it out; the content is checked anyway
  const picker = ui.h('input', { type: 'file', accept: 'application/json,.json,text/plain,application/octet-stream' });
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0]; if (!file) return;
    const synced = sync.isOn() ? ' Sync is on: your other devices get the same data at the next sync.' : '';
    if (!await ui.confirmDialog({ title: 'Import backup?', text: `Your profile on this device is replaced by the one in the backup, including height, goal and goal weight. So are your bodyweight log, meals, plans and workouts. To keep the current data, export a backup first.${synced}`, confirmLabel: 'Import', danger: true })) return;
    try {
      store.importAll(JSON.parse(await file.text()));
      try { backup.imported(); } catch (err) { console.warn('[app] import time not stored', err); }
      ui.toast('Backup imported – reloading', { variant: 'success' });
      setTimeout(() => location.reload(), 600);
    } catch (e) { ui.toast(`Import failed: ${e.message}`, { variant: 'danger' }); }
  });
  picker.click();
}
async function resetAll() {
  const on = sync.isOn();
  const text = on ? 'Sync is on: this deletes your profile, bodyweight log, goals, meals, plans, workouts and ranks on this device AND on your other devices at their next sync. To clear only this device, turn sync off first.'
    : 'This deletes your profile, bodyweight log, goals, meals, plans, workouts and ranks on this device.';
  if (await ui.confirmDialog({ title: 'Reset FitQuest?', text, confirmLabel: 'Delete everything', danger: true })) {
    if (on) store.clearAll({ keep: ['fq:d:core:sync'] }); // the deletion reaches the other devices
    else store.clearAll({ forget: true }); // like a new device: nothing left that a later sync could send
    location.reload();
  }
}
document.getElementById('settings-btn').addEventListener('click', openSettings);

// ---- start ----
applyMotion();
document.getElementById('boot-msg')?.remove();
bus.emit('app.ready', { version: APP_VERSION });
router.start();
keepData({ store, backup });
startAuto({ sync, store, busy: busyNow });

if ('serviceWorker' in navigator && window.isSecureContext) { // HTTPS, or the PC's own server
  watchUpdates({ container: navigator.serviceWorker });
}

// Debug handle for the integration tester (read/emit from DevTools). Not an API for modules.
window.__fitquest = { store, bus, sync, profile: profileService, version: APP_VERSION };
