// npm run deploy – puts the app and the sync function live on Netlify. Owner: Architect.
// Every production deploy costs 15 of the 300 monthly credits of the free plan (docs/BACKLOG.md), so it asks first.
// Only the web files are uploaded (copied into .deploy/), never .env, docs, tests or scripts.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, '.deploy');
const WEB = ['index.html', 'manifest.webmanifest', 'sw.js', 'css', 'js', 'icons'];
const CLI = 'netlify-cli@27.33.0';
const npx = (args, opts = {}) => spawnSync('npx', ['--yes', CLI, ...args], { cwd: ROOT, shell: process.platform === 'win32', encoding: 'utf8', ...opts });

if (!fs.existsSync(path.join(ROOT, 'node_modules', '@netlify', 'blobs'))) {
  console.log('The sync function needs one package. Run "npm install" once, then "npm run deploy" again.');
  process.exit(1);
}
if (!fs.existsSync(path.join(ROOT, '.netlify', 'state.json'))) {
  console.log('This folder is not linked to a Netlify site yet. See README → Sync → "First set-up", step 2.');
  process.exit(1);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const env = npx(['env:get', 'SYNC_ACCESS_HASH'], { stdio: ['ignore', 'pipe', 'pipe'] });
if (!/[0-9a-f]{64}/.test(env.stdout ?? '')) {
  console.log('\nNote: SYNC_ACCESS_HASH is not set at Netlify, so sync will answer "not set up". Run "npm run sync-setup" first if you want sync.');
}
const ended = new Promise((resolve) => rl.once('close', () => resolve('')));
const yes = process.argv.includes('--yes') || String(await Promise.race([rl.question('\nA live deploy costs 15 of your 300 monthly Netlify credits. Deploy now? (y/N) '), ended])).trim().toLowerCase() === 'y';
rl.close();
if (!yes) { console.log('Nothing was uploaded.'); process.exit(0); }

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT);
for (const item of WEB) fs.cpSync(path.join(ROOT, item), path.join(OUT, item), { recursive: true });
const r = npx(['deploy', '--prod', '--dir', '.deploy', '--functions', 'netlify/functions'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
