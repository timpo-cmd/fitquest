// Photo logging: client, compression, tracker and the UI flow with a mocked /api/analyze. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend, LOCAL_KEYS } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import * as ui from '../js/core/ui.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';
import { createViews } from '../js/modules/nutrition/views.js';
import { createAnalyzer, compressImage, rescale, signInNeeded, MAX_BYTES } from '../js/modules/nutrition/photo.js';

const ITEMS = [
  { name: 'Rice', grams: 200, kcal: 260, protein: 5, carbs: 56, fat: 0.6, confidence: 0.9 },
  { name: 'Chicken', grams: 150, kcal: 248, protein: 46, carbs: 0, fat: 5.4, confidence: 0.4 },
];
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i += 1) await tick(); };
const response = (status, body) => ({ ok: status < 300, status, json: async () => body });

// ---------- client ----------
test('the analyzer POSTs the contract body and returns the items', async () => {
  const calls = [];
  const analyze = createAnalyzer({ fetch: async (url, init) => { calls.push([url, init]); return response(200, { items: ITEMS, source: 'x' }); } });
  assert.deepEqual(await analyze('QUJD'), ITEMS);
  const [url, init] = calls[0];
  assert.equal(url, '/api/analyze');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(init.body), { image: 'QUJD', mimeType: 'image/jpeg' });
});

test('the analyzer turns every failure into a readable error', async () => {
  const run = (fetch) => createAnalyzer({ fetch })('QUJD');
  await assert.rejects(run(async () => response(500, { error: { code: 'x', message: 'Claude is not logged in.' } })), /Claude is not logged in/);
  await assert.rejects(run(async () => { throw new TypeError('down'); }), /could not be reached/i);
  await assert.rejects(run(async () => ({ ok: false, status: 404, json: async () => { throw new SyntaxError(); } })), /failed \(404\)/);
  await assert.rejects(run(async () => response(200, { nope: true })), /unexpected answer/i);
  await assert.rejects(run(async () => response(200, { items: [] })), /no food/i);
  await assert.rejects(run(async () => response(200, { items: [{ name: 'x', grams: 0 }] })), /unexpected answer/i);
});

test('the analyzer cleans up odd values', async () => {
  const items = [{ name: '  ', grams: 100, kcal: -5, protein: 'a', carbs: 1, fat: 2, confidence: 7 }];
  const [item] = await createAnalyzer({ fetch: async () => response(200, { items }) })('QUJD');
  assert.deepEqual(item, { name: 'Unknown food', grams: 100, kcal: 0, protein: 0, carbs: 1, fat: 2, confidence: 1 });
});

test('rescale changes the nutrients with the portion', () => {
  assert.deepEqual(rescale(ITEMS[0], 100), { calories: 130, protein: 2.5, carbs: 28, fat: 0.3 });
});

// ---------- compression ----------
/** Canvas stand-in whose JPEG size grows with area and quality. */
function fakeCanvas(log, bytesPerPixel) {
  return () => ({
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL(mime, quality) {
      const bytes = Math.ceil(this.width * this.height * bytesPerPixel * quality);
      log.push({ mime, width: this.width, height: this.height, bytes });
      return `data:${mime};base64,${'A'.repeat(Math.ceil(bytes / 3) * 4)}`;
    },
  });
}

test('compressImage resizes to at most 1600 px and returns bare base64 JPEG', async () => {
  const log = [];
  let closed = false;
  const out = await compressImage({}, {
    createImageBitmap: async () => ({ width: 4000, height: 3000, close() { closed = true; } }),
    createCanvas: fakeCanvas(log, 0.1),
  });
  assert.doesNotMatch(out, /^data:/);
  assert.equal(log.at(-1).mime, 'image/jpeg');
  assert.deepEqual([log.at(-1).width, log.at(-1).height], [1600, 1200]);
  assert.ok(closed, 'the decoded image is released');
});

