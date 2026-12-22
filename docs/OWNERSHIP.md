# File ownership

Each role edits **only its own files**. Need a change in someone else's file (e.g. a new event field, a new shared
component, a new `<link>` in `index.html`)? Write it on BRETT.md; the owner makes it. Every file has exactly one owner.

## Phase "Ranks & Onboarding" (Rank Developer and Onboarding Developer work at the same time)

| Path | Owner | Notes |
|---|---|---|
| `js/modules/ranks/**` | Rank Developer | entry `ranks.js` (id `ranks`, route `progress`), `logic.js`, `standards.js`, `views.js`, `ranks.css` (stubs); add files freely, then list them in `sw.js` |
| `js/modules/gamification/**` | Rank Developer | to be deleted (no longer registered in `js/app.js`) |
| `js/modules/training/**` | Rank Developer | e.g. drop XP/PR wording, rank hints in workout |
| `sw.js` | Rank Developer | only `PRECACHE` + `CACHE_VERSION`: remove the gamification entries when deleting the folder, add new files of **both** modules (Onboarding asks on BRETT.md), bump the version |
| `js/core/storage.js` | Rank Developer | only `LOCAL_KEYS` (e.g. drop `fq:d:gamification:progress`, add new `{ local: true }` names of **both** modules on request). Keep `'gamification'` in `MODULES` (old backups must still import) |
| `css/tokens.css`, `css/components.css` | Rank Developer | only gamification leftovers (`--fq-gamification`, `.fq-toast--xp`) |
| `README.md` | Rank Developer | replace the XP/levels text; the Onboarding Developer sends a short section via BRETT.md or writes `docs/profile.md` |
| `tests/ranks.test.mjs` (new), `tests/rank-history.test.mjs`, `tests/progression.test.mjs`, `tests/muscles.test.mjs`, `tests/rank-card.test.mjs`, `tests/training.test.mjs`, `tests/gamification.test.mjs`, `tests/xp-integrity.test.mjs`, `tests/photo.test.mjs`, `tests/backup-sync.test.mjs` | Rank Developer | the last four import or name gamification code; delete/adapt with it |
| `docs/ranks.md` (new) | Rank Developer | tier list + standards |
| `js/modules/profile/**` | Onboarding Developer | entry `profile.js` (id `profile`, route `profile`, `tab: false`, hooks `redirect` + `settings`), `logic.js`, `views.js`, `profile.css` (stubs) |
| `js/modules/nutrition/**` | Onboarding Developer | goals from the profile (`profile.updated` → `nutrition.goals.updated` with `source: 'profile'`); replace the old goal calculator |
| `tests/profile.test.mjs` (new), `tests/weight-trend.test.mjs`, `tests/nutrition.test.mjs`, `tests/meals.test.mjs`, `tests/app.test.mjs`, `tests/ui.test.mjs`, `tests/robustness.test.mjs`, `tests/analyze.test.mjs`, `tests/fixtures/**` | Onboarding Developer | `app.test.mjs` boots the app: adapt it when the first-start redirect lands |
| `docs/profile.md` (new) | Onboarding Developer | onboarding flow + formulas |
| `index.html`, `manifest.webmanifest`, `icons/*`, `serve.js`, `start.cmd`, `package.json`, `.gitignore` | Architect – frozen | changes via BRETT.md (later: Fix Developer) |
| `js/app.js`, `js/core/contract.js`, `js/core/events.js`, `js/core/router.js`, `js/core/ui.js`, `js/core/sync.js`, `js/core/profile.js`, `js/core/exercises.js`, `js/core/chart.js`, `js/core/update.js`, `js/core/files.js`, `js/core/backup.js`, `js/core/backup-view.js`, `js/core/crypt.js`, `js/core/words.js`, `js/core/safety.js`, `js/core/sync-view.js`, `scripts/*` | Architect – frozen | contract changes by agreement on BRETT.md, `contract.js` + `docs/CONTRACT.md` together |
| `css/base.css`, `docs/CONTRACT.md`, `docs/OWNERSHIP.md` | Architect – frozen | |
| `tests/core.test.mjs`, `tests/profile-core.test.mjs`, `tests/shell-hooks.test.mjs`, `tests/backup-reminder.test.mjs`, `tests/integration.test.mjs`, `tests/fake-dom.mjs`, `tests/sync-*.test.mjs` | Architect – frozen | |
| `netlify/sync-core.mjs`, `netlify/functions/sync.mjs`, `netlify.toml`, `serve.js` (`/api/sync`) | Backend Developer | sync server; same limits and order of checks as docs/CONTRACT.md §4 |

After this phase the Fix Developer may edit any file to close integration gaps (coordinate on BRETT.md).

## Rules

Storage namespaces follow the same split: a module reads/writes only `ctx.db` (its own namespace). Shared data flows
through events (`docs/CONTRACT.md`); the shared profile is read through `ctx.profile` (writable only in the profile module).

Module-local imports: import core code with relative paths, e.g. `import { h } from '../../core/ui.js'`
(or just use `ctx.ui`). Never import from another module's folder.
