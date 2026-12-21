# FitQuest

Local-first, installable fitness PWA: profile-based nutrition goals, training log and strength ranks per lift.
Vanilla JS (ES modules), **no build step, no dependencies**. All data stays on the device (localStorage).

## Start

Requirements: Node.js 18 or newer (`node --version`), a current Chrome or Edge. Nothing to install or build.

```bash
cd fitquest
node serve.js          # or: npm start   ·  Windows: double-click start.cmd
```

Open <http://localhost:8080> and leave the terminal open (Ctrl+C stops). The server listens on 127.0.0.1 only.

- **Port already in use** (`EADDRINUSE`): `node serve.js 3000`, then open <http://localhost:3000>. Data is stored per
  address, so another port starts empty; move data with Settings → Export/Import backup.
- Opening `index.html` as a file does not work (modules and the service worker need `http://localhost` or HTTPS).

### First steps (2 minutes)

1. **First start:** fill in the short profile; Nutrition gets calorie and macro goals from it (adjust under Nutrition → Goals).
2. **Quick add** (or *Search* / *Barcode*) to log food. ☆ keeps a food under Favorites.
3. **Training → New plan:** name the plan and the day, *+ Exercise* searches the library (English, German or by muscle), *Save plan*.
4. **Start** a day, enter weight and reps, tick ✓ per set, *Finish workout*.
5. Records (PRs) need a baseline: they start with the **second** workout of an exercise.
6. **Progress** ranks every lift from Unranked to Grandmaster (estimated 1RM vs. bodyweight, German or English
   exercise names), with an overall rank; see `docs/ranks.md`. ⚙ switches kg/lb, animations and backup; ⚙ → Profile &
   goals edits the profile (first start: `docs/profile.md`).

### Offline and install

After the first load the app works offline, also without the local server. Only food *Search* and *Barcode*
need the internet (they ask Open Food Facts); quick add and saved foods always work.

Install: Chrome/Edge → install icon in the address bar (or menu → "Install FitQuest").

### On a phone

The server is not reachable from the network. With an Android phone: enable USB debugging, connect it, open
`chrome://inspect/#devices` on the computer → *Port forwarding* → `8080` → `localhost:8080`, then open
<http://localhost:8080> in Chrome on the phone and choose menu → "Install app". Other devices (including iOS)
need the folder hosted on an HTTPS address, which is not part of this project. Phone and computer keep separate data.
On a computer, DevTools → device toolbar shows the phone layout.

### Tests

`npm test` – unit tests of core and all modules, plus a check that every file is available offline
(Node's built-in test runner).

## Structure

```
index.html              shell (header, screen, tab bar, overlay layers), CSP
manifest.webmanifest    PWA manifest  ·  icons/   app icons
sw.js                   service worker (one complete version from the cache; raise CACHE_VERSION with every change)
serve.js / start.cmd    local static server
css/tokens.css          dark-neon design tokens  ·  base.css layout  ·  components.css shared .fq-* components
js/app.js               bootstrap, module registry, router wiring, settings (motion, units, backup, reset)
js/core/contract.js     event contract (validated on every emit)
js/core/events.js       event bus
js/core/storage.js      versioned local storage + sync outbox
js/core/sync.js         seam for a future server sync (inactive)
js/core/router.js       hash router  #/<module>/<params>
js/core/ui.js           shared UI components
js/core/exercises.js    exercise library: names, muscles, rank standard, search
js/core/chart.js        line chart (exercise detail page, weight trend)
js/core/backup.js       backup reminder (rules)  ·  backup-view.js card + settings  ·  files.js share menu / download
js/modules/nutrition/   Nutrition module     (#/nutrition)
js/modules/training/    Training module      (#/training)
js/core/profile.js      shared profile + bodyweight log (read by all modules)
js/modules/ranks/       Ranks module         (#/progress, strength rank per lift)
js/modules/profile/     Profile module       (#/profile, first-start onboarding)
docs/CONTRACT.md        module interface, events, storage, sync, design/security rules
docs/OWNERSHIP.md       who owns which file  ·  docs/ranks.md tiers + standards  ·  docs/profile.md onboarding + formulas
tests/                  node --test
```

## Data & privacy

Everything is stored in this browser's localStorage under `fq:*`. No analytics, no accounts. The only outside
requests are the food search and barcode lookup (they send the search term or barcode to Open Food Facts) and
photo logging: the picture is resized on the device and sent through the local server to Anthropic for analysis.
It asks before the first use, the app never stores the photo, and nothing is logged until you confirm the result.
Clearing the browser's site data deletes everything, so export a backup now and then (⚙ → Export backup; the app
reminds you after 14 days). The file holds personal data (weight, meals, workouts): keep it in a safe place of your own.
Importing a backup overwrites the data on the device (it asks first). A later server sync can plug into
`js/core/sync.js` without module changes (see `docs/CONTRACT.md` §4).

Debugging: `window.__fitquest` (`store`, `bus`, `sync`) in DevTools, e.g. `__fitquest.bus.history()`.

## Known limits

- **Storage grows without bound.** Nothing is archived or purged: records, deletion markers and the sync
  outbox (never emptied without a sync server) stay in localStorage, which holds about 5 MB per site. One logged meal
  takes about 1.4 KB, so 10 meals a day fill that in about a year. Writes then fail; export a backup before that.
- **Deleting a meal cannot be undone.** ✕ removes it at once, without a confirmation or undo; log it again.
