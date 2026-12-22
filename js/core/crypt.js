// Sync code and end-to-end encryption. No DOM, no storage. Owner: Architect.
// Code: 6 random words (words.js, 7772 words ≈ 77 bit). It never leaves the device and is not stored: the device keeps only
// what is derived from it. PBKDF2-SHA256 (1.2 M rounds, slow on purpose) gives a master value, HKDF splits it into
//   key   AES-GCM 256: encrypts every package on the device; the server never sees it
//   token sent as "Authorization: Bearer"; the server only knows its SHA-256 (the "fingerprint")
// Package: base64url([1 version][1 flags: bit 0 = gzip][12 iv][ciphertext + tag]), AAD "fq-pack-v1".
import { WORDS } from './words.js';

export const CODE_WORDS = 6;
export const ITERATIONS = 1_200_000;
const SALT = 'fitquest-sync-v1';
const AAD = 'fq-pack-v1';
const VERSION = 1;
const GZIP = 1;
const text = new TextEncoder();
const known = new Set(WORDS);

export function toBase64url(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
export function fromBase64url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]*$/.test(str)) throw new Error('Not base64url');
  const s = atob(str.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (str.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** A new code: CODE_WORDS words, each picked evenly from the list (rejection sampling, no modulo bias). */
export function newCode({ random = (n) => crypto.getRandomValues(new Uint32Array(n)) } = {}) {
  const limit = Math.floor(2 ** 32 / WORDS.length) * WORDS.length;
  const out = [];
  while (out.length < CODE_WORDS) {
    for (const r of random(CODE_WORDS)) if (r < limit && out.length < CODE_WORDS) out.push(WORDS[r % WORDS.length]);
  }
  return out;
}

/** Typed code → { words, unknown }. Case, spaces, dashes, dots and line breaks do not matter. */
export function parseCode(input) {
  const words = String(input ?? '').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return { words, unknown: words.filter((w) => !known.has(w)) };
}

/** Everything a device keeps from a code: { keyRaw, token, hash }. Slow (about 0.3–2 s). */
export async function deriveKeys(words, { iterations = ITERATIONS, subtle = crypto.subtle } = {}) {
  if (!Array.isArray(words) || words.length !== CODE_WORDS || words.some((w) => !known.has(w))) throw new Error('Invalid sync code');
  const base = await subtle.importKey('raw', text.encode(words.join(' ')), 'PBKDF2', false, ['deriveBits']);
  const master = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(SALT), iterations }, base, 256);
  const hk = await subtle.importKey('raw', master, 'HKDF', false, ['deriveBits']);
  const part = (info) => subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: text.encode(info) }, hk, 256);
  const [keyBits, tokenBits] = await Promise.all([part('fq-sync-key-v1'), part('fq-sync-token-v1')]);
  const token = toBase64url(tokenBits);
  return { keyRaw: toBase64url(keyBits), token, hash: await fingerprint(token, { subtle }) };
}

/** SHA-256 of the token as 64 hex characters: the only thing the server stores. */
export async function fingerprint(token, { subtle = crypto.subtle } = {}) {
  return hex(await subtle.digest('SHA-256', text.encode(token)));
}

export function importKey(keyRaw, { subtle = crypto.subtle } = {}) {
  return subtle.importKey('raw', fromBase64url(keyRaw), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function through(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Object → encrypted package text. */
export async function seal(key, value, { subtle = crypto.subtle } = {}) {
  let bytes = text.encode(JSON.stringify(value));
  let flags = 0;
  if (typeof CompressionStream === 'function') { bytes = await through(bytes, new CompressionStream('gzip')); flags |= GZIP; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode(AAD) }, key, bytes));
  const out = new Uint8Array(14 + ct.length);
  out.set([VERSION, flags], 0);
  out.set(iv, 2);
  out.set(ct, 14);
  return toBase64url(out);
}

/** Encrypted package text → object. Throws if it was changed, made with another key or is no package. */
export async function open(key, packed, { subtle = crypto.subtle } = {}) {
  const b = fromBase64url(packed);
  if (b.length < 30 || b[0] !== VERSION) throw new Error('Unknown package');
  let bytes = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(2, 14), additionalData: text.encode(AAD) }, key, b.subarray(14)));
  if (b[1] & GZIP) {
    if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot unpack the package');
    bytes = await through(bytes, new DecompressionStream('gzip'));
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
