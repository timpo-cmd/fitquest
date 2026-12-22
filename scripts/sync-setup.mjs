// npm run sync-setup – makes the FIRST sync code and its start key for Netlify. Owner: Architect.
// The code is shown once and never written to disk. Only its fingerprint (SYNC_ACCESS_HASH) goes to Netlify.
// Later changes of the code happen in the app (Settings → Sync → Change sync code), without Netlify.
import readline from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { newCode, deriveKeys, parseCode } from '../js/core/crypt.js';

const CLI = 'netlify-cli@27.33.0';
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ended = new Promise((resolve) => rl.once('close', () => resolve(null))); // input closed (Ctrl+C, end of a pipe)
const ask = async (q) => {
  const answer = await Promise.race([rl.question(q), ended]);
  if (answer === null) { console.log('\nStopped. Nothing was changed.'); process.exit(1); }
  return answer.trim();
};

console.log('\nFitQuest sync: your new sync code (6 words)\n');
const words = newCode();
words.forEach((w, i) => console.log(`  ${i + 1}. ${w}`));
console.log('\nWrite these words down and keep them in a safe place. They are not stored anywhere.');
console.log('You type them once on every device (Settings → Sync → Turn on).\n');

const [a, b] = [0, 1, 2, 3, 4, 5].sort(() => Math.random() - 0.5).slice(0, 2).sort((x, y) => x - y);
let ok = false;
for (let i = 0; i < 3 && !ok; i++) {
  const one = parseCode(await ask(`To check your note, type word ${a + 1}: `)).words.join(' ');
  const two = parseCode(await ask(`and word ${b + 1}: `)).words.join(' ');
  ok = one === words[a] && two === words[b];
  if (!ok) console.log('These words do not match your code. Look at your note again.\n');
}
if (!ok) { console.log('Stopped. Nothing was changed. Run "npm run sync-setup" again for a new code.'); rl.close(); process.exit(1); }

console.log('\nComputing the start key (a few seconds)…');
const { hash } = await deriveKeys(words);
console.log(`\nStart key for Netlify:\n\n  SYNC_ACCESS_HASH = ${hash}\n`);
console.log('It is only a fingerprint: nobody can get the code or your data from it.');
console.log('Enter it at Netlify: Project configuration → Environment variables → Add a variable');
console.log('  Key: SYNC_ACCESS_HASH   Value: the 64 characters above   (all scopes, same value for all deploy contexts)\n');

const viaCli = (await ask('Or set it now with the Netlify CLI for the site linked to this folder? (y/N) ')).toLowerCase() === 'y';
rl.close();
if (viaCli) {
  const r = spawnSync('npx', ['--yes', CLI, 'env:set', 'SYNC_ACCESS_HASH', hash], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) { console.log('\nThat did not work. Enter the start key in the Netlify website instead (see above).'); process.exit(1); }
}
console.log('\nNext: "npm run deploy" (a new start key only counts after a deploy). Then turn sync on in the app on each device.');
