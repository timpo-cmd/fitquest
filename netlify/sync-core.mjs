// FitQuest sync server: one endpoint, POST /api/sync. Owner: Backend Developer.
// Used by the Netlify Function (netlify/functions/sync.mjs, store = Netlify Blobs in Frankfurt) and by serve.js (memory store).
// It only ever sees encrypted packages, the device id and the access token; it keeps the SHA-256 of the token, never the code
// or the key, and it logs nothing of a request. Everything that is refused is refused as early and as cheaply as possible.
//
// Storage:  auth          { base: <SYNC_ACCESS_HASH it was made from>, hash: <fingerprint now valid>, at, wipedAt? }
//           p/<gen>/<13-digit ms>-<device>-<random>   one encrypted package; gen = first 20 hex of sha256(valid fingerprint)
// Valid fingerprint: auth.hash while auth.base is the current SYNC_ACCESS_HASH, else SYNC_ACCESS_HASH itself (the start key; a
// new start key at Netlify therefore resets everything to it).
// Requests (JSON): { op: 'sync', device, cursor, epoch, join, pack? } | { op: 'compact', device, upto, pack }
//                  { op: 'rotate', device, hash, pack } | { op: 'wipe' }
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const LIMITS = Object.freeze({
  maxBody: 1_048_576, // bytes of one request (a whole year of data, packed, is far below)
  perMinute: 30, // requests per minute and address (Netlify's own limit comes on top)
  allPerMinute: 120, // requests per minute in all
  compactAt: 100, // packages: from here the answer asks the device to pack everything into one
  maxPacks: 400, // packages: more are refused until the device packs them
  overlapMs: 120_000, // a cursor also returns packages this much older: writes still under way are not missed
  cacheMs: 10_000, // how long a warm instance trusts its last look at "auth" for refusing a token without storage
});

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;
const DEVICE = /^[A-Za-z0-9_-]{1,64}$/;
const TIME = /^\d{13}$/;
const PACK = /^[A-Za-z0-9_-]{30,}$/;

/** A store with the same small interface as the Netlify Blobs adapter, kept in memory (tests, serve.js). */
export function memoryBlobs() {
  const m = new Map();
  let n = 0;
  const calls = { count: 0 };
  return {
    calls,
    async get(key) { calls.count += 1; return m.has(key) ? { ...m.get(key) } : null; },
    async set(key, text, { onlyIfMatch, onlyIfNew } = {}) {
      calls.count += 1;
      const cur = m.get(key);
      if ((onlyIfNew && cur) || (onlyIfMatch !== undefined && cur?.etag !== onlyIfMatch)) return { modified: false };
      m.set(key, { text: String(text), etag: `e${n += 1}` });
      return { modified: true };
    },
    async list(prefix) { calls.count += 1; return [...m.keys()].filter((k) => k.startsWith(prefix)).sort(); },
    async delete(key) { calls.count += 1; m.delete(key); },
    keys: () => [...m.keys()].sort(),
  };
}

/** open(): the Netlify Blobs store with the token of the current request → the interface above. */
export function netlifyBlobs(open) {
  return {
    async get(key) { const r = await open().getWithMetadata(key, { type: 'text' }); return r ? { text: r.data, etag: r.etag } : null; },
    async set(key, text, opts = {}) { const r = await open().set(key, text, opts); return { modified: r?.modified !== false }; },
    async list(prefix) { const { blobs } = await open().list({ prefix }); return blobs.map((b) => b.key).sort(); },
    async delete(key) { await open().delete(key); },
  };
}

class Refused extends Error {
  constructor(status, code, extra = {}) { super(code); this.status = status; this.code = code; this.extra = extra; }
}

const json = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
});

const timeOf = (key) => Number(key.split('/').pop().slice(0, 13));
const deviceOf = (key) => { const last = key.split('/').pop(); return last.slice(14, last.lastIndexOf('-')); };
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function inParallel(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const j = i++; out[j] = await fn(items[j]); } }));
  return out;
}

/**
 * blobs: store interface above. accessHash(): the SYNC_ACCESS_HASH of the site (start key), read per request.
 * Returns handle(request: Request, { ip }) → Response.
 */
