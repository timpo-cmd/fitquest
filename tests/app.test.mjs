// Boots the real app (js/app.js) on the fake DOM, starting on a malformed URL. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText } from './fake-dom.mjs';

const document = installDom({ hash: '#/training/%' });
const screen = () => document.getElementById('screen');
const sheets = () => document.getElementById('sheets');
// a finished profile, so the first-start setup does not take over
for (const [key, value] of [
  ['fq:d:profile:profile', { value: { sex: 'male', age: 30, heightCm: 180, activity: 'light', goal: 'maintain', weeklyPaceKg: 0, completedAt: 1 } }],
  ['fq:c:profile:bodyweight', { 'bw-2026-12-01': { id: 'bw-2026-12-01', date: '2026-12-01', weightKg: 80 } }],
]) globalThis.localStorage.setItem(key, JSON.stringify(value));
let bootError = null;
try { await import('../js/app.js'); } catch (e) { bootError = e; }
const { store } = globalThis.window.__fitquest ?? {};
const tick = () => new Promise((r) => setImmediate(r));

test('a malformed hash (#/training/%) does not stop the app booting', () => {
  assert.equal(bootError, null);
  assert.ok(screen().querySelector('.screen--training'), 'a screen is mounted');
  assert.ok(byText(screen(), 'h1', 'Training'));
  assert.ok(store, 'the boot code ran to the end');
});

/** Settings -> Import backup -> pick a file. Returns once the app reacted to the file. */
async function pickBackup(dump) {
  await document.getElementById('settings-btn').click();
  let picker = null;
  const create = document.createElement;
  document.createElement = (tag) => {
    const el = create(tag);
    if (tag === 'input') { picker = el; el.click = () => {}; }
    return el;
  };
  try { await byText(sheets(), 'button', 'Import backup').click(); }
  finally { document.createElement = create; }
  picker.files = [{ text: async () => JSON.stringify(dump) }];
  picker.fire('change');
  await tick();
}

test('import asks first: cancel keeps the data, Import overwrites it', async () => {
  const goals = store.doc('nutrition', 'goals');
  goals.set({ calories: 1111 });
  const dump = store.exportAll();
  goals.set({ calories: 2222 });

  await pickBackup(dump);
  assert.ok(byText(sheets(), 'h2', 'Import backup?'), 'a confirmation is shown');
  assert.equal(goals.get().calories, 2222, 'nothing is written before the answer');
  await byText(sheets(), 'button', 'Cancel').click();
  await tick();
  assert.equal(goals.get().calories, 2222);

  sheets().replaceChildren();
  await pickBackup(dump);
  await byText(sheets(), 'button', 'Import').click();
  await tick();
  assert.equal(goals.get().calories, 1111);
});

test('"Delete everything": sync off leaves nothing a later sync could send; sync on sends the deletion', async () => {
  const goals = store.doc('nutrition', 'goals');
  const reset = async () => {
    sheets().replaceChildren();
    await document.getElementById('settings-btn').click();
    byText(sheets(), 'button', 'Reset all data').click();
    await byText(sheets(), 'button', 'Delete everything').click();
    await tick();
  };
  goals.set({ calories: 1111 });
  await reset();
  assert.equal(goals.get(null), null);
  assert.deepEqual(store.outbox(), []);
  assert.equal(store.doc('nutrition', 'goals').meta(), null, 'no tombstone');

  const syncDoc = store.doc('core', 'sync', { local: true });
  syncDoc.set({ on: true, keyRaw: 'k', token: 't', hash: 'h', status: 'locked' }); // on, but refused: nothing is sent here
  goals.set({ calories: 2222 });
  await reset();
  assert.equal(goals.get(null), null);
  assert.ok(store.outbox().some((c) => c.name === 'goals' && c.op === 'delete'));
  assert.equal(syncDoc.get().on, true, 'sync stays on, so the deletion reaches the other devices');
  syncDoc.set({ on: false });
});
