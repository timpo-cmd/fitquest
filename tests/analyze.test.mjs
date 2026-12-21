// Tests for POST /api/analyze in serve.js (CLI and API mocked). Owner: Backend Developer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createServer } from '../serve.js';

const FAKE = fileURLToPath(new URL('./fixtures/fake-claude.mjs', import.meta.url));
// Smallest valid JPEG header bytes are enough: the server only checks the magic number.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]).toString('base64');
const API_ITEMS = { items: [{ name: 'Apple', grams: 180, kcal: 94, protein: 0.5, carbs: 25, fat: 0.3, confidence: 0.9 }] };

function setup(t, { mode = 'success', cli, key, fetch, cliTimeoutMs = 5000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-analyze-test-'));
  const tmpDir = path.join(dir, 'tmp'); fs.mkdirSync(tmpDir);
  const record = path.join(dir, 'record.json');
  const envFile = path.join(dir, '.env');
  if (key) fs.writeFileSync(envFile, `# local secrets\nANTHROPIC_API_KEY=${key}\n`);
  const calls = [];
  const server = createServer({
    cli: cli || [process.execPath, FAKE, mode, record],
    cliTimeoutMs, tmpDir, envFile,
    fetch: async (url, init) => { calls.push({ url, init }); if (!fetch) throw new Error('fetch not expected'); return fetch(url, init); },
  });
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    port: server.address().port, tmpDir, calls,
    record: () => JSON.parse(fs.readFileSync(record, 'utf8')),
  })));
}

function post(port, body, { headers = {}, method = 'POST', pathname = '/api/analyze' } = {}) {
  const data = typeof body === 'string' ? body : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: pathname, method,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), ...headers } }, (res) => {
      let text = ''; res.setEncoding('utf8');
      res.on('data', (c) => { text += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json, text, headers: res.headers }); });
    });
    req.on('error', reject);
    req.end(method === 'GET' ? undefined : data);
  });
}

const good = { image: JPEG, mimeType: 'image/jpeg' };
const apiReply = (obj, status = 200) => async () => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
const apiOk = apiReply({ content: [{ type: 'text', text: JSON.stringify(API_ITEMS) }] });
const empty = (dir) => assert.deepEqual(fs.readdirSync(dir), [], 'temp folder must be empty after the request');

test('success: CLI result is returned as validated items with source cli', async (t) => {
  const s = await setup(t);
  const r = await post(s.port, good);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, { source: 'cli', items: [{ name: 'Rice', grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 0.4, confidence: 0.8 }] });
  assert.match(r.headers['content-type'], /application\/json/);
  empty(s.tmpDir);
});

test('CLI runs headless with only the Read tool, no prompts, inside the temp folder', async (t) => {
  const s = await setup(t);
  await post(s.port, good);
  const rec = s.record();
  const a = rec.args;
  assert.ok(a.includes('-p'));
  assert.equal(a[a.indexOf('--tools') + 1], 'Read');
  assert.equal(a[a.indexOf('--allowedTools') + 1], 'Read');
  assert.equal(a[a.indexOf('--permission-mode') + 1], 'dontAsk');
  assert.equal(a[a.indexOf('--output-format') + 1], 'json');
  for (const f of ['--restricted', '--strict-mcp-config', '--no-session-persistence']) assert.ok(a.includes(f), f);
  assert.ok(!a.some((x) => /dangerously|bypass/i.test(x)));
  assert.equal(rec.imageExisted, true, 'image exists while the CLI runs');
  assert.equal(path.dirname(rec.imagePath), rec.cwd, 'image is in the CLI working directory');
  assert.ok(rec.imagePath.startsWith(s.tmpDir));
  assert.equal(fs.existsSync(rec.imagePath), false, 'temp image deleted afterwards');
  empty(s.tmpDir);
});

test('CLI answer wrapped in prose and a ```json fence is still parsed', async (t) => {
  const s = await setup(t, { mode: 'fenced' });
  const r = await post(s.port, good);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.items[0].name, 'Rice');
});

test('malformed CLI output -> 502 analysis_failed, temp file removed', async (t) => {
  for (const mode of ['malformed', 'badjson']) {
    const s = await setup(t, { mode });
    const r = await post(s.port, good);
    assert.equal(r.status, 502, mode);
    assert.equal(r.json.error.code, 'analysis_failed');
    assert.ok(r.json.error.message);
    empty(s.tmpDir);
  }
});

