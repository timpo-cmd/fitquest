# FitQuest

Local-first, installable fitness PWA: profile-based nutrition goals, training log, strength ranks per lift and a comparison with
competition powerlifters. Live: <https://fitquest-timo7.netlify.app> · written with Claude Code, an AI coding assistant.
Vanilla JS (ES modules), **no build step; the app has no dependencies**. All data stays on the device (localStorage);
optionally it syncs, end-to-end encrypted, between your own devices through your own Netlify site (see **Sync**).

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
7. **Progress → Open Pro Benchmark** sets squat, bench press and deadlift against 110,551 powerlifting competitors and 1,575 elite
   lifters (public-domain data of [OpenPowerlifting](https://www.openpowerlifting.org)); see `docs/pro-benchmark.md`.

### Offline and install

After the first load the app works offline, also without the local server. Only food *Search* and *Barcode*
need the internet (they ask Open Food Facts); quick add and saved foods always work.

Install: Chrome/Edge → install icon in the address bar (or menu → "Install FitQuest").

### On a phone

The server is not reachable from the network. With an Android phone: enable USB debugging, connect it, open
`chrome://inspect/#devices` on the computer → *Port forwarding* → `8080` → `localhost:8080`, then open
<http://localhost:8080> in Chrome on the phone and choose menu → "Install app". Other devices (including iOS)
need the folder hosted on an HTTPS address (see **Sync**: your own Netlify site). Phone and computer keep separate data
unless sync is on.
On a computer, DevTools → device toolbar shows the phone layout.

### Tests

`npm test` – unit tests of core and all modules, plus a check that every file is available offline
(Node's built-in test runner).

## Structure

```
index.html              shell (header, screen, tab bar, overlay layers), CSP
manifest.webmanifest    PWA manifest  ·  icons/   app icons
sw.js                   service worker (one complete version from the cache; raise CACHE_VERSION with every change)
serve.js / start.cmd    local static server (+ /api/analyze, + /api/sync in memory)
css/tokens.css          design tokens  ·  base.css layout  ·  components.css shared .fq-* components
js/app.js               bootstrap, module registry, router wiring, settings (motion, units, backup, reset)
js/core/contract.js     event contract (validated on every emit)
js/core/events.js       event bus
js/core/storage.js      versioned local storage + sync outbox
js/core/sync.js         sync engine + auto timing  ·  sync-view.js Settings card  ·  crypt.js / words.js code + encryption
js/core/safety.js       safety copy (IndexedDB) before a device joins the sync
netlify/                server: sync-core.mjs (sync, accounts), analyze-core.mjs (photo), functions/*.mjs (Netlify Functions)
scripts/                sync-setup.mjs (first code), deploy.mjs (npm run deploy), build-pro-data.mjs (Pro Benchmark data)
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
photo logging: the picture is resized on the device and sent to Anthropic for analysis, on the PC (`npm start`) through the
local server, at your Netlify address through your Netlify site. There it works only while sync is on (your sync code is the
sign-in). Netlify says it does not store what is sent and uses only providers that do not either; it does not mention training. It asks before the first use, the app never stores the photo, and a photo is logged at once; "Change" and "Undo" correct it.
Clearing the browser's site data deletes everything, so export a backup now and then (⚙ → Export backup; the app
reminds you after 14 days). The file holds personal data (weight, meals, workouts): keep it in a safe place of your own.
Importing a backup overwrites the data on the device (it asks first). Sync (optional, off by default) sends only data that
is encrypted on the device; your Netlify site stores it in Frankfurt and cannot read it (`docs/CONTRACT.md` §4).

Debugging: `window.__fitquest` (`store`, `bus`, `sync`) in DevTools, e.g. `__fitquest.bus.history()`.

## Known limits

- **Storage grows without bound.** Nothing is archived or purged: records, deletion markers and the sync
  outbox (emptied only by sync) stay in localStorage, which holds about 5 MB per site. One logged meal
  takes about 1.4 KB, so 10 meals a day fill that in about a year. Writes then fail; export a backup before that.
- **Deleting a meal cannot be undone.** ✕ removes it at once, without a confirmation or undo; log it again.

## Sync (optional)

Your devices share their data through **your own Netlify site** (free plan, no credit card). Everything is encrypted on the
device with a key from your **sync code** (6 words); Netlify stores only packages it cannot read, in Frankfurt (eu-central-1).
Without a code nothing changes: the app works offline and without any account, as before.

### First set-up (once, about 15 minutes)

1. `npm install` (once: the sync function needs `@netlify/blobs`; the app itself needs nothing).
2. Create the site and link this folder: `npx netlify-cli@27.33.0 login`, then `npx netlify-cli@27.33.0 sites:create --name <a name>`.
3. At app.netlify.com → your site → **Project configuration → General → Visitor access → Project visibility → Public**
   (new sites of newer teams start as private: then your phone could not reach it).
4. `npm run sync-setup`: shows your new 6 words. Write them down, type two of them back. It shows the **start key**
   (`SYNC_ACCESS_HASH`, a fingerprint, no secret) and can set it at Netlify for you; otherwise enter it under
   Project configuration → Environment variables → Add a variable.
5. `npm run deploy`: asks first, because a live deploy costs **15 of your 300 monthly credits**. The start key only counts
   after a deploy, so do step 4 first.
6. On every device open `https://<a name>.netlify.app`, install it, then ⚙ → **Sync → enter the 6 words → Turn on**. The first
   device uploads its data, the next ones merge with it; each makes a safety copy of itself first (⚙ → Sync → Restore).
   Your data from `localhost:8080` lives in another address: move it once with Export backup → Import backup.

### Every day

Nothing to do. It syncs when the app opens or goes to the background, when you are back online and 20 s after a change,
never during a workout. A month costs about 0.5 credits (`docs/BACKLOG.md`).

### Photos

At the Netlify address photo analysis needs nothing else than sync. One photo costs about 1 credit; at most 10 a day per person and
100 a month in all, so photos cannot use up the 300 credits. Netlify allows the AI only inside a deployed site: `npm start` keeps
using Claude Code on the PC.

### A second person

Everyone gets a code and data of their own: `npm run sync-setup` shows new words and a start key; answer **N** to "set it now"
(Y would replace your own key). Add the start key at Netlify as `SYNC_MORE_HASHES` (several: separated by commas), then
`npm run deploy`. Removing it from the list locks that person out; their encrypted data stays stored.

### If the code is in the wrong hands

⚙ → Sync → **Change sync code** (on a device where sync works): write down the new words, type two of them back. The old
code stops at once, the cloud copy is replaced by one under the new code. No deploy, no Netlify login, no cost. Then enter the
new words on your other devices; what they changed meanwhile is kept and synced after that.
**Emergency** – someone else changed it first (you get "Sync code not accepted" everywhere): `npm run sync-setup` for a new code,
enter its start key at Netlify, `npm run deploy` (15 credits). That resets the cloud to your new code.

### Turn off and delete

- **Turn off**: this device stops syncing and forgets the code; its data stays.
- **Delete cloud data** (asks first): deletes all packages on Netlify; the other devices stop by themselves; all data on the
  devices stays. To leave Netlify entirely, delete the site at app.netlify.com afterwards.
- **Reset all data** while sync is on also deletes on the other devices (it says so); turn sync off first to clear one device only.

Local test: `SYNC_ACCESS_HASH=<start key> node serve.js` serves `/api/sync` from memory (gone when the server stops).

## Releases

### 2027-01-01 – Pro Benchmark (cache `fitquest-v28`)
- New page `#/progress/pro-benchmark`: where you stand among all competitors and the elite, weakest lift, share over time, own numbers.
- Only public-domain data (OpenPowerlifting). The sync and photo functions did not change.

### 2026-12-28 – photo analysis online (cache `fitquest-v21`)
- Photo analysis works on the live site: sign in with the 6-word sync code, take or pick a photo, the entry is logged at once (Change/Undo).
- Netlify deploy `6b32c724c33486def4be6768`. Previous deploy: `6b32b8f3bfcf519b62f6f2d5`.
- Rollback: Netlify dashboard → site `fitquest-timo7` → Deploys → pick the previous deploy → "Publish deploy". The sync storage format did not change.
