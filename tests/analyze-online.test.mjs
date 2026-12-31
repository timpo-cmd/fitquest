// Online photo analysis (netlify/analyze-core.mjs) with accounts from netlify/sync-core.mjs; AI and storage are fakes. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createAnalyzeHandler, ANALYZE_LIMITS } from '../netlify/analyze-core.mjs';
import { createSyncHandler, memoryBlobs } from '../netlify/sync-core.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const A = 'a'.repeat(43);
const B = 'b'.repeat(43);
const C = 'c'.repeat(43);
const D = 'd'.repeat(43);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]).toString('base64');
const good = { image: JPEG, mimeType: 'image/jpeg' };
const RICE = { name: 'Rice', grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 0.4, confidence: 0.8 };
const reply = (text, status = 200) => () => Response.json({ content: [{ type: 'text', text }] }, { status });
const PACK = (s) => s.padEnd(40, 'x');

function server({ ai = reply(JSON.stringify({ items: [RICE] })), limits = {}, main = sha(A), more = sha(B), key = 'site-key' } = {}) {
  const blobs = memoryBlobs();
  const counters = memoryBlobs();
  const calls = [];
  let t = Date.UTC(2026, 11, 28, 12);
  const accounts = { blobs, accessHash: () => main, moreHashes: () => more, now: () => t };
  const analyze = createAnalyzeHandler({
    ...accounts, counters, limits, gateway: () => ({ url: 'https://ai.test/', key }),
    fetch: async (url, init) => { calls.push({ url, init }); return ai(url, init); },
  });
  const sync = createSyncHandler({ ...accounts, limits: { perMinute: 1000, allPerMinute: 1000 } });
  const send = async (handle, body, { token = A, method = 'POST', headers = {}, ip = '1.1.1.1' } = {}) => {
    const h = { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers };
    const res = await handle(new Request('http://x/', { method, headers: h, body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }), { ip });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), text };
  };
  return { blobs, counters, calls, add: (ms) => { t += ms; }, photo: (b = good, o) => send(analyze, b, o), sync: (b, o) => send(sync, b, o) };
}

test('a signed-in request returns the analysis; the site key goes only to the AI service', async () => {
  const s = server();
  const r = await s.photo();
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.body, { items: [RICE], source: 'netlify' });
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, 'https://ai.test/v1/messages');
  assert.equal(s.calls[0].init.headers['x-api-key'], 'site-key');
  assert.equal(JSON.parse(s.calls[0].init.body).messages[0].content[0].source.data, JPEG);
  assert.equal(r.text.includes('site-key'), false);
});

test('without a sign-in or with an unknown code: 401, no AI call, nothing stored', async () => {
  const s = server();
  for (const token of [null, 'short', D]) {
    const r = await s.photo(good, { token });
    assert.equal(r.status, 401);
    assert.equal(r.body.error.code, 'unauthorized');
  }
  assert.equal(s.calls.length, 0);
  assert.deepEqual([...s.blobs.keys(), ...s.counters.keys()], []);
});

test('bad requests are refused before the AI call and do not use up the daily limit', async () => {
  const s = server();
  assert.equal((await s.photo(good, { method: 'GET' })).status, 405);
  assert.equal((await s.photo('{oops')).status, 400);
  assert.equal((await s.photo({ image: 'data:image/jpeg;base64,' + JPEG, mimeType: 'image/jpeg' })).status, 400);
  assert.equal((await s.photo(good, { headers: { 'content-type': 'text/plain' } })).status, 400);
  const big = await s.photo({ image: 'A'.repeat(ANALYZE_LIMITS.maxBody), mimeType: 'image/jpeg' });
  assert.deepEqual([big.status, big.body.error.code], [413, 'payload_too_large']);
  assert.equal(s.calls.length, 0);
  assert.deepEqual(s.counters.keys(), []);
});

test('daily limit counts per account, and a new day starts again', async () => {
  const s = server({ limits: { perDay: 2, perMonth: 100 } });
  assert.deepEqual([(await s.photo()).status, (await s.photo()).status], [200, 200]);
  const r = await s.photo();
  assert.deepEqual([r.status, r.body.error.code], [429, 'limit_reached']);
  assert.equal((await s.photo(good, { token: B })).status, 200, 'the other account has its own limit');
  assert.equal(s.calls.length, 3);
  s.add(24 * 3600_000);
  assert.equal((await s.photo()).status, 200);
});