test('compressImage keeps shrinking until the JPEG is under 1.5 MB', async () => {
  assert.equal(MAX_BYTES, 1_500_000);
  const log = [];
  const out = await compressImage({}, {
    createImageBitmap: async () => ({ width: 4000, height: 3000 }),
    createCanvas: fakeCanvas(log, 3),
  });
  assert.ok(log.length > 1);
  assert.ok((out.length / 4) * 3 < MAX_BYTES);
});

test('compressImage rejects a file that is not an image', async () => {
  await assert.rejects(compressImage({}, {
    createImageBitmap: async () => { throw new Error('decode'); },
    createCanvas: fakeCanvas([], 1),
  }), /could not be read/i);
});

// ---------- tracker ----------
function setup() {
  const backend = memoryBackend();
  const store = createStore({ backend });
  const bus = createBus({ store });
  const events = [];
  bus.on('*', (e) => events.push(e));
  const scoped = (module) => ({ doc: (n, o) => store.doc(module, n, o), transaction: (fn) => store.transaction(fn), collection: (n, o) => store.collection(module, n, o) });
  const tracker = createTracker({ db: scoped('nutrition'), bus });
  const logged = () => events.filter((e) => e.type === 'nutrition.meal.logged').map((e) => e.payload);
  return { backend, store, bus, events, tracker, db: scoped('nutrition'), logged };
}
const entry = (name, calories = 100) => ({ name, calories, protein: 1, carbs: 1, fat: 1 });

test('logPhoto emits meal.logged per item with viaPhoto, and writes nothing if one item is invalid', () => {
  const { tracker, logged } = setup();
  assert.throws(() => tracker.logPhoto([entry('ok'), entry('bad', NaN)], { mealGroup: 'lunch' }));
  assert.throws(() => tracker.logPhoto([entry('ok')], { mealGroup: 'brunch' }), /meal/i);
  assert.throws(() => tracker.logPhoto([], { mealGroup: 'lunch' }));
  assert.equal(tracker.entries().length, 0);
  tracker.logPhoto([entry('Rice'), entry('Water', 0)], { mealGroup: 'lunch' });
  assert.deepEqual(logged().map((p) => [p.name, p.viaPhoto, p.mealGroup]), [['Rice', true, 'lunch'], ['Water', true, 'lunch']]);
});

test('photo entries count in the day totals and deleting one emits meal.removed', () => {
  const { tracker, events } = setup();
  tracker.quickAdd({ mealGroup: 'lunch', calories: 100 });
  const [rice] = tracker.logPhoto([entry('Rice')], { mealGroup: 'lunch' });
  assert.equal(tracker.totals().calories, 200);
  tracker.removeEntry(rice.id);
  assert.equal(tracker.totals().calories, 100);
  assert.deepEqual(events.filter((e) => e.type === 'nutrition.meal.removed').map((e) => e.payload.entryId), [rice.id]);
});

// ---------- UI flow ----------
const JPEG = 'SkZJRi1QSE9UTy1NQVJLRVI=';

/** The shell's ctx.account as a stand-in. */
function fakeAccount({ signedIn = true, sync = async () => 'saved' } = {}) {
  const account = { in: signedIn, opened: 0, syncs: 0 };
  account.signedIn = () => account.in;
  account.token = () => (account.in ? 'tok-1' : null);
  account.openSignIn = () => { account.opened += 1; };
  account.sync = async () => { account.syncs += 1; return sync(); };
  return account;
}

