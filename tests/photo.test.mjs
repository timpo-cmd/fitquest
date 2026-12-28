// Photo logging: client, compression, tracker and the UI flow with a mocked /api/analyze. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, byText, fieldInput, type } from './fake-dom.mjs';
import { createStore, memoryBackend, LOCAL_KEYS } from '../js/core/storage.js';
import { createBus } from '../js/core/events.js';
import * as ui from '../js/core/ui.js';
import { createTracker } from '../js/modules/nutrition/tracker.js';
import { createViews } from '../js/modules/nutrition/views.js';
import { createAnalyzer, compressImage, rescale, analysisAvailable, MAX_BYTES } from '../js/modules/nutrition/photo.js';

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

function screen({ analyze, compress, getUserMedia, available } = {}) {
  installDom();
  const env = setup();
  const calls = [];
  const compressed = { count: 0 };
  const photo = {
    analyze: async (image, opts) => { calls.push({ image, ...opts }); return (analyze ?? (async () => structuredClone(ITEMS)))(image, opts, calls.length); },
    compress: async (source) => { compressed.count += 1; return (compress ?? (async () => JPEG))(source); },
    getUserMedia,
    ...(available === undefined ? {} : { available }),
  };
  const views = createViews({ tracker: env.tracker, off: {}, db: env.db, photo });
  const root = document.createElement('section');
  views.mount(root, { ui, bus: env.bus, settings: { get: () => ({ units: 'kg' }) } });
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
  const toReview = async () => { await openPhoto(); await click('I understand, continue'); await pick(); };
  return { ...env, views, root, sheets, calls, compressed, click, openPhoto, pick, toReview };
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

test('review shows confidence and logs only after confirmation', async () => {
  const s = screen();
  await s.toReview();
  assert.equal(s.calls[0].image, JPEG);
  assert.equal(rows(s).length, 2);
  assert.match(rows(s)[0].textContent, /90% sure/);
  assert.match(rows(s)[1].textContent, /40% sure.*check/i);
  assert.equal(s.logged().length, 0, 'nothing before confirmation');

  const confirm = byText(s.sheets, 'button', 'Log 2 items');
  await confirm.click();
  await confirm.click(); // a double tap must not log twice
  assert.equal(s.logged().length, 2);
  assert.ok(s.logged().every((p) => p.viaPhoto));
  assert.equal(s.tracker.totals().calories, 508);
  assert.equal(s.sheets.textContent, '');
  assert.match(s.root.textContent, /Chicken/);
  s.views.unmount();
});

test('the photo is never stored', async () => {
  const s = screen();
  await s.toReview();
  await s.click('Log 2 items');
  const stored = s.backend.keys().map((k) => s.backend.get(k)).join('');
  assert.ok(stored.length > 0);
  assert.ok(!stored.includes(JPEG));
  s.views.unmount();
});

test('portions rescale the nutrients and items can be deleted', async () => {
  const s = screen();
  await s.toReview();
  const grams = fieldInput(rows(s)[0], 'Grams');
  await type(grams, '100');
  assert.match(rows(s)[0].textContent, /130 kcal/);
  await type(grams, '');
  await s.click('Log 2 items');
  assert.equal(s.logged().length, 0, 'an empty portion is refused');
  assert.match(document.getElementById('toasts').textContent, /grams/i);
  await type(grams, '400');
  await rows(s)[1].querySelector('.icon-btn').click();
  assert.equal(rows(s).length, 1);
  await s.click('Log 1 item');
  assert.deepEqual(s.logged().map((p) => [p.name, p.calories, p.protein]), [['Rice', 520, 10]]);
  s.views.unmount();
});

test('deleting every item leaves nothing to log', async () => {
  const s = screen();
  await s.toReview();
  await rows(s)[0].querySelector('.icon-btn').click();
  await rows(s)[0].querySelector('.icon-btn').click();
  assert.equal(byText(s.sheets, 'button', 'Log 0 items').disabled, true);
  s.views.unmount();
});

test('Cancel on the review logs nothing', async () => {
  const s = screen();
  await s.toReview();
  await s.click('Cancel');
  assert.equal(s.sheets.textContent, '');
  assert.equal(s.logged().length, 0);
  s.views.unmount();
});

test('Cancel while analyzing aborts the request and ignores a late answer', async () => {
  let answer;
  const s = screen({ analyze: () => new Promise((r) => { answer = r; }) });
  await s.toReview();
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
  await s.toReview();
  assert.match(s.sheets.textContent, /could not be reached/);
  assert.ok(byText(s.sheets, 'button', 'Search food'), 'Open Food Facts stays one tap away');
  await s.click('Try again');
  assert.equal(rows(s).length, 2);
  await s.click('Cancel');

  const failing = screen({ analyze: async () => { throw new Error('boom'); } });
  await failing.toReview();
  await failing.click('Quick add');
  await type(fieldInput(failing.sheets, 'Calories (kcal)'), '300');
  await failing.click('Add');
  assert.equal(failing.tracker.totals().calories, 300);
  assert.equal(failing.logged()[0].viaPhoto, undefined);
  failing.views.unmount();
});

test('an unreadable picture shows an error and sends nothing', async () => {
  const s = screen({ compress: async () => { throw new Error('This picture could not be read.'); } });
  await s.toReview();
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
  assert.equal(rows(s).length, 2);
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

// ---------- away from the PC (Netlify copy, phone) ----------
test('the analysis exists only on this PC (localhost)', () => {
  for (const host of ['localhost', '127.0.0.1', '[::1]', 'LOCALHOST']) assert.equal(analysisAvailable(host), true, host);
  for (const host of ['fitquest-timo7.netlify.app', '192.168.1.20', '', undefined, null]) assert.equal(analysisAvailable(host), false, String(host));
});

test('away from the PC, Photo says so calmly, sends nothing and offers search and barcode', async () => {
  const s = screen({ available: false });
  await s.openPhoto();
  assert.match(s.sheets.textContent, /Photo analysis works only on your PC at home\./);
  assert.match(s.sheets.textContent, /Use search, barcode or a saved meal\./);
  assert.doesNotMatch(s.sheets.textContent, /Anthropic|failed|error/i, 'no privacy question and no error');
  assert.equal(s.sheets.querySelector('.nutrition-file'), null, 'no camera or file picker');
  assert.ok(!byText(s.sheets, 'button', 'Saved meals'), 'no saved meals yet');
  assert.equal(s.db.doc('photoConsent', { local: true }).get(false), false, 'consent is not touched');
  await s.click('Barcode');
  assert.ok(fieldInput(s.sheets, 'Barcode'), 'the barcode sheet opens');
  await s.click('✕');
  await s.openPhoto();
  await s.click('Search food');
  assert.match(s.sheets.textContent, /Search food/);
  assert.equal(s.calls.length + s.compressed.count, 0, 'nothing compressed or sent');
  s.views.unmount();
});

test('away from the PC, a saved meal is one tap away', async () => {
  const s = screen({ available: false });
  s.tracker.logPhoto([entry('Oats', 350)], { mealGroup: 'breakfast' });
  s.tracker.meals.create({ name: 'My breakfast', mealGroup: 'breakfast', entries: s.tracker.entries() });
  await s.openPhoto();
  await s.click('Saved meals');
  assert.match(s.sheets.textContent, /Saved meals.*My breakfast/s);
  assert.equal(s.calls.length + s.compressed.count, 0);
  s.views.unmount();
});
