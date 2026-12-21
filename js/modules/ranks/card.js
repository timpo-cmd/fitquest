// Ranks: the rank card as an image, 1080 × 1350. What is on it and how it is drawn; no screen (card-view.js). Owner: Rank Developer.
// Everything happens on the device. All text is drawn with canvas text calls, so names never become markup.
import { TIERS, tierLabel } from './logic.js';
import { muscleRanks } from './muscles.js';
import { emblemSvg } from './views.js';

export const CARD = { width: 1080, height: 1350 };
const TOP = 3;

/** The best lifts by strength score, each strength standard once: [{ name, tier }]. */
export function topLifts(exercises, count = TOP) {
  const best = new Map();
  for (const e of exercises) {
    if (!e.standardId || e.score == null) continue;
    const old = best.get(e.standardId);
    if (!old || e.score > old.score) best.set(e.standardId, e);
  }
  return [...best.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name)).slice(0, count).map(({ name, tier }) => ({ name, tier }));
}

/** Everything that is on the card, and nothing else: no bodyweight, age, height or lifted weights. view: service.js view(). */
export function cardModel(view, { date, name = '' }) {
  return {
    date, name: name.trim(), sex: view.sex === 'female' ? 'female' : 'male', tier: view.overall.tier, score: view.overall.score,
    lifts: topLifts(view.exercises),
    muscles: Object.fromEntries(muscleRanks(view.exercises).filter((m) => m.tier).map((m) => [m.id, m.tier])),
  };
}

/** The colours and the font of the app, read from css/tokens.css. */
export function cardStyle(css = getComputedStyle(document.documentElement)) {
  const token = (name) => css.getPropertyValue(`--fq-${name}`).trim();
  return {
    bg: token('bg'), surface: token('surface'), border: token('border-strong'), text: token('text'), muted: token('text-muted'), accent: token('orange'),
    body: token('surface-3'), idle: token('muscle-idle'), font: token('font'),
    tiers: Object.fromEntries(TIERS.map((t) => [t.id, token(`tier-${t.id}`)])),
  };
}

