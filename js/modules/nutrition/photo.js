// Photo analysis client and on-device compression. Owner: Nutrition Developer. No UI, so it runs in node tests.
// Privacy: the picture only lives in memory. It is never written to storage.
import { round1 } from './logic.js';

export const MAX_BYTES = 1_500_000;
const START_EDGE = 1600;
const TIMEOUT_MS = 150_000; // the analysis itself can take about 90 s

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', '::1'];

/** The analysis runs only through serve.js on this PC (it accepts nothing but localhost), not on the web copy or a phone. */
export function analysisAvailable(hostname = globalThis.location?.hostname) {
  return LOCAL_HOSTS.includes(String(hostname ?? '').toLowerCase());
}

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/** A usable item, or null if it has no portion to scale. */
function cleanItem(raw) {
  if (!Number.isFinite(raw?.grams) || raw.grams <= 0) return null;
  return {
    name: String(raw.name ?? '').trim().slice(0, 120) || 'Unknown food',
    grams: round1(raw.grams),
    kcal: num(raw.kcal), protein: num(raw.protein), carbs: num(raw.carbs), fat: num(raw.fat),
    confidence: Math.min(1, num(raw.confidence)),
  };
}

/** Nutrients of an analyzed item for another portion, in the tracker's field names. */
export function rescale(item, grams) {
  const factor = grams / item.grams;
  return {
    calories: round1(item.kcal * factor), protein: round1(item.protein * factor),
    carbs: round1(item.carbs * factor), fat: round1(item.fat * factor),
  };
}

/** Returns analyze(base64Jpeg, { signal }) -> items. Every failure is an Error with a readable message. */
export function createAnalyzer({ fetch: doFetch = (...a) => globalThis.fetch(...a) } = {}) {
  return async function analyze(image, { signal } = {}) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let res;
    let body = null;
    try {
      res = await doFetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image, mimeType: 'image/jpeg' }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new Error(timeout.aborted ? 'The analysis took too long.' : 'The analysis server could not be reached.');
    }
    try { body = await res.json(); }
    catch { /* not JSON: judged by the status below */ }
    if (!res.ok) throw new Error(body?.error?.message || `The analysis failed (${res.status}).`);
    if (!Array.isArray(body?.items)) throw new Error('The analysis sent an unexpected answer.');
    if (!body.items.length) throw new Error('No food was recognised in this picture.');
    const items = body.items.map(cleanItem).filter(Boolean);
    if (!items.length) throw new Error('The analysis sent an unexpected answer.');
    return items;
  };
}

/** File or canvas/video source -> base64 JPEG (no data-URL prefix) smaller than MAX_BYTES. */
export async function compressImage(source, {
  createImageBitmap: decode = (...a) => globalThis.createImageBitmap(...a),
  createCanvas = () => document.createElement('canvas'),
} = {}) {
  let bitmap;
  try { bitmap = await decode(source, { imageOrientation: 'from-image' }); }
  catch { throw new Error('This picture could not be read. Choose a JPEG or PNG.'); }
  try {
    const longest = Math.max(bitmap.width, bitmap.height);
    for (let edge = Math.min(START_EDGE, longest), quality = 0.85; edge >= 200; edge = Math.floor(edge * 0.8), quality = 0.75) {
      const canvas = createCanvas();
      canvas.width = Math.max(1, Math.round((bitmap.width * edge) / longest));
      canvas.height = Math.max(1, Math.round((bitmap.height * edge) / longest));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; // JPEG has no transparency
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      const base64 = url.slice(url.indexOf(',') + 1);
      if (url.startsWith('data:image/jpeg') && (base64.length / 4) * 3 < MAX_BYTES) return base64;
    }
    throw new Error('This picture could not be made small enough.');
  } finally {
    bitmap.close?.();
  }
}