test('missing CLI without API key -> 503 unavailable with a clear hint', async (t) => {
  const s = await setup(t, { cli: [path.join(os.tmpdir(), 'no-such-claude-cli-xyz.exe')] });
  const r = await post(s.port, good);
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'unavailable');
  assert.match(r.json.error.message, /not found/i);
  assert.match(r.json.error.message, /ANTHROPIC_API_KEY/);
  empty(s.tmpDir);
});

test('CLI not logged in without API key -> 503 unavailable mentioning login', async (t) => {
  const s = await setup(t, { mode: 'notlogged' });
  const r = await post(s.port, good);
  assert.equal(r.status, 503);
  assert.equal(r.json.error.code, 'unavailable');
  assert.match(r.json.error.message, /log/i);
  empty(s.tmpDir);
});

test('CLI timeout -> 504 unavailable, process killed and temp file removed', async (t) => {
  const s = await setup(t, { mode: 'hang', cliTimeoutMs: 400 });
  const started = Date.now();
  const r = await post(s.port, good);
  assert.ok(Date.now() - started < 4000);
  assert.equal(r.status, 504);
  assert.equal(r.json.error.code, 'unavailable');
  assert.match(r.json.error.message, /time/i);
  empty(s.tmpDir);
});

test('fallback: missing CLI + key in .env -> Messages API, source api', async (t) => {
  const s = await setup(t, { cli: [path.join(os.tmpdir(), 'no-such-claude-cli-xyz.exe')], key: 'sk-ant-test', fetch: apiOk });
  const r = await post(s.port, good);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, { source: 'api', items: API_ITEMS.items });
  assert.equal(s.calls.length, 1);
  const { url, init } = s.calls[0];
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers['x-api-key'], 'sk-ant-test');
  assert.ok(init.headers['anthropic-version']);
  const body = JSON.parse(init.body);
  const img = body.messages[0].content.find((c) => c.type === 'image');
  assert.deepEqual(img.source, { type: 'base64', media_type: 'image/jpeg', data: JPEG });
  empty(s.tmpDir);
});

test('fallback also after not-logged-in and timeout', async (t) => {
  for (const mode of ['notlogged', 'hang']) {
    const s = await setup(t, { mode, key: 'sk-ant-test', fetch: apiOk, cliTimeoutMs: 400 });
    const r = await post(s.port, good);
    assert.equal(r.status, 200, mode + ' ' + r.text);
    assert.equal(r.json.source, 'api');
    empty(s.tmpDir);
  }
});

test('API rejects the key -> 503 unavailable; API returns junk -> 502 analysis_failed', async (t) => {
  const missing = [path.join(os.tmpdir(), 'no-such-claude-cli-xyz.exe')];
  let s = await setup(t, { cli: missing, key: 'bad', fetch: apiReply({ type: 'error', error: { type: 'authentication_error' } }, 401) });
  let r = await post(s.port, good);
  assert.equal(r.status, 503); assert.equal(r.json.error.code, 'unavailable'); assert.match(r.json.error.message, /key/i);
  s = await setup(t, { cli: missing, key: 'k', fetch: apiReply({ content: [{ type: 'text', text: 'no idea' }] }) });
  r = await post(s.port, good);
  assert.equal(r.status, 502); assert.equal(r.json.error.code, 'analysis_failed');
});

test('items are validated: bad entries dropped, numbers coerced and clamped', async (t) => {
  const text = JSON.stringify({ items: [
    { name: '  Pasta ', grams: '200', kcal: 314.6, protein: 11.04, carbs: 61.2, fat: 1.8, confidence: 1.7 },
    { name: '', grams: 100, kcal: 1, protein: 1, carbs: 1, fat: 1, confidence: 0.5 },
    { name: 'Ghost', grams: -5, kcal: 10, protein: 0, carbs: 0, fat: 0, confidence: 0.5 },
    { name: 'NaN', grams: 10, kcal: 'lots', protein: 0, carbs: 0, fat: 0, confidence: 0.5 },
  ] });
  const s = await setup(t, { cli: [path.join(os.tmpdir(), 'no-such-claude-cli-xyz.exe')], key: 'k', fetch: apiReply({ content: [{ type: 'text', text }] }) });
  const r = await post(s.port, good);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.items, [{ name: 'Pasta', grams: 200, kcal: 315, protein: 11, carbs: 61.2, fat: 1.8, confidence: 1 }]);
});

