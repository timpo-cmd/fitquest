// Rank card: what is on it, colours as fill attributes, long names, preview with share/save. Owner: Rank Developer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installDom, byText } from './fake-dom.mjs';
import { TIERS } from '../js/modules/ranks/logic.js';

const document = installDom();
const ui = await import('../js/core/ui.js');
const { cardModel, cardStyle, drawCard, figureImage, fitText, topLifts } = await import('../js/modules/ranks/card.js');
const { openCard } = await import('../js/modules/ranks/card-view.js');

const style = { bg: '#010101', surface: '#020202', border: '#030303', text: '#040404', muted: '#050505', accent: '#060606', body: '#070707', idle: '#080808', font: 'sans', tiers: Object.fromEntries(TIERS.map((t, i) => [t.id, `#1${i}1${i}1${i}`])) };
const ex = (name, standardId, tierIndex, score) => ({ name, standardId, tierIndex, tier: TIERS[tierIndex].id, score, best: { weightKg: 123.5, reps: 5, e1rm: 144 }, bodyweightKg: 81.5 });
const view = {
  sex: 'male', canRank: true, overall: { tier: 'gold', tierIndex: 3, score: 444 }, timeline: [],
  exercises: [ex('Bench press', 'bench', 3, 420), ex('Pull-up', 'pull-up', 2, 380), ex('Chin-up', 'pull-up', 4, 510), ex('Squat', 'squat', 0, 90), { name: 'Own thing', standardId: null, score: null }],
};
const today = '21 Dec 2026';

/** Canvas stand-in: every letter is half as wide as the font is high. */
function canvas() {
  const c = { texts: [], images: [], font: '', measureText: (t) => ({ width: String(t).length * 0.5 * Number(/(\d+)px/.exec(c.font)[1]) }),
    fillText: (t, x, y) => c.texts.push({ t, x, y, color: c.fillStyle, align: c.textAlign, w: c.measureText(t).width }), drawImage: (...a) => c.images.push(a) };
  for (const f of ['fillRect', 'beginPath', 'moveTo', 'lineTo', 'arcTo', 'closePath', 'fill', 'stroke']) c[f] = () => {};
  return c;
}
const draw = (v, name) => { const c = canvas(); drawCard(c, cardModel(v, { date: today, name }), style, { figure: 'FIG', emblems: Object.fromEntries(TIERS.map((t) => [t.id, t.id])) }); return c; };

test('top 3: by score, each strength standard once, no exercises without a rank', () => {
  assert.deepEqual(topLifts(view.exercises), [{ name: 'Chin-up', tier: 'platinum' }, { name: 'Bench press', tier: 'gold' }, { name: 'Squat', tier: 'unranked' }]);
});

test('nothing private on the card; the name only when it is switched on', () => {
  const text = JSON.stringify(cardModel(view, { date: today })) + draw(view).texts.map((t) => t.t).join('|');
  assert.doesNotMatch(text, /123|144|81|kg|lb|reps/i);
  assert.deepEqual(draw(view).texts.map((t) => t.t), ['FitQuest', today, 'Strength score', '444', 'Overall rank', 'Gold', 'Best lifts', 'Platinum', 'Chin-up', 'Gold', 'Bench press', 'Unranked', 'Squat']);
  assert.ok(draw(view, 'Timo').texts.some((t) => t.t === 'Timo'));
});

test('everything stays inside the picture and nothing overlaps, with 1 to 3 lifts, long names and Grandmaster', () => {
  const long = 'Barbell bench press with a long pause and competition grip, wide';
  for (const n of [1, 2, 3]) for (const name of ['', 'W'.repeat(40)]) {
    const v = { ...view, overall: { tier: 'grandmaster', tierIndex: 7, score: 1000 }, exercises: ['bench', 'squat', 'deadlift'].slice(0, n).map((id) => ex(long, id, 7, 900)) };
    const c = draw(v, name);
    const boxes = c.texts.map((t) => ({ ...t, from: t.align === 'right' ? t.x - t.w : t.x, to: t.align === 'right' ? t.x : t.x + t.w }));
    for (const b of boxes) assert.ok(b.from >= 80 && b.to <= 1000 && b.y < 1300, `${b.t} ${b.from}–${b.to}`);
    for (const a of boxes) for (const b of boxes) if (a !== b && a.y === b.y) assert.ok(a.to <= b.from || b.to <= a.from, `${a.t} / ${b.t}`);
    const [, x, y, w, h] = c.images.find((i) => i[0] === 'FIG');
    assert.ok(h > 450 && Math.abs(w / h - 400 / 420) < 0.001 && x >= 84 && x + w <= 996);
    const label = boxes.find((b) => /^Best lift/.test(b.t)); const rank = boxes.find((b) => b.t === 'Grandmaster');
    assert.ok(y > rank.y && y + h < label.y - 28, 'the figure sits between the rank and the lifts');
  }
});

test('text: smaller first, then shortened, never through an emoji', () => {
  const c = canvas(); const opts = { size: 40, min: 20, weight: 600, font: 'sans' };
  assert.equal(fitText(c, 'Squat', 500, opts), 'Squat'); assert.match(c.font, /40px/);
  assert.equal(fitText(c, 'x'.repeat(40), 500, opts), 'x'.repeat(40)); assert.match(c.font, /24px/);
  assert.match(fitText(c, 'x'.repeat(80), 500, opts), /^x{49}…$/);
  const family = '👨‍👩‍👧'; const cut = fitText(c, family.repeat(30), 300, opts);
  assert.equal(cut.slice(0, -1).replaceAll(family, ''), '');
});

