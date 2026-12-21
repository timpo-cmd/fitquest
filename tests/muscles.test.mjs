// Muscle balance, figures loaded on demand, app updates (js/core/update.js, sw.js). node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { installDom, byText } from './fake-dom.mjs';
import * as ui from '../js/core/ui.js';
import { matchExercise } from '../js/core/exercises.js';
import { watchUpdates } from '../js/core/update.js';
import { TIERS } from '../js/modules/ranks/logic.js';
import { MUSCLES, muscleRanks } from '../js/modules/ranks/muscles.js';
import { muscleBalance, suggestExercises } from '../js/modules/ranks/balance.js';
import { loadFigure } from '../js/modules/ranks/figure.js';
import { renderProgress } from '../js/modules/ranks/views.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tick = () => new Promise((r) => { setTimeout(r, 5); });

// ---------- balance ----------
/** lifts({ 'Bench press': 3.2 }) = ranked lifts at rank 3 (Gold) + 20 %; null = logged, no rank */
const lifts = (levels) => Object.entries(levels).map(([name, level]) => {
  const e = matchExercise(name);
  const tierIndex = level === null ? null : Math.floor(level);
  return { exerciseId: e?.id ?? name, name, standardId: level === null ? null : e.standard, score: level === null ? null : Math.round(level * 100),
    tierIndex, tier: level === null ? null : TIERS[tierIndex].id, progress: level === null ? null : level - tierIndex, setCount: 1 };
});
const behind = (levels) => muscleBalance(lifts(levels)).lagging.map((m) => `${m.label}: ${m.tier} < ${m.typicalTier}`);

test('a muscle at least two ranks below the typical rank of the others is shown', () => {
  assert.deepEqual(behind({ 'Bench press': 3.5, Squat: 3.2, 'Pull-up': 3.1, 'Leg curl': 1.2 }), ['Hamstrings: bronze < gold']);
  assert.deepEqual(behind({ 'Bench press': 3.5, Squat: 3.2, 'Pull-up': 3.1, 'Leg curl': 2.2 }), [], 'one rank below is normal');
  assert.deepEqual(behind({ 'Bench press': 3.1, Squat: 3.1, 'Pull-up': 3.1, 'Leg curl': 1.9 }), [], 'Bronze 90 % and Gold 10 % only just differ');
  assert.deepEqual(behind({ 'Bench press': 3.5, Squat: 3.2, 'Pull-up': 3.1, 'Leg curl': 0.4 }), ['Hamstrings: unranked < gold']);
});

test('the typical rank is the median, not that of the strongest', () => {
  // chest, triceps, shoulders Silver; quads, glutes Grandmaster; hamstrings Bronze
  assert.deepEqual(behind({ 'Bench press': 2.2, Squat: 7.5, 'Leg curl': 1.1 }), []);
});

test('at most three muscles, furthest behind first', () => {
  const list = behind({ 'Bench press': 5.5, Squat: 5.5, 'Pull-up': 2.5, 'Leg curl': 1.1, 'Dumbbell curl': 2.6, Deadlift: 0.5 });
  assert.equal(list.length, 3);
  assert.equal(list[0].split(':')[1].trim().split(' ')[0], 'unranked');
});

test('muscles without a ranked lift are "not measured", never weak', () => {
  const b = muscleBalance(lifts({ 'Bench press': 3.5, Squat: 3.2, 'Leg curl': 3.1, 'Lat pulldown': null }));
  assert.equal(b.enough, true);
  assert.deepEqual(b.lagging, []);
  assert.deepEqual(b.missing.map((m) => m.label), ['Biceps', 'Traps', 'Upper back', 'Lower back']);
});

