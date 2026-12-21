// Cross-module integration checks. Owner: Integration Tester.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

test('sw.js precaches every app file, so offline works right after the first visit', () => {
  const sw = fs.readFileSync(`${root}/sw.js`, 'utf8');
  const files = ['js', 'css'].flatMap((dir) => fs.readdirSync(`${root}/${dir}`, { recursive: true })
    .map((f) => `./${dir}/${String(f).replaceAll('\\', '/')}`))
    .filter((f) => /\.(js|css)$/.test(f));
  assert.deepEqual(files.filter((f) => !sw.includes(`'${f}'`)), []);
});
