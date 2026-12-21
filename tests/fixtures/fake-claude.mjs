// Stand-in for the `claude` CLI in tests/analyze.test.mjs. Owner: Backend Developer.
// Usage (spawned by serve.js): node fake-claude.mjs <mode> <recordFile> ...realClaudeArgs
import fs from 'node:fs';

const [mode, recordFile, ...args] = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1] || '';
const imagePath = (prompt.match(/IMAGE_PATH=(\S+)/) || [])[1] || '';
fs.writeFileSync(recordFile, JSON.stringify({ args, imagePath, imageExisted: !!imagePath && fs.existsSync(imagePath), cwd: process.cwd() }));

const ok = (result) => { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result })); };
const items = { items: [{ name: 'Rice', grams: 150, kcal: 195, protein: 4, carbs: 42, fat: 0.4, confidence: 0.8 }] };

switch (mode) {
  case 'success': ok(JSON.stringify(items)); break;
  case 'fenced': ok('Here you go:\n```json\n' + JSON.stringify(items) + '\n```'); break;
  case 'malformed': ok('I think this is some rice, maybe 200 kcal.'); break;
  case 'badjson': process.stdout.write('not json at all'); break;
  case 'notlogged':
    process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }));
    process.exitCode = 1; break;
  case 'hang': setInterval(() => {}, 1000); break;
  default: process.exitCode = 2;
}
