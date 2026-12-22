// Sync server core (netlify/sync-core.mjs) with the memory store; also through serve.js. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createSyncHandler, memoryBlobs, LIMITS } from '../netlify/sync-core.mjs';
import { createServer } from '../serve.js';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const tok = (c) => c.repeat(43);
const T1 = tok('a');
const T2 = tok('b');
const T3 = tok('c');
const PACK = (s) => `${s}`.padEnd(40, 'x').replace(/[^A-Za-z0-9_-]/g, 'x');

function server({ env = sha(T1), limits = {} } = {}) {
  const blobs = memoryBlobs();
  let t = 1_700_000_000_000;
  const clock = { now: () => t, add: (ms) => { t += ms; } };
  let start = env;
  const handle = createSyncHandler({ blobs, accessHash: () => start, now: clock.now, limits: { perMinute: 1000, allPerMinute: 1000, ...limits } });
  async function call(body, { token = T1, ip = '1.1.1.1', method = 'POST', raw } = {}) {
    const headers = { 'content-type': 'application/json' };
    if (token !== null) headers.authorization = `Bearer ${token}`;
    const res = await handle(new Request('http://x/api/sync', { method, headers, body: method === 'POST' ? (raw ?? JSON.stringify(body)) : undefined }), { ip });
    return { status: res.status, body: await res.json() };
  }
  return { blobs, clock, call, setStart: (h) => { start = h; } };
}

test('refusals: method, size, token, not set up, garbage – and nothing is stored', async () => {
  const s = server();
  assert.equal((await s.call({}, { method: 'GET' })).status, 405);
  assert.equal((await s.call({}, { token: null })).status, 401);
  assert.equal((await s.call({}, { token: 'short' })).status, 401);
  assert.equal((await s.call({ op: 'sync', device: 'pc' }, { token: T2 })).status, 401);
  assert.equal((await s.call(null, { raw: 'x'.repeat(LIMITS.maxBody + 10) })).status, 413);
  assert.equal((await s.call(null, { raw: '{not json' })).status, 400);
  assert.equal((await s.call({ op: 'sync', device: '../x' })).status, 400);
  assert.equal((await s.call({ op: 'sync', device: 'pc', pack: '<script>' })).status, 400);
  assert.equal((await s.call({ op: 'nope', device: 'pc' })).status, 400);
  assert.deepEqual(s.blobs.keys(), []);
  const off = server({ env: null });
  assert.deepEqual(await off.call({ op: 'sync', device: 'pc' }), { status: 503, body: { error: 'not_set_up' } });
});

test('a wrong token is refused without touching the storage once the instance knows the valid one', async () => {
  const s = server();
  await s.call({ op: 'sync', device: 'pc' });
  const before = s.blobs.calls.count;
  for (let i = 0; i < 5; i++) assert.equal((await s.call({ op: 'sync', device: 'pc' }, { token: T3 })).status, 401);
  assert.equal(s.blobs.calls.count, before);
});

test('rate limit per address answers 429', async () => {
  const s = server({ limits: { perMinute: 3 } });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await s.call({ op: 'sync', device: 'pc' })).status);
  assert.deepEqual(codes, [200, 200, 200, 429, 429]);
  assert.equal((await s.call({ op: 'sync', device: 'pc' }, { ip: '2.2.2.2' })).status, 200);
  s.clock.add(60_000);
  assert.equal((await s.call({ op: 'sync', device: 'pc' })).status, 200);
});

test('packages of the other devices come back, never the own; the cursor overlaps by two minutes', async () => {
  const s = server();
  const a = await s.call({ op: 'sync', device: 'phone', cursor: null, join: true, pack: PACK('phone1') });
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.packs, []);
  assert.match(a.body.epoch, /^\d{13}$/);
  s.clock.add(1000);
  const b = await s.call({ op: 'sync', device: 'pc', cursor: null, pack: PACK('pc1') });
  assert.deepEqual(b.body.packs.map((p) => p.data), [PACK('phone1')]);
  s.clock.add(5000);
  const c = await s.call({ op: 'sync', device: 'phone', cursor: a.body.cursor });
  assert.deepEqual(c.body.packs.map((p) => p.data), [PACK('pc1')]);
  s.clock.add(10 * 60_000);
  const d = await s.call({ op: 'sync', device: 'phone', cursor: c.body.cursor });
  assert.deepEqual(d.body.packs.map((p) => p.data), [PACK('pc1')], 'the newest package comes once more (overlap); merging it twice changes nothing');
});

test('more than 100 packages ask for packing, more than 400 are refused until packed', async () => {
  const s = server({ limits: { compactAt: 2, maxPacks: 3 } });
  for (let i = 0; i < 3; i++) { s.clock.add(1); await s.call({ op: 'sync', device: 'pc', pack: PACK(`p${i}`) }); }
  const r = await s.call({ op: 'sync', device: 'pc', pack: PACK('p3') });
  assert.equal(r.status, 507);
  const seen = await s.call({ op: 'sync', device: 'phone' });
  assert.equal(seen.body.compact, true);
  s.clock.add(LIMITS.overlapMs + 1);
  const packed = await s.call({ op: 'compact', device: 'phone', upto: String(s.clock.now()), pack: PACK('all') });
  assert.equal(packed.status, 200);
  assert.equal(packed.body.count, 1);
  assert.deepEqual((await s.call({ op: 'sync', device: 'pc' })).body.packs.map((p) => p.data), [PACK('all')]);
});

