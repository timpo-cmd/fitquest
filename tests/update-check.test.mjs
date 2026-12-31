// "Check for updates" button in Settings: logic (js/core/update.js) and card (js/core/update-view.js). node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText } from './fake-dom.mjs';
import { createUpdateCheck } from '../js/core/update.js';

installDom();
const { createUpdateView } = await import('../js/core/update-view.js');

/** Worker that moves through states like the browser's; `states` are the ones it reaches after postMessage/updates. */
function worker(final = 'installed') {
  const w = new EventTarget();
  w.state = 'installing';
  w.messages = [];
  w.postMessage = (m) => { w.messages.push(m); if (m === 'activate') setTimeout(() => move('activated'), 0); };
  const move = (s) => { w.state = s; w.dispatchEvent(new Event('statechange')); };
  w.finishInstall = () => move(final);
  return w;
}

/** A browser whose caches hold `versions` and whose server may have a newer one (adds a cache when the update starts). */
function browser({ versions = ['fitquest-v21'], newer = null, online = true, fail = false, workerEnd = 'installed' } = {}) {
  const keys = [...versions];
  const reg = new EventTarget();
  reg.installing = null; reg.waiting = null;
  reg.update = async () => {
    if (fail) throw new TypeError('network');
    if (newer) {
      keys.push(newer);
      reg.installing = worker(workerEnd);
      setTimeout(() => reg.installing.finishInstall(), 0);
    }
  };
  const container = { getRegistration: async () => reg };
  const cachesApi = { keys: async () => [...keys] };
  const check = createUpdateCheck({ container, cachesApi, online: () => online, timeoutMs: 200 });
  return { check, reg, keys };
}

test('same version on the server: "current" with the running version number', async () => {
  const { check } = browser();
  assert.deepEqual(await check.run(), { state: 'current', running: 21, newest: 21 });
});

test('a new version on the server is fetched, activated and reported as ready', async () => {
  const { check, reg } = browser({ newer: 'fitquest-v22' });
  const result = await check.run();
  assert.deepEqual(result, { state: 'ready', running: 21, newest: 22 });
  assert.deepEqual(reg.installing.messages, ['activate']);
});

test('a version that was fetched earlier but not yet used is "ready" too', async () => {
  const { check, keys } = browser(); // page started on v21 ...
  await check.running; // (captured at start)
  keys.splice(0, keys.length, 'fitquest-v22'); // ... the worker later took over and dropped v21
  assert.deepEqual(await check.run(), { state: 'ready', running: 21, newest: 22 });
});

test('offline, failed download, broken install and missing support are told apart', async () => {
  assert.equal((await browser({ online: false }).check.run()).state, 'offline');
  assert.equal((await browser({ fail: true }).check.run()).state, 'failed');
  assert.equal((await browser({ newer: 'fitquest-v22', workerEnd: 'redundant' }).check.run()).state, 'failed');
  const none = createUpdateCheck({ container: undefined, cachesApi: { keys: async () => [] }, online: () => true });
  assert.equal((await none.run()).state, 'unsupported');
  const unregistered = createUpdateCheck({ container: { getRegistration: async () => undefined }, cachesApi: { keys: async () => [] }, online: () => true });
  assert.equal((await unregistered.run()).state, 'unsupported');
});

test('foreign caches are ignored and an unknown version is 0', async () => {
  const { check } = browser({ versions: ['other-v99', 'fitquest-v7'] });
  assert.equal((await check.run()).running, 7);
  const empty = createUpdateCheck({ container: undefined, cachesApi: { keys: async () => ['x'] }, online: () => true });
  assert.equal(await empty.running, 0);
});

// ---------- card ----------
function view(result) {
  let reloaded = 0;
  const check = { running: Promise.resolve(21), run: async () => result };
  const card = createUpdateView({ check, reload: () => { reloaded += 1; } }).settings();
  return { card, reloads: () => reloaded };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('card shows the version and, after a check, the result', async () => {
  const { card } = view({ state: 'current', running: 21, newest: 21 });
  await tick();
  assert.match(card.textContent, /v21/);
  assert.doesNotMatch(card.textContent, /null|undefined/);
  byText(card, 'button', 'Check for updates').click();
  await tick();
  assert.match(card.textContent, /latest version/i);
  assert.equal(byText(card, 'button', 'Reload now'), undefined);
});

test('a ready update offers "Reload now", which reloads only when tapped', async () => {
  const { card, reloads } = view({ state: 'ready', running: 21, newest: 22 });
  byText(card, 'button', 'Check for updates').click();
  await tick();
  assert.match(card.textContent, /v22/);
  assert.equal(reloads(), 0);
  byText(card, 'button', 'Reload now').click();
  assert.equal(reloads(), 1);
});

test('offline and failed checks give a calm message and can be repeated', async () => {
  for (const [state, text] of [['offline', /connection/i], ['failed', /could not/i], ['unsupported', /not available/i]]) {
    const { card } = view({ state, running: 21, newest: 21 });
    byText(card, 'button', 'Check for updates').click();
    await tick();
    assert.match(card.textContent, text, state);
    assert.ok(byText(card, 'button', 'Check for updates'), state);
  }
});

test('first visit: nothing cached at page start, the version that installs meanwhile is the running one', async () => {
  const keys = [];
  const check = createUpdateCheck({ container: { getRegistration: async () => ({ update: async () => {} }) }, cachesApi: { keys: async () => [...keys] }, online: () => true });
  assert.equal(await check.running, 0);
  keys.push('fitquest-v22'); // the worker finished installing the very version this page came from
  assert.equal(await check.current(), 22);
  assert.deepEqual(await check.run(), { state: 'current', running: 22, newest: 22 });
});