test('bad requests -> 400 bad_request and the CLI is never started', async (t) => {
  const s = await setup(t, { mode: 'crash' });
  const cases = [
    [{ image: 'data:image/jpeg;base64,' + JPEG, mimeType: 'image/jpeg' }, /prefix/i],
    [{ image: 'not base64 !!', mimeType: 'image/jpeg' }, /base64/i],
    [{ image: JPEG, mimeType: 'image/gif' }, /mimeType/],
    [{ image: Buffer.from('hello world, not an image').toString('base64'), mimeType: 'image/jpeg' }, /JPEG/],
    [{ mimeType: 'image/jpeg' }, /image/],
    ['{oops', /JSON/],
  ];
  for (const [body, msg] of cases) {
    const r = await post(s.port, body);
    assert.equal(r.status, 400, JSON.stringify(body).slice(0, 60));
    assert.equal(r.json.error.code, 'bad_request');
    assert.match(r.json.error.message, msg);
  }
  const r = await post(s.port, good, { headers: { 'Content-Type': 'text/plain' } });
  assert.equal(r.status, 400); assert.equal(r.json.error.code, 'bad_request');
  assert.equal(fs.existsSync(path.join(path.dirname(s.tmpDir), 'record.json')), false, 'CLI not started');
  empty(s.tmpDir);
});

test('foreign Origin or Host -> 403 bad_request; own origin allowed', async (t) => {
  const s = await setup(t);
  let r = await post(s.port, good, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403); assert.equal(r.json.error.code, 'bad_request');
  r = await post(s.port, good, { headers: { Origin: 'null' } });
  assert.equal(r.status, 403);
  r = await post(s.port, good, { headers: { Host: 'evil.example' } }); // DNS rebinding
  assert.equal(r.status, 403); assert.equal(r.json.error.code, 'bad_request');
  r = await post(s.port, good, { headers: { Host: `localhost:${s.port + 1}` } });
  assert.equal(r.status, 403);
  r = await post(s.port, good, { headers: { Origin: `http://localhost:${s.port}`, Host: `localhost:${s.port}` } });
  assert.equal(r.status, 200, r.text);
});

test('oversized body -> 413 payload_too_large (declared and streamed)', async (t) => {
  const s = await setup(t);
  let r = await post(s.port, good, { headers: { 'Content-Length': String(8 * 1024 * 1024) } }).catch((e) => ({ err: e }));
  // the server may answer before the (missing) body arrives
  if (!r.err) { assert.equal(r.status, 413); assert.equal(r.json.error.code, 'payload_too_large'); }
  const big = { image: 'A'.repeat(8 * 1024 * 1024), mimeType: 'image/jpeg' };
  r = await new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: s.port, path: '/api/analyze', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(text) }));
    });
    req.on('error', reject);
    const data = JSON.stringify(big);
    for (let i = 0; i < data.length; i += 1 << 20) req.write(data.slice(i, i + (1 << 20)));
    req.end();
  });
  assert.equal(r.status, 413); assert.equal(r.json.error.code, 'payload_too_large');
  empty(s.tmpDir);
});

test('GET /api/analyze -> 405; .env is never served', async (t) => {
  const s = await setup(t);
  let r = await post(s.port, '', { method: 'GET' });
  assert.equal(r.status, 405);
  r = await post(s.port, '', { method: 'GET', pathname: '/.env' });
  assert.equal(r.status, 403);
  r = await post(s.port, '', { method: 'GET', pathname: '/%2eenv' });
  assert.equal(r.status, 403);
});

test('.gitignore lists .env', () => {
  const gi = fs.readFileSync(new URL('../.gitignore', import.meta.url), 'utf8');
  assert.match(gi, /^\.env$/m);
});

// Windows gives `.env` a second 8.3 name (ENV~1) that does not start with a dot.
test('.env is not served under its Windows short name either', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-root-'));
  fs.writeFileSync(path.join(root, '.env'), 'ANTHROPIC_API_KEY=canary\n');
  const server = createServer({ root: fs.realpathSync.native(root) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  for (const pathname of ['/ENV~1', '/env~1']) {
    const r = await post(server.address().port, '', { method: 'GET', pathname });
    assert.notEqual(r.status, 200, pathname);
  }
});
