// Backup reminder, export (share menu / download), "Is the file saved?", device-only time stamp. Owner: Architect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText } from './fake-dom.mjs';
import { createStore, memoryBackend } from '../js/core/storage.js';
import { createBackup, daysAgo, keepData } from '../js/core/backup.js';

const document = installDom();
const { createBackupView } = await import('../js/core/backup-view.js');
const files = await import('../js/core/files.js');

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 1, 12).getTime();
const KEY = 'fq:d:core:backup';

function setup() {
  let t = T0;
  const clock = { now: () => t, to(days) { t = T0 + days * DAY; } };
  const backend = memoryBackend();
  const store = createStore({ backend, now: clock.now });
  return { clock, backend, store, backup: createBackup({ store, now: clock.now }), log: (name = 'Oats') => store.collection('nutrition', 'entries').put({ name }) };
}

test('no reminder in a new or empty app, nor from settings or device-only data', () => {
  const { clock, store, backup, log } = setup();
  store.doc('core', 'settings').set({ units: 'lb' });
  store.doc('training', 'activeWorkout', { local: true }).set({ id: 'w' });
  clock.to(100);
  assert.equal(backup.notice(), null);
  assert.equal(backup.label(), 'No backup yet');
  const entry = log();
  store.collection('nutrition', 'entries').remove(entry.id);
  clock.to(200);
  assert.equal(backup.notice(), null, 'only deleted entries are left');
});

test('without a backup the 14 days start with the first own data', () => {
  const { clock, backup, log } = setup();
  log();
  clock.to(13); log();
  clock.to(14); assert.equal(backup.notice(), null, 'exactly 14 days are not more than 14');
  clock.to(14.1); assert.equal(backup.notice(), 'reminder');
});

test('after a backup: only when it is older than 14 days AND there is newer data', () => {
  const { clock, backup, log } = setup();
  log();
  backup.handedOver(clock.now(), 'download'); backup.confirm();
  clock.to(40); assert.equal(backup.notice(), null, 'nothing new since');
  assert.equal(backup.label(), 'Last backup: 40 days ago');
  log(); assert.equal(backup.notice(), 'reminder');
});

test('"Later" is quiet for 3 days; a clock that was set back does not silence it for longer', () => {
  const { clock, backup, log } = setup();
  log(); clock.to(20); backup.later();
  assert.equal(backup.notice(), null);
  clock.to(22.9); assert.equal(backup.notice(), null);
  clock.to(23); assert.equal(backup.notice(), 'reminder');
  backup.later(); clock.to(19); assert.equal(backup.notice(), 'reminder');
});

test('an export counts only when confirmed, and from the moment of the export', () => {
  const { clock, store, backup, log } = setup();
  log(); clock.to(20);
  const { at, text } = backup.create();
  backup.handedOver(at, 'share');
  clock.to(21); log();
  assert.equal(createBackup({ store, now: clock.now }).notice(), 'question', 'survives a reload');
  assert.equal(backup.label(), 'No backup yet');
  assert.equal(JSON.parse(text).app, 'fitquest');
  clock.to(60); assert.equal(backup.label(), 'No backup yet', 'never answered: does not count');
  assert.equal(backup.notice(), 'question', 'and the card stays');
  backup.confirm();
  assert.equal(backup.state().last, T0 + 20 * DAY);
  assert.equal(backup.notice(), 'reminder', 'the entry of day 21 is not in that file');
});

test('"Not yet" does not count and offers the export again until "Later"', () => {
  const { clock, backup, log } = setup();
  log(); backup.handedOver(clock.now(), 'download'); backup.notYet();
  assert.equal(backup.notice(), 'retry');
  assert.equal(backup.label(), 'No backup yet');
  backup.later(); assert.equal(backup.notice(), null);
  clock.to(5); assert.equal(backup.notice(), null, 'the data is only 5 days old');
});

test('the time stamp belongs to the device: not synced, not in a backup, not taken from one, gone after a reset', () => {
  const { clock, backend, store, backup, log } = setup();
  log(); backup.handedOver(clock.now(), 'download'); backup.confirm();
  assert.ok(!store.outbox().some((c) => c.module === 'core'));
  const dump = store.exportAll();
  assert.ok(!(KEY in dump.data));

  const other = setup();
  dump.data[KEY] = { value: { last: T0 + 999 } };
  other.store.importAll(dump); other.backup.imported();
  assert.equal(other.backup.state().last, null);
  assert.equal(other.backup.label(), 'No backup yet');
  other.clock.to(14); other.log(); assert.equal(other.backup.notice(), null, 'after an import the 14 days start again');
  other.clock.to(15); assert.equal(other.backup.notice(), 'reminder');
  dump.data[KEY] = 'broken'; other.store.importAll(dump); // even a damaged one is ignored

  store.clearAll();
  assert.equal(backend.get(KEY), null);
  assert.equal(backup.label(), 'No backup yet');
});