test('monthly limit counts all accounts together (protects the credits of the site)', async () => {
  const s = server({ limits: { perDay: 10, perMonth: 2 } });
  await s.photo();
  await s.photo(good, { token: B });
  assert.equal((await s.photo()).body.error.code, 'limit_reached');
  assert.equal(s.calls.length, 2);
});

test('photos sent at the same time cannot get past the limit', async () => {
  const s = server({ limits: { perDay: 2, perMonth: 100 } });
  const all = await Promise.all(Array.from({ length: 6 }, () => s.photo()));
  assert.equal(all.filter((r) => r.status === 200).length, s.calls.length);
  assert.ok(s.calls.length <= 2);
});

test('too many requests per minute from one address: 429 too_many', async () => {
  const s = server({ limits: { perMinute: 2 } });
  await s.photo();
  await s.photo();
  assert.equal((await s.photo()).body.error.code, 'too_many');
});

test('failures of the AI service give readable errors without its details', async () => {
  const cases = [
    [() => Response.json({ error: { code: 'free_direct_disabled', message: 'secret detail' } }, { status: 403 }), 503, 'unavailable'],
    [reply('', 429), 503, 'unavailable'],
    [reply('I see some rice.'), 502, 'analysis_failed'],
    [() => { throw new Error('secret detail'); }, 503, 'unavailable'],
    [() => { throw new DOMException('x', 'TimeoutError'); }, 504, 'unavailable'],
  ];
  const orig = console.error;
  const logged = [];
  console.error = (...a) => logged.push(a.join(' '));
  try {
    for (const [ai, status, code] of cases) {
      const r = await server({ ai }).photo();
      assert.deepEqual([r.status, r.body.error.code], [status, code]);
      assert.equal(r.text.includes('secret'), false);
    }
    assert.equal((await server({ key: null }).photo()).status, 503);
  } finally { console.error = orig; }
  assert.equal(logged.join().includes(A), false);
  assert.equal(logged.join().includes(JPEG), false);
});

test('no food in the picture is a normal, empty answer', async () => {
  assert.deepEqual((await server({ ai: reply('{"items":[]}') }).photo()).body.items, []);
});

test('after a change of the code the new one works for photos and the old one is refused', async () => {
  const s = server();
  assert.equal((await s.sync({ op: 'rotate', device: 'pc', hash: sha(C), pack: PACK('snap') })).status, 200);
  assert.equal((await s.photo()).status, 401);
  assert.equal((await s.photo(good, { token: C })).status, 200);
});

test('accounts are separate: no reading, replacing or deleting of each other\'s entries', async () => {
  const s = server();
  await s.sync({ op: 'sync', device: 'a1', pack: PACK('entry-of-A') });
  await s.sync({ op: 'sync', device: 'b1', pack: PACK('entry-of-B') }, { token: B });
  const read = async (token) => (await s.sync({ op: 'sync', device: 'new', join: true }, { token })).body.packs.map((p) => p.data);
  assert.deepEqual(await read(A), [PACK('entry-of-A')]);
  assert.deepEqual(await read(B), [PACK('entry-of-B')]);
  s.add(600_000);
  assert.equal((await s.sync({ op: 'compact', device: 'b1', upto: String(Date.UTC(2026, 11, 28, 13)), pack: PACK('B-packed') }, { token: B })).status, 200);
  assert.equal((await s.sync({ op: 'rotate', device: 'b1', hash: sha(C), pack: PACK('B-new') }, { token: B })).status, 200);
  assert.equal((await s.sync({ op: 'sync', device: 'b1' }, { token: B })).status, 401);
  assert.equal((await s.sync({ op: 'wipe' }, { token: C })).status, 200);
  assert.deepEqual(await read(A), [PACK('entry-of-A')], 'A still has everything');
  assert.deepEqual(await read(C), []);
  assert.equal((await s.sync({ op: 'wipe' })).status, 200);
  assert.equal((await s.sync({ op: 'sync', device: 'x' }, { token: D })).status, 401);
});

test('wiping the first account leaves the other one alone; a code taken by another account is refused', async () => {
  const s = server();
  await s.sync({ op: 'sync', device: 'b1', pack: PACK('entry-of-B') }, { token: B });
  assert.equal((await s.sync({ op: 'rotate', device: 'a1', hash: sha(B), pack: PACK('x') })).status, 400);
  await s.sync({ op: 'wipe' });
  assert.equal((await s.sync({ op: 'sync', device: 'new' }, { token: B })).body.packs.length, 1);
});
