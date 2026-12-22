// Sync code, key derivation and package encryption (js/core/crypt.js). node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { WORDS } from '../js/core/words.js';
import { CODE_WORDS, ITERATIONS, newCode, parseCode, deriveKeys, importKey, seal, open, fingerprint, toBase64url, fromBase64url } from '../js/core/crypt.js';

const FAST = { iterations: 1000 }; // the real 1.2 M rounds are measured in the browser check

test('word list: at least 2048 different lowercase words', () => {
  assert.ok(WORDS.length >= 2048);
  assert.equal(new Set(WORDS).size, WORDS.length);
  assert.ok(WORDS.every((w) => /^[a-z]{3,9}$/.test(w)));
  assert.equal(CODE_WORDS, 6);
  assert.ok(ITERATIONS >= 1_000_000, 'slow key derivation');
});

test('a new code has 6 known words, is random, and has no modulo bias source', () => {
  const a = newCode();
  assert.equal(a.length, 6);
  assert.ok(a.every((w) => WORDS.includes(w)));
  assert.notDeepEqual(newCode(), a);
  // values at or above the largest multiple of the list length are thrown away
  const limit = Math.floor(2 ** 32 / WORDS.length) * WORDS.length;
  const feed = [[limit, limit + 1, 0, 1, 2, 3], [4, 5, 6, 7, 8, 9]];
  const code = newCode({ random: () => feed.shift() });
  assert.deepEqual(code, [0, 1, 2, 3, 4, 5].map((i) => WORDS[i]));
});

test('a typed code may use any case and separators; unknown words are named', () => {
  assert.deepEqual(parseCode('  Abacus-ABDOMEN.able\nzoom  zone, zebra ').words, ['abacus', 'abdomen', 'able', 'zoom', 'zone', 'zebra']);
  assert.deepEqual(parseCode('abacus abdomn able').unknown, ['abdomn']);
});

test('derivation: same code → same values, key and token differ, the hash is SHA-256 of the token', async () => {
  const code = ['abacus', 'abdomen', 'able', 'zoom', 'zone', 'zebra'];
  const a = await deriveKeys(code, FAST);
  const b = await deriveKeys([...code], FAST);
  assert.deepEqual(a, b);
  assert.match(a.token, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.keyRaw, a.token);
  assert.equal(a.hash, createHash('sha256').update(a.token).digest('hex'));
  assert.equal(await fingerprint(a.token), a.hash);
  const other = await deriveKeys(['abacus', 'abdomen', 'able', 'zoom', 'zone', 'zero'], FAST);
  assert.notEqual(other.token, a.token);
  await assert.rejects(deriveKeys(['abacus'], FAST));
  await assert.rejects(deriveKeys(['abacus', 'abdomen', 'able', 'zoom', 'zone', 'nope'], FAST));
});

test('packages: round trip, compressed, and any change or another key is refused', async () => {
  const keys = await deriveKeys(newCode(), FAST);
  const key = await importKey(keys.keyRaw);
  const value = { v: 1, changes: Array.from({ length: 50 }, (_, i) => ({ id: `e${i}`, name: 'Oats with milk', kcal: 350 })) };
  const packed = await seal(key, value);
  assert.deepEqual(await open(key, packed), value);
  assert.ok(packed.length < JSON.stringify(value).length / 3, 'gzip makes it small');
  assert.equal(packed.includes('Oats'), false);
  assert.notEqual(await seal(key, value), packed, 'a new iv every time');
  const bytes = fromBase64url(packed);
  bytes[20] ^= 1;
  await assert.rejects(open(key, toBase64url(bytes)));
  const otherKey = await importKey((await deriveKeys(newCode(), FAST)).keyRaw);
  await assert.rejects(open(otherKey, packed));
  await assert.rejects(open(key, 'not a package!'));
});
