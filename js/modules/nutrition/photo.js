// Photo analysis client and on-device compression. Owner: Nutrition Developer. No UI, so it runs in node tests.
// Privacy: the picture only lives in memory. It is never written to storage.
import { round1 } from './logic.js';
import { ANALYZE_URL } from '../../config.js';

export const MAX_BYTES = 1_500_000;
const START_EDGE = 1600;
const TIMEOUT_MS = 150_000; // the analysis itself can take about 90 s

/** The public service (HTTPS) asks for the sign-in; the plain http server on the PC (serve.js) does not. */
export function signInNeeded(protocol = globalThis.location?.protocol) {
  return protocol !== 'http:';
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

/** Returns analyze(base64Jpeg, { signal, token }) -> items. Every failure is an Error with a readable message and maybe a code. */
export function createAnalyzer({ url = ANALYZE_URL, fetch: doFetch = (...a) => globalThis.fetch(...a) } = {}) {
  return async function analyze(image, { signal, token } = {}) {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    let res;
    let body = null;
    try {
      res = await doFetch(url, {
        method: 'POST', cache: 'no-store', credentials: 'omit',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ image, mimeType: 'image/jpeg' }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new Error(timeout.aborted ? 'The analysis took too long.' : 'The analysis server could not be reached.');
    }
    try { body = await res.json(); }
    catch { /* not JSON: judged by the status below */ }
    if (!res.ok) {
      const code = body?.error?.code ?? (res.status === 401 ? 'unauthorized' : undefined);
      throw Object.assign(new Error(body?.error?.message || `The analysis failed (${res.status}).`), { code });
    }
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
