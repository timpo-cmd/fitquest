// Open Food Facts client. Owner: Nutrition Developer.
// Privacy: a request carries only the search term or the barcode: no cookies, no referrer, no headers,
// no ids. Limits (per IP, published by OFF): 10 searches/min, 15 product reads/min.
import { isBarcode, parseProduct } from './logic.js';

const PRODUCT_URL = 'https://world.openfoodfacts.org/api/v2/product/';
const SEARCH_URL = 'https://search.openfoodfacts.org/search';
const FIELDS = 'code,product_name,brands,nutriments,serving_quantity';
const LIMITS = { search: 10, product: 15 };
const WINDOW_MS = 60_000;
const TIMEOUT_MS = 10_000;

const MESSAGES = {
  offline: 'You are offline. Use quick add, favorites or recents.',
  network: 'Open Food Facts could not be reached. Try again or use quick add.',
  server: 'Open Food Facts is having trouble. Try again later.',
  'rate-limit': 'Too many requests. Wait a minute and try again.',
  'not-found': 'Product not found (or it has no nutrition data). Add it with quick add.',
  invalid: 'A barcode has 8 to 14 digits.',
};

export class OffError extends Error {
  constructor(code) { super(MESSAGES[code]); this.name = 'OffError'; this.code = code; }
}

export function createOffClient({
  fetch: doFetch = (...a) => globalThis.fetch(...a),
  now = () => Date.now(),
  isOnline = () => globalThis.navigator?.onLine !== false,
} = {}) {
  const sent = { search: [], product: [] };
  const cache = new Map();

  async function request(kind, url) {
    if (cache.has(url)) return cache.get(url);
    if (!isOnline()) throw new OffError('offline');
    sent[kind] = sent[kind].filter((t) => now() - t < WINDOW_MS);
    if (sent[kind].length >= LIMITS[kind]) throw new OffError('rate-limit');
    sent[kind].push(now());
    let res;
    let body = null;
    try {
      res = await doFetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.ok) body = await res.json();
    } catch {
      throw new OffError('network');
    }
    if (res.status === 429) throw new OffError('rate-limit');
    if (res.status === 404) throw new OffError('not-found');
    if (!res.ok) throw new OffError('server');
    cache.set(url, body);
    return body;
  }

  return {
    async search(term) {
      const q = String(term).trim().slice(0, 100);
      if (!q) return [];
      const body = await request('search', `${SEARCH_URL}?${new URLSearchParams({ q, page_size: '20', fields: FIELDS })}`);
      return (body?.hits ?? []).map(parseProduct).filter(Boolean);
    },
    async lookup(code) {
      const clean = String(code).trim();
      if (!isBarcode(clean)) throw new OffError('invalid');
      const body = await request('product', `${PRODUCT_URL}${clean}.json?${new URLSearchParams({ fields: FIELDS })}`);
      const food = body?.status === 0 ? null : parseProduct({ code: clean, ...body?.product });
      if (!food) throw new OffError('not-found');
      return food;
    },
  };
}