test('damaged stored state is treated as "nothing known"', () => {
  for (const value of [null, 5, 'x', [], { last: 'x', pending: { at: null }, snoozedAt: {} }]) {
    const { backend, clock, backup, log } = setup();
    log(); backend.set(KEY, JSON.stringify({ value })); clock.to(20);
    assert.equal(backup.notice(), 'reminder'); assert.equal(backup.label(), 'No backup yet');
  }
});

test('"days ago" counts calendar days', () => {
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(daysAgo(at(21, 0, 5), at(21, 23)), 'today');
  assert.equal(daysAgo(at(20, 23, 59), at(21, 0, 1)), 'yesterday');
  assert.equal(daysAgo(at(9, 8), at(21, 7)), '12 days ago');
  assert.equal(daysAgo(at(22, 8), at(21, 7)), 'today', 'never negative');
  assert.equal(daysAgo(new Date(2026, 9, 24, 12).getTime(), new Date(2026, 9, 26, 12).getTime()), '2 days ago', 'across the change of the clocks');
});

// ---------- on the screen ----------
const PHONES = {
  android: { userAgent: 'Mozilla/5.0 (Linux; Android 16) Chrome/143.0 Mobile Safari/537.36' },
  iphoneApp: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari/604.1', standalone: true },
  pc: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0' },
};
const failWith = (name) => async () => { throw Object.assign(new Error(name), { name }); };

/** Runs fn with a stand-in for this device; collects shared and downloaded files. */
async function onDevice(device, { share, canShare = () => true, download = () => {} }, fn) {
  const before = [globalThis.navigator, document.createElement, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout];
  const seen = { shared: [], downloaded: [], saved: null };
  globalThis.navigator = { ...PHONES[device], canShare, ...(share ? { share: (d) => { seen.shared.push(d); return share(d); } } : {}) };
  URL.createObjectURL = (f) => { seen.saved = f; return 'blob:x'; };
  URL.revokeObjectURL = () => {};
  globalThis.setTimeout = (f, ms) => (ms > 1000 ? 0 : before[4](f, ms));
  document.createElement = (tag) => { const el = before[1](tag); if (tag === 'a') el.click = () => { download(); seen.downloaded.push(el.getAttribute('download')); }; return el; };
  try { await fn(seen); } finally { [globalThis.navigator, document.createElement, URL.createObjectURL, URL.revokeObjectURL, globalThis.setTimeout] = before; }
}
function screen() {
  const s = setup(); s.log(); s.clock.to(20);
  const view = createBackupView({ store: s.store, backup: s.backup, now: s.clock.now });
  const el = view.card();
  return { ...s, view, el, tap: (label) => byText(el, 'button', label).click(), has: (label) => !!byText(el, 'button', label) };
}
const NAME = /^fitquest-backup-\d{4}-\d\d-\d\d\.json$/;

test('PC: downloads, asks, "Yes, saved" removes the card', async () => {
  await onDevice('pc', { share: async () => {} }, async (seen) => {
    const s = screen();
    assert.match(s.el.textContent, /Time for a backup/); assert.match(s.el.textContent, /personal data \(weight, meals, workouts\)/);
    await s.tap('Export backup');
    assert.equal(seen.shared.length, 0); assert.match(seen.downloaded[0], NAME);
    assert.match(s.el.textContent, /Is the backup file saved\?/);
    await s.tap('Yes, saved');
    assert.equal(s.el.textContent, ''); assert.equal(s.backup.label(), 'Last backup: today'); assert.equal(s.view.card(), null);
  });
});

test('phone: share menu with the file only; "Not yet" offers the export again', async () => {
  await onDevice('iphoneApp', { share: async () => {} }, async (seen) => {
    const s = screen();
    await s.tap('Export backup');
    assert.deepEqual(Object.keys(seen.shared[0]), ['files']); assert.match(seen.shared[0].files[0].name, NAME); assert.equal(seen.downloaded.length, 0);
    await s.tap('Not yet');
    assert.match(s.el.textContent, /does not count/); assert.ok(s.has('Export backup') && s.has('Later'));
    await s.tap('Export backup'); assert.equal(seen.shared.length, 2); assert.ok(s.has('Yes, saved'));
  });
});

test('closing the share menu: no question, no download, no backup, no error', async () => {
  await onDevice('android', { share: failWith('AbortError') }, async (seen) => {
    const s = screen();
    await s.tap('Export backup');
    assert.equal(seen.downloaded.length, 0); assert.equal(s.backup.state().pending, null); assert.equal(s.backup.notice(), 'reminder'); assert.ok(!s.has('Yes, saved') && !s.has('Download instead'));
  });
});