test('figure image: every colour is a fill attribute, both figures, unknown and unranked muscles too', async () => {
  for (const sex of ['male', 'female']) {
    const { FIGURE } = await import(`../js/modules/ranks/muscle-art-${sex}.js`);
    const svg = figureImage(FIGURE, { chest: 'gold', quads: 'unranked' }, style);
    assert.doesNotMatch(svg, /class="mm-|var\(/);
    assert.match(svg, /^<svg width="800" height="840" xmlns="http:\/\/www.w3.org\/2000\/svg"/);
    const count = (color) => svg.split(`fill="${color}"`).length - 1;
    assert.equal(count(style.tiers.gold), 2); assert.equal(count(style.tiers.unranked), 2); assert.ok(count(style.idle) >= 16); assert.ok(count(style.body) >= 10);
    assert.doesNotMatch(svg, /<[^>]* fill="[^"]*"[^>]* fill="/, 'no attribute twice (that would be broken XML)');
  }
});

test('colours come from css/tokens.css: every token the card asks for exists', () => {
  const css = readFileSync(new URL('../css/tokens.css', import.meta.url), 'utf8');
  const got = cardStyle({ getPropertyValue: (n) => { const m = new RegExp(`\\s${n}:\\s*([^;]+);`).exec(css); assert.ok(m, n); return ` ${m[1]}`; } });
  assert.equal(got.accent, '#ff7a3d'); assert.equal(got.tiers.gold, '#f2c94c');
  assert.doesNotMatch(readFileSync(new URL('../js/modules/ranks/card.js', import.meta.url), 'utf8'), /#[0-9a-f]{6}/i, 'no colour is kept twice');
});

// ---------- preview ----------
async function preview({ nav = {}, name = 'Timo', render = async () => new Blob(['png']), load = async () => '<svg>' }, fn) {
  const before = [globalThis.navigator, URL.createObjectURL, URL.revokeObjectURL, document.createElement];
  const seen = { urls: 0, downloads: [], models: [] };
  globalThis.navigator = { userAgent: 'Android', ...nav };
  URL.createObjectURL = () => { seen.urls += 1; return `blob:${seen.urls}`; }; URL.revokeObjectURL = () => { seen.urls -= 1; };
  document.createElement = (tag) => { const el = before[3](tag); if (tag === 'a') el.click = () => seen.downloads.push(el.getAttribute('download')); return el; };
  const warn = console.warn; console.warn = () => {};
  const sheets = document.getElementById('sheets');
  try {
    const ready = openCard({ ui, profile: { get: () => ({ name }) } }, view, { render: (m) => { seen.models.push(m); return render(m); }, load });
    await fn({ seen, sheets, ready, btn: (l) => byText(sheets, 'button', l), img: () => sheets.querySelector('.ranks-card__img') });
  } finally { ui.clear(sheets); console.warn = warn; [globalThis.navigator, URL.createObjectURL, URL.revokeObjectURL, document.createElement] = before; }
}
const wait = () => new Promise((r) => { setImmediate(r); });

test('buttons work only once the picture is ready; the name is off; the file name has no personal data', async () => {
  const shared = [];
  await preview({ nav: { canShare: () => true, share: async (d) => { shared.push(d); } } }, async ({ seen, btn, img, ready }) => {
    assert.ok(btn('Share').disabled && btn('Save image').disabled);
    await ready;
    assert.equal(seen.models[0].name, ''); assert.doesNotMatch(img().getAttribute('alt'), /Timo/);
    assert.ok(!btn('Share').disabled && !btn('Share').hidden);
    await btn('Share').click();
    assert.match(shared[0].files[0].name, /^fitquest-rank-\d{4}-\d\d-\d\d\.png$/); assert.equal(shared[0].files[0].type, 'image/png'); assert.deepEqual(Object.keys(shared[0]), ['files']);
    await btn('Save image').click(); assert.match(seen.downloads[0], /^fitquest-rank-[\d-]+\.png$/);
    await btn('On').click(); await wait(); assert.equal(seen.models.at(-1).name, 'Timo');
  });
});

test('no share button without support; closing the menu is no error; a refusal is said', async () => {
  await preview({}, async ({ ready, btn }) => { await ready; assert.ok(btn('Share').hidden && !btn('Save image').disabled); });
  for (const [name, text] of [['AbortError', ''], ['NotAllowedError', 'Sharing did not work on this device.']]) {
    await preview({ nav: { canShare: () => true, share: async () => { throw Object.assign(new Error('x'), { name }); } } }, async ({ ready, btn, sheets }) => {
      await ready; await btn('Share').click(); await wait();
      assert.equal(sheets.querySelector('.ranks-card__note').textContent, text); assert.ok(!btn('Share').disabled);
    });
  }
});

test('missing figure: message with "Try again", then the card', async () => {
  let ok = false;
  await preview({ load: async () => { if (!ok) throw new Error('offline'); return '<svg>'; } }, async ({ ready, btn, sheets, img }) => {
    await ready; assert.match(sheets.textContent, /figure could not be loaded/); assert.ok(btn('Save image').disabled);
    ok = true; await btn('Try again').click(); await wait(); assert.ok(img() && !btn('Save image').disabled);
  });
});

test('fast switching: only the newest picture stays, and closing frees it', async () => {
  const open = [];
  await preview({ render: () => new Promise((r) => { open.push(() => r(new Blob(['x']))); }) }, async ({ btn, img, seen, sheets, ready }) => {
    await wait(); btn('On').click(); await wait(); btn('Off').click(); await wait();
    assert.equal(open.length, 3);
    open[2](); await wait(); open[1](); open[0](); await ready; await wait();
    assert.doesNotMatch(img().getAttribute('alt'), /Timo/); assert.equal(seen.urls, 1);
    sheets.querySelector('.icon-btn').click(); assert.equal(seen.urls, 0);
  });
});