export function createSyncHandler({ blobs, accessHash, now = () => Date.now(), limits = LIMITS }) {
  const L = { ...LIMITS, ...limits };
  const hits = new Map(); // ip → { start, n }
  let all = { start: 0, n: 0 };
  let seen = null; // { env, hash, at }: what "auth" said a moment ago
  let last = 0;

  function limit(ip) {
    const t = now();
    if (t - all.start >= 60_000) all = { start: t, n: 0 };
    if (hits.size > 1000) hits.clear();
    const h = hits.get(ip);
    const mine = h && t - h.start < 60_000 ? h : { start: t, n: 0 };
    hits.set(ip, mine);
    mine.n += 1;
    all.n += 1;
    if (mine.n > L.perMinute || all.n > L.allPerMinute) throw new Refused(429, 'too_many', { 'retry-after': '60' });
  }

  const keyAt = (gen, device) => {
    last = Math.max(now(), last + 1);
    return `p/${gen}/${String(last).padStart(13, '0')}-${device}-${randomBytes(4).toString('hex')}`;
  };
  async function put(gen, device, pack) {
    const key = keyAt(gen, device);
    const r = await blobs.set(key, pack, { onlyIfNew: true });
    if (!r.modified) throw new Error('key taken');
    return key;
  }
  async function removeAll(keys) { await inParallel(keys, 8, (k) => blobs.delete(k)); }

  async function handle(request, { ip = 'unknown' } = {}) {
    if (request.method !== 'POST') throw new Refused(405, 'method', { allow: 'POST' });
    if (Number(request.headers.get('content-length')) > L.maxBody) throw new Refused(413, 'too_big');
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) throw new Refused(401, 'code');
    const env = accessHash();
    if (!HEX64.test(env ?? '')) throw new Refused(503, 'not_set_up');
    limit(ip);
    const hash = sha256(token);
    if (seen && seen.env === env && now() - seen.at < L.cacheMs && !same(hash, seen.hash) && !same(hash, env)) throw new Refused(401, 'code');

    const text = await request.text();
    if (text.length > L.maxBody) throw new Refused(413, 'too_big');
    let body;
    try { body = JSON.parse(text); } catch { throw new Refused(400, 'bad_request'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Refused(400, 'bad_request');

    const stored = await blobs.get('auth');
    let rec = null;
    try { rec = stored ? JSON.parse(stored.text) : null; } catch { rec = null; }
    if (rec && rec.base !== env) rec = null; // a new start key at Netlify: start again from it
    const current = rec && HEX64.test(rec.hash ?? '') ? rec.hash : env;
    seen = { env, hash: current, at: now() };
    if (!same(hash, current)) throw new Refused(401, 'code');
    const gen = sha256(current).slice(0, 20);
    const { op, device = '', pack } = body;
    if (op !== 'wipe' && !DEVICE.test(device)) throw new Refused(400, 'bad_request');
    if (pack !== undefined && pack !== null && (typeof pack !== 'string' || !PACK.test(pack))) throw new Refused(400, 'bad_request');
    const t = String(now());

    if (op === 'sync') {
      const { cursor = null, epoch = null, join = false } = body;
      if ((cursor !== null && !TIME.test(cursor)) || (epoch !== null && !TIME.test(epoch))) throw new Refused(400, 'bad_request');
      if (rec?.wipedAt && !join && (epoch === null || Number(epoch) < rec.wipedAt)) return { wiped: true, t };
      let keys = await blobs.list(`p/${gen}/`);
      if (pack) {
        if (keys.length >= L.maxPacks) throw new Refused(507, 'full');
        keys = [...keys, await put(gen, device, pack)];
      }
      const from = cursor === null ? 0 : Number(cursor) - L.overlapMs;
      const wanted = keys.filter((k) => timeOf(k) >= from && deviceOf(k) !== device);
      const packs = (await inParallel(wanted, 8, async (key) => { const r = await blobs.get(key); return r ? { key, data: r.text } : null; })).filter(Boolean);
      const newest = keys.length ? String(Math.max(...keys.map(timeOf))).padStart(13, '0') : cursor;
      return { cursor: newest ?? '0000000000000', packs, count: keys.length, compact: keys.length > L.compactAt, t, ...(join ? { epoch: t } : {}) };
    }
    if (op === 'compact') {
      if (!pack || !TIME.test(body.upto ?? '')) throw new Refused(400, 'bad_request');
      const key = await put(gen, device, pack);
      const keys = await blobs.list('p/');
      const old = keys.filter((k) => k !== key && (!k.startsWith(`p/${gen}/`) || timeOf(k) < Number(body.upto) - L.overlapMs));
      await removeAll(old);
      return { cursor: String(timeOf(key)).padStart(13, '0'), count: keys.length - old.length, t };
    }
    if (op === 'rotate') {
      const next = body.hash;
      if (!HEX64.test(next ?? '') || next === current || next === env || !pack) throw new Refused(400, 'bad_request');
      const nextGen = sha256(next).slice(0, 20);
      const key = await put(nextGen, device, pack);
      const value = JSON.stringify({ base: env, hash: next, at: Number(t) });
      const r = await blobs.set('auth', value, stored ? { onlyIfMatch: stored.etag } : { onlyIfNew: true });
      if (!r.modified) { await blobs.delete(key); throw new Refused(409, 'changed'); } // another device was first
      seen = { env, hash: next, at: now() };
      try { await removeAll((await blobs.list('p/')).filter((k) => !k.startsWith(`p/${nextGen}/`))); } catch { /* the next compact or wipe removes them */ }
      return { cursor: String(timeOf(key)).padStart(13, '0'), epoch: t, t };
    }
    if (op === 'wipe') {
      const value = JSON.stringify({ base: env, hash: current, at: rec?.at ?? Number(t), wipedAt: Number(t) });
      const r = await blobs.set('auth', value, stored ? { onlyIfMatch: stored.etag } : { onlyIfNew: true });
      if (!r.modified) throw new Refused(409, 'changed');
      const keys = await blobs.list('p/');
      await removeAll(keys);
      return { deleted: keys.length, t };
    }
    throw new Refused(400, 'bad_request');
  }

  return async (request, info) => {
    try {
      return json(200, await handle(request, info));
    } catch (e) {
      if (e instanceof Refused) return json(e.status, { error: e.code }, e.extra);
      console.error('sync: failed', e?.name ?? 'Error'); // never the request, the token or the message (could name keys)
      return json(500, { error: 'server' });
    }
  };
}