test('packing keeps packages that may still be on their way', async () => {
  const s = server();
  await s.call({ op: 'sync', device: 'pc', pack: PACK('old') });
  s.clock.add(LIMITS.overlapMs + 10_000);
  await s.call({ op: 'sync', device: 'tablet', pack: PACK('fresh') });
  const upto = String(s.clock.now());
  await s.call({ op: 'compact', device: 'phone', upto, pack: PACK('all') });
  const left = (await s.call({ op: 'sync', device: 'pc2' })).body.packs.map((p) => p.data).sort();
  assert.deepEqual(left, [PACK('all'), PACK('fresh')].sort());
});

test('changing the code: the new one counts at once, the old one is refused, old packages are gone', async () => {
  const s = server();
  await s.call({ op: 'sync', device: 'pc', pack: PACK('old') });
  const r = await s.call({ op: 'rotate', device: 'phone', hash: sha(T2), pack: PACK('snapshot') });
  assert.equal(r.status, 200);
  assert.equal((await s.call({ op: 'sync', device: 'pc' })).status, 401);
  const n = await s.call({ op: 'sync', device: 'pc', cursor: null }, { token: T2 });
  assert.deepEqual(n.body.packs.map((p) => p.data), [PACK('snapshot')]);
  assert.equal(s.blobs.keys().filter((k) => k.startsWith('p/')).length, 1);
  assert.equal(JSON.stringify(s.blobs.keys()).includes(T1), false);
  assert.equal((await s.call({ op: 'rotate', device: 'phone', hash: sha(T2), pack: PACK('x') }, { token: T2 })).status, 400, 'same code again');
});

test('two devices change the code at the same time: one wins, the other gets 409 and leaves nothing behind', async () => {
  const s = server();
  const [a, b] = await Promise.all([
    s.call({ op: 'rotate', device: 'phone', hash: sha(T2), pack: PACK('phone') }),
    s.call({ op: 'rotate', device: 'pc', hash: sha(T3), pack: PACK('pc') }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  const winner = a.status === 200 ? T2 : T3;
  const loser = a.status === 200 ? T3 : T2;
  assert.equal((await s.call({ op: 'sync', device: 'x' }, { token: loser })).status, 401);
  const got = await s.call({ op: 'sync', device: 'x' }, { token: winner });
  assert.equal(got.body.packs.length, 1);
  assert.equal(s.blobs.keys().filter((k) => k.startsWith('p/')).length, 1);
});

test('a new start key at Netlify resets everything to it (emergency)', async () => {
  const s = server();
  await s.call({ op: 'rotate', device: 'thief', hash: sha(T2), pack: PACK('theirs') });
  s.setStart(sha(T3));
  assert.equal((await s.call({ op: 'sync', device: 'pc' }, { token: T2 })).status, 401);
  const mine = await s.call({ op: 'sync', device: 'pc', cursor: null }, { token: T3 });
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.packs, [], 'packages of the other code are not handed out');
});

test('delete cloud data: all packages go, other devices hear "wiped", a new join works', async () => {
  const s = server();
  const joined = await s.call({ op: 'sync', device: 'pc', join: true, pack: PACK('pc') });
  await s.call({ op: 'sync', device: 'phone', join: true, pack: PACK('phone') });
  s.clock.add(1000);
  const w = await s.call({ op: 'wipe' });
  assert.deepEqual([w.status, w.body.deleted], [200, 2]);
  assert.deepEqual(s.blobs.keys(), ['auth']);
  s.clock.add(1000);
  const other = await s.call({ op: 'sync', device: 'pc', epoch: joined.body.epoch, pack: PACK('late') });
  assert.equal(other.body.wiped, true);
  assert.deepEqual(s.blobs.keys(), ['auth'], 'nothing written after the wipe');
  const again = await s.call({ op: 'sync', device: 'pc', join: true, pack: PACK('again') });
  assert.equal(again.status, 200);
  assert.equal((await s.call({ op: 'sync', device: 'phone', epoch: again.body.epoch })).body.packs.length, 1);
});

test('errors of the storage give 500 without details, and nothing about the request is logged', async () => {
  const blobs = memoryBlobs();
  blobs.list = async () => { throw new Error(`secret ${T1}`); };
  const logged = [];
  const orig = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    const handle = createSyncHandler({ blobs, accessHash: () => sha(T1) });
    const res = await handle(new Request('http://x', { method: 'POST', headers: { authorization: `Bearer ${T1}` }, body: '{"op":"sync","device":"pc"}' }), {});
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'server' });
  } finally { console.error = orig; }
  assert.equal(logged.join().includes(T1), false);
  assert.equal(logged.join().includes('secret'), false);
});

test('serve.js answers /api/sync like Netlify (local stand-in)', async () => {
  const srv = createServer({ syncHash: () => sha(T1) });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}/api/sync`;
  try {
    const post = (body, token = T1) => fetch(base, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body });
    assert.equal((await post('{"op":"sync","device":"pc"}')).status, 200);
    assert.equal((await post('{"op":"sync","device":"pc"}', T2)).status, 401);
    assert.equal((await post('x'.repeat(LIMITS.maxBody + 100))).status, 413);
    assert.equal((await fetch(base)).status, 405);
    const foreign = await fetch(base, { method: 'POST', headers: { origin: 'http://evil.example', authorization: `Bearer ${T1}` }, body: '{}' });
    assert.equal(foreign.status, 403);
  } finally { srv.close(); }
});
