// The Netlify Function itself (netlify/functions/sync.mjs) with the real @netlify/blobs client and a fake storage. node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';

const installed = fs.existsSync(new URL('../node_modules/@netlify/blobs', import.meta.url));

test('a warm instance uses the storage token of each request, not the first one (Netlify tokens expire after minutes)', { skip: !installed && 'npm install first' }, async (t) => {
  const code = 'a'.repeat(43);
  let valid = '';
  const used = [];
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; delete globalThis.Netlify; delete process.env.NETLIFY_BLOBS_CONTEXT; });
  const hash = createHash('sha256').update(code).digest('hex');
  globalThis.Netlify = { env: { get: (name) => (name === 'SYNC_ACCESS_HASH' ? hash : process.env[name]) } };
  globalThis.fetch = async (url, { headers }) => {
    const token = new Headers(headers).get('authorization');
    used.push(token);
    if (token !== `Bearer ${valid}`) return new Response('expired', { status: 401 });
    return new URL(url).pathname.endsWith('/auth') ? new Response('', { status: 404 }) : Response.json({ blobs: [], directories: [] });
  };
  const newToken = (token) => { // what Netlify does before every request
    valid = token;
    process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ siteID: 'site', token, edgeURL: 'https://edge.test', uncachedEdgeURL: 'https://uncached.test' })).toString('base64');
  };
  const { default: sync } = await import('../netlify/functions/sync.mjs');
  const call = async () => (await sync(new Request('http://x/api/sync', {
    method: 'POST', headers: { authorization: `Bearer ${code}` }, body: JSON.stringify({ op: 'sync', device: 'pc' }),
  }), { ip: '1.1.1.1' })).status;

  newToken('first');
  assert.equal(await call(), 200);
  newToken('second'); // the first one has expired, the instance is still the same
  assert.equal(await call(), 200);
  assert.equal(used.at(-1), 'Bearer second');
});