test('Chrome on Android says yes to .json and then refuses it: normal download, and the file imports again as it is', async () => {
  for (const reason of ['NotAllowedError', 'TypeError', 'DataError']) {
    await onDevice('android', { share: failWith(reason) }, async (seen) => {
      const s = screen();
      await s.tap('Export backup');
      assert.match(seen.downloaded[0], NAME); assert.ok(s.has('Yes, saved')); assert.equal(s.backup.state().pending.how, 'download');
      const target = setup(); target.store.importAll(JSON.parse(await seen.saved.text()));
      assert.deepEqual(target.store.collection('nutrition', 'entries').all().map((e) => e.name), ['Oats']);
    });
  }
});

test('iPhone app: refused sharing shows "Download instead", because a download needs its own tap there', async () => {
  await onDevice('iphoneApp', { share: failWith('NotAllowedError') }, async (seen) => {
    const s = screen();
    await s.tap('Export backup');
    assert.equal(seen.downloaded.length, 0); assert.equal(s.backup.state().pending, null);
    await s.tap('Download instead');
    assert.equal(seen.downloaded.length, 1); assert.ok(s.has('Yes, saved'));
  });
});

test('a download that cannot start and an export that fails never count', async () => {
  const warn = console.warn; console.warn = () => {};
  try {
    await onDevice('android', { canShare: () => false, download: () => { throw new Error('blocked'); } }, async () => {
      const s = screen(); await s.tap('Export backup');
      assert.equal(s.backup.state().pending, null); assert.ok(s.has('Download instead'));
    });
    await onDevice('pc', {}, async (seen) => {
      const s = screen(); s.store.exportAll = () => { throw new Error('no memory'); };
      await s.tap('Export backup');
      assert.equal(seen.downloaded.length, 0); assert.equal(s.backup.state().pending, null); assert.match(document.getElementById('toasts').textContent, /Export failed/);
    });
  } finally { console.warn = warn; }
});

test('a second tap while the share menu is open does not start a second export', async () => {
  let finish;
  await onDevice('android', { share: () => new Promise((r) => { finish = r; }) }, async (seen) => {
    const s = screen();
    const first = s.tap('Export backup'); await s.tap('Export backup');
    assert.equal(seen.shared.length, 1); assert.equal(seen.downloaded.length, 0);
    finish(); await first; assert.ok(s.has('Yes, saved') && !s.has('Download instead'));
  });
});

test('Settings always show the last backup and the hint, and answer the question too', async () => {
  await onDevice('pc', {}, async () => {
    const s = setup(); const view = createBackupView({ store: s.store, backup: s.backup, now: s.clock.now }); const el = view.settings({ onImport() {} });
    assert.match(el.textContent, /No backup yet/); assert.match(el.textContent, /personal data/);
    await byText(el, 'button', 'Export backup').click(); await byText(el, 'button', 'Yes, saved').click();
    assert.match(el.textContent, /Last backup: today/);
  });
});

test('persistent storage: silent at the start with data, Firefox only once after an export, a refusal changes nothing', async () => {
  const { store, backup, log } = setup();
  const nav = (userAgent, persist) => { const n = { userAgent, asked: 0, storage: { persisted: async () => false, persist: async () => { n.asked += 1; return persist?.() ?? false; } } }; return n; };
  const chrome = nav('Chrome/143'); const firefox = nav('Firefox/146.0'); const broken = nav('Chrome/143', () => { throw new Error('no'); });
  await keepData({ store, backup, nav: chrome }); assert.equal(chrome.asked, 0, 'no data yet');
  log();
  await keepData({ store, backup, nav: chrome }); assert.equal(chrome.asked, 1);
  await keepData({ store, backup, nav: firefox }); assert.equal(firefox.asked, 0);
  for (let i = 0; i < 2; i++) await keepData({ store, backup, userAction: true, nav: firefox });
  assert.equal(firefox.asked, 1);
  await keepData({ store, backup, nav: broken }); await keepData({ store, backup, nav: {} }); await keepData({ store, backup, nav: undefined });
});

test('devices: iPads that say "Mac" count as mobile, a Mac does not', async () => {
  const as = (n, fn) => { const old = globalThis.navigator; globalThis.navigator = n; try { return fn(); } finally { globalThis.navigator = old; } };
  assert.equal(as({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 5 }, files.isMobile), true);
  assert.equal(as({ userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 }, files.isMobile), false);
  assert.equal(as(PHONES.iphoneApp, files.isIosApp), true); assert.equal(as(PHONES.android, files.isIosApp), false);
  assert.equal(as({ share() {}, canShare() { throw new Error('x'); } }, () => files.canShare({})), false);
});