test('shown from four muscle groups and three different ranked lifts', () => {
  assert.equal(muscleBalance(lifts({ Deadlift: 3 })).enough, false, 'one lift alone ranks four groups');
  assert.equal(muscleBalance(lifts({ Deadlift: 3, 'Sumo deadlift': 1, 'Romanian deadlift': 2 })).enough, false, 'the same standard counts once');
  assert.equal(muscleBalance(lifts({ 'Barbell curl': 3, 'Dumbbell curl': 1, 'Leg curl': 2 })).enough, false, 'two groups');
  assert.equal(muscleBalance(lifts({ Squat: 3, 'Barbell curl': 3, 'Leg curl': 3 })).enough, true);
  assert.equal(muscleBalance([]).enough, false);
});

test('exercises: ranked main lifts first, one per standard; else one ranked lift that trains the muscle along', () => {
  const names = (id, logged = {}) => suggestExercises(id, lifts(logged)).map((s) => s.name + (s.ranked ? '*' : '') + (s.exerciseId ? '!' : ''));
  assert.deepEqual(names('hamstrings'), ['Deadlift*', 'Romanian deadlift*', 'Leg curl*']);
  assert.deepEqual(names('hamstrings', { Kreuzheben: 2, Beinbeuger: 1 }), ['Deadlift*!', 'Romanian deadlift*', 'Leg curl*!'], 'own names count as logged');
  assert.deepEqual(names('hamstrings', { 'Sumo deadlift': 2 })[0], 'Sumo deadlift*!');
  assert.deepEqual(names('triceps'), ['Bench press*', 'Triceps pushdown', 'Overhead triceps extension']);
  assert.deepEqual(names('traps'), ['Deadlift*', 'Shrug', 'Dumbbell shrug']);
  for (const m of MUSCLES) {
    const list = suggestExercises(m.id, []);
    assert.ok(list.length >= 2 && list.length <= 3 && list[0].ranked, m.label);
  }
});

function progress(levels, { sex = 'male' } = {}) {
  installDom();
  const el = document.createElement('section');
  const exercises = lifts(levels).map((e) => ({ ...e, load: null, best: null, nextTier: null }));
  renderProgress(el, { ui, navigate() {}, settings: { get: () => ({ units: 'kg' }) } },
    { exercises, canRank: true, sex, timeline: [], overall: { tier: 'gold', tierIndex: 3, progress: 0.5, score: 400, lifts: exercises.length } });
  return el;
}