function screen({ analyze, compress, getUserMedia, needsSignIn = false, account = fakeAccount() } = {}) {
  installDom();
  const env = setup();
  const calls = [];
  const compressed = { count: 0 };
  const photo = {
    analyze: async (image, opts) => { calls.push({ image, ...opts }); return (analyze ?? (async () => structuredClone(ITEMS)))(image, opts, calls.length); },
    compress: async (source) => { compressed.count += 1; return (compress ?? (async () => JPEG))(source); },
    getUserMedia,
    needsSignIn,
  };
  const views = createViews({ tracker: env.tracker, off: {}, db: env.db, photo });
  const root = document.createElement('section');
  views.mount(root, { ui, bus: env.bus, account, settings: { get: () => ({ units: 'kg' }) } });
  const sheets = document.getElementById('sheets');
  const click = async (label, from = sheets) => {
    const b = byText(from, 'button', label);
    assert.ok(b, `button "${label}" in: ${from.textContent}`);
    await b.click();
    await settle();
  };
  const openPhoto = () => click('📷 Photo', root);
  const pick = async () => {
    const input = sheets.querySelector('.nutrition-file');
    input.files = [{ type: 'image/jpeg' }];
    input.fire('change');
    await settle();
  };
  /** Consent, pick a picture, wait for the result. */
  const toResult = async () => { await openPhoto(); await click('I understand, continue'); await pick(); };
  return { ...env, views, root, sheets, calls, compressed, account, click, openPhoto, pick, toResult };
}
const rows = (s) => s.sheets.querySelectorAll('.nutrition-item');

test('first use shows the privacy note; Cancel sends nothing and asks again next time', async () => {
  const s = screen();
  await s.openPhoto();
  assert.match(s.sheets.textContent, /Anthropic/);
  assert.equal(s.sheets.querySelector('.nutrition-file'), null, 'no picker before consent');
  await s.click('Cancel');
  assert.equal(s.sheets.textContent, '');
  await s.openPhoto();
  await s.click('I understand, continue');
  assert.ok(s.sheets.querySelector('.nutrition-file'));
  assert.equal(s.calls.length, 0);
  await s.click('Cancel');
  await s.openPhoto();
  assert.ok(s.sheets.querySelector('.nutrition-file'), 'consent is remembered');
  assert.ok(LOCAL_KEYS.includes('fq:d:nutrition:photoConsent'), 'consent stays on this device');
  s.views.unmount();
});

test('the result is logged by itself, shown with confidence, and saved to the account', async () => {
  const s = screen();
  await s.toResult();
  assert.equal(s.calls[0].image, JPEG);
  assert.equal(s.calls[0].token, 'tok-1');
  assert.equal(s.logged().length, 2, 'logged without a confirm step');
  assert.ok(s.logged().every((p) => p.viaPhoto));
  assert.equal(s.tracker.totals().calories, 508);
  assert.match(s.root.textContent, /Chicken/, 'the log behind the sheet is up to date');
  assert.match(s.sheets.textContent, /Added to (Breakfast|Lunch|Dinner|Snacks)/);
  assert.match(s.sheets.textContent, /90% sure/);
  assert.match(s.sheets.textContent, /40% sure.*check/i);
  assert.equal(s.account.syncs, 1);
  assert.match(s.sheets.textContent, /Saved to your account/);
  await s.click('Done');
  assert.equal(s.sheets.textContent, '');
  assert.equal(s.logged().length, 2);
  s.views.unmount();
});

test('the result says when the account copy has to wait, and nothing about an account when signed out', async () => {
  const waiting = screen({ account: fakeAccount({ sync: async () => 'waiting' }) });
  await waiting.toResult();
  assert.match(waiting.sheets.textContent, /Saved on this device\. It reaches your account later/);
  waiting.views.unmount();

  const out = screen({ account: fakeAccount({ signedIn: false }) });
  await out.toResult();
  assert.equal(out.account.syncs, 0);
  assert.doesNotMatch(out.sheets.textContent, /account/i);
  out.views.unmount();
});

test('Undo removes exactly what the photo added', async () => {
  const s = screen();
  s.tracker.quickAdd({ mealGroup: 'lunch', calories: 100 });
  await s.toResult();
  await s.click('Undo');
  assert.equal(s.tracker.totals().calories, 100);
  assert.equal(s.sheets.textContent, '');
  assert.equal(s.account.syncs, 2, 'the removal is synced too');
  s.views.unmount();
});