const attr = (value) => value.replace(/[&"<>]/g, ''); // colours of our own stylesheet; nothing in them may end the attribute
const sized = (svg, width, height) => svg.replace('<svg ', `<svg width="${width}" height="${height}" `);

/** The figure as a standalone image: page CSS does not reach into it, so every colour becomes a fill attribute. */
export function figureImage(markup, muscles, style) {
  return sized(markup, 800, 840)
    .replaceAll('class="mm-part"', `fill="${attr(style.body)}"`)
    .replace(/class="mm-muscle" data-muscle="([a-z]+)"/g, (_, id) => `fill="${attr(style.tiers[muscles[id]] ?? style.idle)}"`);
}

const emblemImage = (tier, style) => sized(emblemSvg(tier), 300, 300).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replaceAll('currentColor', attr(style.tiers[tier]));

const letters = (text) => (globalThis.Intl?.Segmenter ? [...new Intl.Segmenter().segment(text)].map((s) => s.segment) : [...text]); // never cuts an emoji in half

/** Sets the largest font from size down to min in which the text fits, and shortens it with … if even that is too wide. */
export function fitText(c, text, width, { size, min, weight, font }) {
  let px = size;
  const set = () => { c.font = `${weight} ${px}px ${font}`; return c.measureText(text).width <= width; };
  while (!set() && px > min) px -= 2;
  if (c.measureText(text).width <= width) return text;
  const parts = letters(text);
  while (parts.length && c.measureText(`${parts.join('').trimEnd()}…`).width > width) parts.pop();
  return `${parts.join('').trimEnd()}…`;
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

const BOLT = [[56, 16], [30, 55], [47, 55], [41, 84], [69, 43], [52, 43], [60, 16]]; // the app icon

/** images: { figure, emblems: { [tier]: image } } */
export function drawCard(c, model, style, images) {
  const { width: W, height: H } = CARD;
  const left = 84;
  const right = W - 84;
  /** Writes one line on baseline y and returns its width. */
  const write = (text, x, y, { size, min = size, weight = 500, color = style.text, align = 'left', width = right - left }) => {
    c.textAlign = align;
    c.fillStyle = color;
    const shown = fitText(c, text, width, { size, min, weight, font: style.font });
    c.fillText(shown, x, y);
    return c.measureText(shown).width;
  };

  c.fillStyle = style.bg;
  c.fillRect(0, 0, W, H);
  roundRect(c, 32, 32, W - 64, H - 64, 40);
  c.fillStyle = style.surface;
  c.fill();
  c.strokeStyle = style.border;
  c.lineWidth = 2;
  c.stroke();

  c.fillStyle = style.accent;
  c.beginPath();
  BOLT.forEach(([x, y], i) => c[i ? 'lineTo' : 'moveTo'](left + (x - 30) * 0.62, 82 + (y - 16) * 0.62));
  c.closePath();
  c.fill();
  write('FitQuest', left + 38, 115, { size: 34, weight: 700 });
  write(model.date, right, 115, { size: 30, color: style.muted, align: 'right' });

  let y = 168;
  if (model.name) {
    write(model.name, left, y + 46, { size: 52, min: 34, weight: 750 });
    y += 82;
  }

  c.drawImage(images.emblems[model.tier], left - 14, y, 156, 156);
  const scoreWidth = Math.max(
    write('Strength score', right, y + 46, { size: 30, color: style.muted, align: 'right' }),
    write(String(model.score), right, y + 126, { size: 84, weight: 800, align: 'right' }),
  );
  const x = left + 164;
  write('Overall rank', x, y + 46, { size: 30, color: style.muted });
  write(tierLabel(model.tier), x, y + 126, { size: 84, min: 48, weight: 800, color: style.tiers[model.tier], width: right - scoreWidth - 36 - x });
  y += 184;

  const ROW = 80;
  const rows = H - 76 - model.lifts.length * ROW;
  const label = rows - 22;
  write(model.lifts.length === 1 ? 'Best lift' : 'Best lifts', left, label, { size: 28, color: style.muted });
  model.lifts.forEach((lift, i) => {
    const base = rows + i * ROW + 53;
    c.drawImage(images.emblems[lift.tier], left - 4, base - 42, 56, 56);
    const tierWidth = write(tierLabel(lift.tier), right, base, { size: 36, weight: 700, color: style.tiers[lift.tier], align: 'right' });
    write(lift.name, left + 72, base, { size: 40, min: 30, weight: 650, width: right - tierWidth - 32 - (left + 72) });
  });

  // the figure takes the space that is left (viewBox 400 × 420)
  const space = label - 50 - y;
  const height = Math.min(space, (right - left) * 1.05);
  c.drawImage(images.figure, (W - height / 1.05) / 2, y + (space - height) / 2, height / 1.05, height);
}

const loadImage = (svg) => new Promise((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('The picture could not be read.'));
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
});

/** The finished card as a PNG blob. markup: the figure (figure.js). */
export async function renderCard(model, markup, style = cardStyle()) {
  const tiers = [...new Set([model.tier, ...model.lifts.map((l) => l.tier)])];
  const [figure, ...emblems] = await Promise.all([loadImage(figureImage(markup, model.muscles, style)), ...tiers.map((t) => loadImage(emblemImage(t, style)))]);
  const canvas = document.createElement('canvas');
  canvas.width = CARD.width;
  canvas.height = CARD.height;
  try {
    drawCard(canvas.getContext('2d'), model, style, { figure, emblems: Object.fromEntries(tiers.map((t, i) => [t, emblems[i]])) });
    return await new Promise((resolve, reject) => { canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be created.'))), 'image/png'); });
  } finally { canvas.width = 0; canvas.height = 0; } // gives the memory back at once (phones have little)
}