// first test that draws the screen: no figure is loaded yet
test('placeholder first, then the figure of the right sex, also when the sex changes while it loads', async () => {
  const first = progress({ 'Bench press': 3 }, { sex: 'male' }).querySelector('.ranks-muscles__figure');
  assert.match(first.className, /is-loading/);
  const second = progress({ 'Bench press': 3 }, { sex: 'female' }).querySelector('.ranks-muscles__figure');
  await loadFigure('male'); await tick();
  assert.match(second.innerHTML, /id="fq-f-/);
  assert.match(second.getAttribute('aria-label'), /female figure/);
  assert.match(second.innerHTML, /class="mm-muscle ranks-tier--gold is-ranked" data-muscle="chest"/);
  assert.doesNotMatch(first.innerHTML, /id="fq-f-/);
  assert.equal(first.className, 'ranks-muscles__figure');
});

test('the card says rank and typical rank, links only logged exercises and gives no score', () => {
  const el = progress({ 'Bench press': 3.5, Squat: 3.2, 'Pull-up': 3.1, Beinbeuger: 1.2 });
  const card = el.querySelector('.ranks-balance');
  assert.match(card.textContent, /Hamstrings: Bronze, your typical rank: Gold/);
  assert.match(card.textContent, /Not measured yet: Traps, Lower back/);
  assert.deepEqual(card.querySelectorAll('a').map((a) => [a.textContent, a.getAttribute('href')]), [['Leg curlRank›', '#/progress/ex-leg-curl']]);
  assert.doesNotMatch(card.textContent, /score|points|weak|undefined|null/i);
  assert.match(progress({ 'Bench press': 3, Squat: 3, 'Leg curl': 3 }).querySelector('.ranks-balance').textContent, /No muscle group is clearly behind the others\./);
  assert.match(progress({ Deadlift: 3 }).querySelector('.ranks-balance').textContent, /at least 4 muscle groups have a rank, from 3 different ranked lifts/);
});

test('the balance does not touch ranks and muscle map', () => {
  const ex = lifts({ 'Bench press': 3.5, Squat: 3.2, 'Pull-up': 3.1, 'Leg curl': 1.2 });
  const before = JSON.stringify([ex, muscleRanks(ex)]);
  muscleBalance(ex); suggestExercises('chest', ex);
  assert.equal(JSON.stringify([ex, muscleRanks(ex)]), before);
});

// ---------- figures ----------
test('a figure that failed once is asked for at another address; the box keeps working without a page reload', async () => {
  const { figure, loadFigure } = await import('../js/modules/ranks/figure.js?fresh');
  assert.equal(figure('female'), null, 'nothing is loaded before it is needed');
  const asked = [];
  const broken = (address) => { asked.push(address); return Promise.reject(new TypeError('Failed to fetch')); };
  await assert.rejects(loadFigure('female', broken));
  await assert.rejects(loadFigure('female', broken));
  assert.deepEqual(asked, ['./muscle-art-female.js', './muscle-art-female.js?retry=1']);
  let real = null;
  await loadFigure('female', (address) => { real = address; return import(`../js/modules/ranks/${address.slice(2)}`); });
  assert.equal(real, './muscle-art-female.js?retry=2');
  assert.match(figure('female'), /id="fq-f-/);
});

test('the artwork is unchanged and only loaded by figure.js', async () => {
  const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
  assert.equal(hash(await loadFigure('male')), '5d3c82e75ceb05698a0169e955ea5de42c8aab205be2dca2122a28ad2747d64b');
  assert.equal(hash(await loadFigure('female')), '78d9ff13ef60c0e6558097f8913c523adea3daec7ad10bbe640f6f9e244e85f9');
  const files = fs.readdirSync(`${root}/js`, { recursive: true }).filter((f) => String(f).endsWith('.js'));
  for (const f of files) assert.doesNotMatch(fs.readFileSync(`${root}/js/${f}`, 'utf8'), /^import .*muscle-art/m, `${f}: no static import`);
});

// ---------- updates ----------
function updates({ online = true } = {}) {
  const target = () => { const l = {}; return { l, addEventListener: (t, f) => { (l[t] ??= []).push(f); }, fire: (t) => l[t]?.forEach((f) => f()) }; };
  const s = { t: 0, online, checks: 0, registered: 0, doc: { ...target(), visibilityState: 'visible' }, win: target() };
  s.worker = () => { const w = { ...target(), state: 'installing', sent: [], postMessage: (m) => w.sent.push(m), to: (state) => { w.state = state; w.fire('statechange'); } }; return w; };
  s.reg = { ...target(), active: {}, installing: null, waiting: null, update: async () => { s.checks += 1; if (s.reject) throw new TypeError('offline'); } };
  s.arrive = () => { const w = s.worker(); s.reg.installing = w; s.reg.fire('updatefound'); return w; };
  s.foreground = async (after) => { s.t += after; s.doc.fire('visibilitychange'); await tick(); };
  s.ready = watchUpdates({ container: { register: async () => { s.registered += 1; return s.reg; } }, doc: s.doc, win: s.win, online: () => s.online, now: () => s.t });
  return s;
}
const MIN = 60_000;

test('looks for an update at most once per hour when the app comes to the foreground', async () => {
  const s = updates(); await s.ready;
  await s.foreground(59 * MIN); assert.equal(s.checks, 0);
  await s.foreground(1 * MIN); assert.equal(s.checks, 1);
  await s.foreground(30 * MIN); assert.equal(s.checks, 1);
  s.doc.visibilityState = 'hidden'; await s.foreground(90 * MIN); assert.equal(s.checks, 1, 'not in the background');
});

test('earlier after a failed update and when the connection is back; silent while offline', async () => {
  const s = updates(); await s.ready;
  s.arrive().to('redundant'); // one file did not arrive
  await s.foreground(2 * MIN); assert.equal(s.checks, 1);
  const w = s.arrive(); w.to('installed'); w.to('activated'); w.to('redundant'); // complete, later replaced
  assert.deepEqual(w.sent, ['activate']);
  await s.foreground(2 * MIN); assert.equal(s.checks, 1, 'a complete update is no failure');
  s.online = false; await s.foreground(120 * MIN); assert.equal(s.checks, 1);
  s.online = true; s.win.fire('online'); await tick(); assert.equal(s.checks, 2);
  s.reject = true; s.t += 5 * MIN; s.win.fire('online'); await tick(); assert.equal(s.checks, 3);
  s.reject = false; s.win.fire('online'); await tick(); assert.equal(s.checks, 4, 'the last one failed: at once');
});

test('nothing reloads the page or reacts to the change of version', () => {
  for (const f of ['js/core/update.js', 'sw.js']) {
    const code = fs.readFileSync(`${root}/${f}`, 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(code, /reload\(|controllerchange|\.navigate\(|location\s*=/, f);
  }
});

test('sw.js serves the files of its own version, also for ?retry=1, and fetches a new one past the browser cache', async () => {
  let versions = ['fitquest-v16', 'fitquest-v17'];
  const on = {}; const added = []; const fetched = [];
  const cache = { addAll: async (list) => added.push(...list), match: async (req) => {
    const path = new URL(typeof req === 'string' ? req : req.url, 'https://x/app/').pathname;
    return ['/app/', '/app/js/app.js', '/app/js/modules/ranks/muscle-art-male.js'].includes(path) ? `cached ${path}` : undefined; } };
  const self = { location: 'https://x/app/sw.js', addEventListener: (t, f) => { on[t] = f; }, skipWaiting: () => { self.skipped = true; } };
  self.location = new URL('https://x/app/sw.js');
  vm.runInNewContext(fs.readFileSync(`${root}/sw.js`, 'utf8'), { self, URL, caches: { open: async () => cache, keys: async () => versions },
    Request: class { constructor(url, o) { this.url = url; this.cache = o.cache; } }, Response: { error: () => 'error' },
    fetch: async (r) => { fetched.push(r.url); if (r.fail) throw new TypeError('offline'); return 'network'; } });
  const get = async (url, more = {}) => { let out; on.fetch({ request: { method: 'GET', url: `https://x/app/${url}`, mode: 'cors', ...more }, respondWith: (p) => { out = p; } }); return out; };
  assert.equal(await get('js/app.js'), 'cached /app/js/app.js');
  assert.equal(await get('js/modules/ranks/muscle-art-male.js?retry=1'), 'cached /app/js/modules/ranks/muscle-art-male.js');
  assert.equal(await get('index.html', { mode: 'navigate' }), 'cached /app/');
  assert.deepEqual(fetched, [], 'nothing from the server, so versions never mix');
  assert.equal(await get('README.md'), 'network');
  assert.equal(await get('other', { mode: 'navigate', fail: true }), 'cached /app/');
  assert.equal(await get('other.js', { fail: true }), 'error');
  let done; on.install({ waitUntil: (p) => { done = p; } }); await done;
  assert.ok(added.length > 50 && added.every((r) => r.cache === 'reload'));
  assert.ok(!self.skipped, 'waits until the page has loaded');
  on.message({ data: 'activate' }); assert.ok(self.skipped);
  self.skipped = false; versions = ['fitquest-v15', 'fitquest-v16'];
  on.install({ waitUntil: (p) => { done = p; } }); await done;
  assert.ok(self.skipped, 'pages up to v15 do not send the message');
});