test('the photo is never stored', async () => {
  const s = screen();
  await s.toResult();
  const stored = s.backend.keys().map((k) => s.backend.get(k)).join('');
  assert.ok(stored.length > 0);
  assert.ok(!stored.includes(JPEG));
  s.views.unmount();
});

test('Change rescales portions and deletes items; saving replaces the logged entries', async () => {
  const s = screen();
  await s.toResult();
  await s.click('Change');
  const grams = fieldInput(rows(s)[0], 'Grams');
  await type(grams, '100');
  assert.match(rows(s)[0].textContent, /130 kcal/);
  await type(grams, '');
  await s.click('Save changes');
  assert.equal(s.tracker.totals().calories, 508, 'an empty portion changes nothing');
  assert.match(document.getElementById('toasts').textContent, /grams/i);
  await type(grams, '400');
  await rows(s)[1].querySelector('.icon-btn').click();
  assert.equal(rows(s).length, 1);
  await s.click('Save changes');
  assert.deepEqual(s.tracker.entries().map((e) => [e.name, e.calories, e.protein]), [['Rice', 520, 10]]);
  assert.match(s.sheets.textContent, /Added to .*Rice/s);
  s.views.unmount();
});

test('deleting every item in Change leaves only Undo', async () => {
  const s = screen();
  await s.toResult();
  await s.click('Change');
  await rows(s)[0].querySelector('.icon-btn').click();
  await rows(s)[0].querySelector('.icon-btn').click();
  assert.equal(byText(s.sheets, 'button', 'Save changes').disabled, true);
  await s.click('Back');
  await s.click('Undo');
  assert.equal(s.tracker.entries().length, 0);
  s.views.unmount();
});

test('Cancel while analyzing aborts the request and ignores a late answer', async () => {
  let answer;
  const s = screen({ analyze: () => new Promise((r) => { answer = r; }) });
  await s.toResult();
  assert.match(s.sheets.textContent, /Analyzing/);
  await s.click('Cancel');
  assert.equal(s.calls[0].signal.aborted, true);
  answer(structuredClone(ITEMS));
  await settle();
  assert.equal(s.sheets.textContent, '');
  assert.equal(s.logged().length, 0);
  s.views.unmount();
});

test('an error offers retry, and quick add still logs without the photo flag', async () => {
  const s = screen({ analyze: async (_, __, n) => { if (n === 1) throw new Error('The analysis server could not be reached.'); return structuredClone(ITEMS); } });
  await s.toResult();
  assert.match(s.sheets.textContent, /could not be reached/);
  assert.ok(byText(s.sheets, 'button', 'Search food'), 'Open Food Facts stays one tap away');
  await s.click('Try again');
  assert.equal(s.logged().length, 2);
  await s.click('Done');

  const failing = screen({ analyze: async () => { throw new Error('boom'); } });
  await failing.toResult();
  await failing.click('Quick add');
  await type(fieldInput(failing.sheets, 'Calories (kcal)'), '300');
  await failing.click('Add');
  assert.equal(failing.tracker.totals().calories, 300);
  assert.equal(failing.logged()[0].viaPhoto, undefined);
  failing.views.unmount();
});

test('an unreadable picture shows an error and sends nothing', async () => {
  const s = screen({ compress: async () => { throw new Error('This picture could not be read.'); } });
  await s.toResult();
  assert.match(s.sheets.textContent, /could not be read/);
  assert.equal(s.calls.length, 0);
  assert.ok(byText(s.sheets, 'button', 'Choose another photo'));
  s.views.unmount();
});

// ---------- camera ----------
function fakeMedia() {
  const track = { stopped: false, stop() { this.stopped = true; } };
  return { track, stream: { getTracks: () => [track] } };
}

test('the camera takes a photo, then stops', async () => {
  const media = fakeMedia();
  const s = screen({ getUserMedia: async () => media.stream });
  await s.openPhoto();
  await s.click('I understand, continue');
  await s.click('Open camera');
  const video = s.sheets.querySelector('video');
  assert.equal(video.hidden, false);
  await s.click('Take photo');
  assert.equal(media.track.stopped, true);
  assert.equal(s.logged().length, 2);
  s.views.unmount();
});

test('closing the sheet stops the camera; a refused camera keeps the file picker', async () => {
  const media = fakeMedia();
  const s = screen({ getUserMedia: async () => media.stream });
  await s.openPhoto();
  await s.click('I understand, continue');
  await s.click('Open camera');
  await s.click('Cancel');
  assert.equal(media.track.stopped, true);
  s.views.unmount();

  const refused = screen({ getUserMedia: async () => { throw new Error('NotAllowedError'); } });
  await refused.openPhoto();
  await refused.click('I understand, continue');
  await refused.click('Open camera');
  assert.match(refused.sheets.textContent, /Camera not available/);
  assert.ok(refused.sheets.querySelector('.nutrition-file'));
  refused.views.unmount();
});

// ---------- sign-in (online address) ----------
const failure = (message, code) => Object.assign(new Error(message), { code });

test('sign-in is needed on the public HTTPS address, not on the plain http server of the PC', () => {
  assert.equal(signInNeeded('https:'), true);
  assert.equal(signInNeeded('http:'), false);
});

test('the analyzer sends the sign-in token, uses the configured address and keeps the error code', async () => {
  const calls = [];
  const analyze = createAnalyzer({ url: 'https://api.example/api/analyze', fetch: async (url, init) => { calls.push([url, init]); return response(429, { error: { code: 'limit_reached', message: 'Daily limit.' } }); } });
  await assert.rejects(analyze('QUJD', { token: 'tok-1' }), (e) => e.code === 'limit_reached' && /Daily limit/.test(e.message));
  assert.equal(calls[0][0], 'https://api.example/api/analyze');
  assert.equal(calls[0][1].headers.Authorization, 'Bearer tok-1');
});

test('signed out online: asks to sign in, sends nothing, keeps search and barcode', async () => {
  const s = screen({ needsSignIn: true, account: fakeAccount({ signedIn: false }) });
  await s.openPhoto();
  assert.match(s.sheets.textContent, /Sign in/);
  assert.equal(s.sheets.querySelector('.nutrition-file'), null);
  assert.ok(byText(s.sheets, 'button', 'Search food'));
  assert.ok(byText(s.sheets, 'button', 'Barcode'));
  await s.click('Sign in');
  assert.equal(s.account.opened, 1);
  assert.equal(s.calls.length + s.compressed.count, 0);
  s.views.unmount();
});

test('signed in online: the privacy note names the Netlify site and Anthropic', async () => {
  const s = screen({ needsSignIn: true });
  await s.openPhoto();
  assert.match(s.sheets.textContent, /through your Netlify site to Anthropic/);
  assert.doesNotMatch(s.sheets.textContent, /local/i);
  s.views.unmount();
});

test('a refused code offers sign-in; a used-up limit offers no retry; nothing is logged', async () => {
  const refused = screen({ needsSignIn: true, analyze: async () => { throw failure('Your sync code is not valid.', 'unauthorized'); } });
  await refused.toResult();
  assert.ok(!byText(refused.sheets, 'button', 'Try again'));
  await refused.click('Sign in');
  assert.equal(refused.account.opened, 1);
  assert.equal(refused.logged().length, 0);

  const limit = screen({ analyze: async () => { throw failure('Daily limit reached.', 'limit_reached'); } });
  await limit.toResult();
  assert.match(limit.sheets.textContent, /Daily limit reached/);
  assert.ok(!byText(limit.sheets, 'button', 'Try again'));
  assert.ok(byText(limit.sheets, 'button', 'Quick add'));
  assert.equal(limit.logged().length, 0);
  limit.views.unmount();
});
