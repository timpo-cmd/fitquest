# FitQuest contract (v2: profile + ranks added; the gamification events are removed)

Source of truth in code: `js/core/contract.js` (events), `js/core/storage.js` (storage), `js/core/profile.js`
(shared profile + bodyweight log) and `js/core/exercises.js` (exercise library, see 3b).
`npm test` fails if an event or field in `contract.js` is missing here. **Changing the contract:** propose on
BRETT.md, the Architect (or, after the Architect is done, the agreeing roles together) edits `contract.js` and this file
in the same change; bump `CONTRACT_VERSION` when a field is renamed/removed or changes type. Adding an **optional**
field is backwards compatible.

## 1. Module interface

Each module is one default export in `js/modules/<id>/<id>.js`, registered in `js/app.js`:

```js
export default {
  id: 'training',          // = storage namespace
  route: 'training',       // URL #/training/...
  title: 'Training',       // tab label
  icon: '<svg …>',         // static trusted SVG for the tab
  init(ctx) {},            // once at boot, before the first screen. Subscribe to events here. Don't navigate.
  mount(root, ctx) {},     // render into root (<section class="screen screen--<id>">); ctx.params = sub-route parts
  unmount() {},            // optional: stop timers/listeners of the screen
  // optional shell hooks:
  tab: false,              // route without a tab in the tab bar (default: tab shown)
  redirect({ route, params }, ctx) {}, // before every screen: return 'path' to send the user elsewhere
                           //   (e.g. onboarding 'profile/setup'), null to let it through; max 3 hops
  workoutSummary(ctx, { workoutId, earlier }) {}, // Node | null: a card in the summary of a finished workout; earlier = Set of the ids of the workouts before it
  settings(ctx, { close }) {}, // Node | null shown at the top of the Settings sheet (module order); close() closes it
  busy() {},               // true while the shell must not show reminders or sync (training: a workout is running)
};
```

| Module | id | route | accent token |
|---|---|---|---|
| Nutrition | `nutrition` | `#/nutrition` (default) | `--fq-nutrition` (lime) |
| Training | `training` | `#/training/<…params>` | `--fq-training` (cyan) |
| Ranks | `ranks` | `#/progress` | `--fq-ranks` (amber) |
| Profile | `profile` | `#/profile/<…params>` (no tab; onboarding e.g. `#/profile/setup`) | `--fq-profile` (violet) |

The storage namespace `gamification` of the removed module stays valid only so that old backups still import.

### `ctx` (what a module gets)

| Key | What |
|---|---|
| `ctx.bus` | `on(type\|'*', fn) → off`, `once`, `emit(type, payload)`, `history(type?)` |
| `ctx.db` | storage **scoped to the own module**: `collection(name, {local?})`, `doc(name, {local?})`, `migrate({ [version]: fn })`, `transaction(fn)` (several writes, all or nothing, see 3) |
| `ctx.ui` | shared components (`js/core/ui.js`): `h, clear, screenHead, card, button, progressBar, ring, stat, list, listItem, chip, segmented, field, input, numberInput, emptyState, toast, sheet, confirmDialog, placeholder, todayKey, addDays, fmt, fmtDuration, motionAllowed` |
| `ctx.contract` | `EVENTS, validateEvent, MEAL_GROUPS, MACROS, PR_KINDS, SEXES, ACTIVITY_LEVELS, BODY_GOALS, CONTRACT_VERSION` |
| `ctx.profile` | shared profile (see 3a). Every module: `get(), isComplete(), ageOn(date?), bodyweightLog(), latestBodyweight(), bodyweightOn(date)` (frozen, read-only). The **profile** module additionally gets `save(patch)`, `logBodyweight(kg, { date?, source? })`, `removeBodyweight(date)` |
| `ctx.navigate(path)` | e.g. `ctx.navigate('training/workout/w-1')` |
| `ctx.back(fallback)` | to the screen (and scroll position) this one was opened from; `fallback` = route if there is none (direct link) |
| `ctx.workoutSummary({ workoutId, earlier })` | cards all modules add to the summary of a workout (their `workoutSummary` hook), `Node[]` |
| `ctx.settings` | `get() → { units: 'kg'\|'lb', reducedMotion: 'system'\|'on'\|'off' }`, `motionAllowed() → bool` |
| `ctx.slots` | `fx` (full-screen overlay, pointer-events none; **ranks only**, e.g. a short rank-up highlight). The header HUD slot is gone. |
| `ctx.account` | the sign-in (sync code): `signedIn()`, `token()`, `openSignIn()`, `sync() → 'saved' \| 'waiting'` (used by the meal photo) |
| `ctx.params` | only in `mount`: route parts after the module route |

Address other modules may link to: `#/progress/<encodeURIComponent(exerciseKey(name))>` = detail page of an exercise (ranks).

Rules: modules never import each other's files and never read another module's storage. All cross-module
communication is via events below. Units: weights are always **kg** in storage and events; convert only for display.
Dates (`date`) are the **local** calendar day `YYYY-MM-DD` (use `ui.todayKey()`); timestamps (`ts`) are epoch ms.

## 2. Events

Envelope delivered to listeners: `{ id, type, v (contract version), ts, source, payload }`.
`bus.emit` validates the payload and **throws** on a violation (unknown type, missing/mistyped required field), so
contract bugs show up at once. Extra fields are allowed. A listener that throws is logged and does not affect others.
The last 500 envelopes are kept in `core/eventLog` (local, not synced) → `bus.history()`. Events with
`backfill: true` are stored together with the next other event.

Types: `string`, `number` (finite), `int` (integer ≥ 0), `date` (YYYY-MM-DD), `ts` (epoch ms), `bool`, `array`,
`enum:a|b`. `?` = optional.

### app (emitted by the shell)
| Event | Payload | When |
|---|---|---|
| `app.ready` | `version: string` | once after all modules' `init` |
| `app.route.changed` | `route: string`, `params?: array` | after each screen mount |
| `app.settings.changed` | `reducedMotion: bool` (effective value), `units: enum:kg\|lb` | user changed settings |
| `app.data.changed` | `source: enum:sync`, `modules: array` (namespaces that got data) | data of another device was merged (§4); training then announces new workouts like history (`backfill`), ranks recounts. The shell draws the screen again unless a field has focus, a sheet is open or a module is `busy()` |

### nutrition (emitted by Nutrition)
| Event | Payload | When |
|---|---|---|
| `nutrition.goals.updated` | `calories, protein, carbs, fat: number` (kcal / g), `source?: enum:manual\|profile` (`profile` = computed from the profile) | goals saved |
| `nutrition.meal.logged` | `entryId: string`, `date: date`, `mealGroup: enum:breakfast\|lunch\|dinner\|snack`, `name: string`, `calories, protein, carbs, fat: number` (totals of this entry), `foodId?: string`, `servings?: number`, `viaQuickAdd?: bool`, `viaPhoto?: bool` (confirmed photo result; small XP bonus) | each food entry added; for a photo or a saved meal one event per food, sent after all of them are stored |
| `nutrition.meal.removed` | `entryId: string`, `date: date` | entry deleted |
| `nutrition.goal.reached` | `date: date`, `macro: enum:calories\|protein\|carbs\|fat`, `value: number`, `goal: number` | first time on a day a macro reaches its goal (once per day+macro) |
| `nutrition.day.closed` | `date: date`, `calories, protein, carbs, fat: number`, `goalsMet: array` (macro names) | optional: first app start on a later day, summary of the previous logged day |

### profile (emitted by `js/core/profile.js` when the profile module writes)
| Event | Payload | When |
|---|---|---|
| `profile.updated` | `sex: enum:female\|male`, `heightCm: number`, `activity: enum:sedentary\|light\|moderate\|active\|athlete`, `goal: enum:cut\|maintain\|bulk`, `weeklyPaceKg: number` (kg/week, ≥ 0, direction from `goal`), `age?: int` (today), `birthDate?: date`, `weightKg?: number` (latest bodyweight), `name?: string` | after every profile save or bodyweight change, **only once all required fields are present** (partial onboarding saves are silent) |
| `profile.bodyweight.logged` | `entryId: string` (`bw-<date>`), `date: date`, `weightKg: number`, `source?: string` (`onboarding`, `manual`, `legacy`, …) | bodyweight logged (same day again = replaced, same `entryId`) |
| `profile.bodyweight.removed` | `entryId: string`, `date: date` | bodyweight entry deleted |

### training (emitted by Training)
| Event | Payload | When |
|---|---|---|
| `training.plan.saved` | `planId: string`, `name: string`, `dayCount: int` | plan created/edited |
| `training.workout.started` | `workoutId: string`, `planId?: string`, `dayId?: string`, `startedAt: ts` | workout mode starts |
| `training.set.logged` | `workoutId, exerciseId, exerciseName: string`, `setIndex: int` (0-based), `reps: int`, `weightKg: number` (as typed: per dumbbell, or only the added weight for pull-ups/dips, see 3b) | a set is checked off |
| `training.set.unlogged` | `workoutId, exerciseId: string`, `setIndex: int`, `revokedPrKinds?: array` (PR kinds no remaining set of this exercise reaches, e.g. a volume PR that needed this set) | a checked set is unchecked again (also sent when one set of a finished workout is deleted; Ranks drops the set) |
| `training.workout.finished` | `workoutId: string`, `planId?, dayId?: string`, `startedAt, finishedAt: ts`, `durationSec, exerciseCount, setCount: int`, `volumeKg: number` (Σ reps×kg) | workout finished (not on discard) |
| `training.workout.discarded` | `workoutId: string` | running workout discarded: all its sets and PRs never happened |
| `training.workout.deleted` | `workoutId: string` | finished workout deleted from history |
| `training.pr.set` | `exerciseId, exerciseName: string`, `kind: enum:weight\|reps\|e1rm\|volume`, `value: number`, `previous?: number`, `unit: enum:kg\|reps`, `workoutId: string`, `setIndex?: int` (set that made the record), for `reps` also `weightKg` | new personal record; emit during the workout (right after the set) so effects show at once. First-ever set of an exercise is **not** a PR (no `previous`). |

### ranks (emitted by Ranks)
| Event | Payload | When |
|---|---|---|
| `ranks.tier.changed` | `exerciseId, exerciseName: string` (`exerciseId` = shared `exerciseKey`, see 3b), `tier: string` (tier id, e.g. `unranked`, `bronze` …; the Rank Developer documents the list), `previousTier?: string`, `up: bool` | an exercise's rank tier changes (also down, e.g. after a set is unlogged or bodyweight rises) |

## 3. Storage

- Backend: `localStorage`, all keys prefixed `fq:`. Layer: `js/core/storage.js` (`createStore`), tests in `tests/`.
- Keys: `fq:meta` (schemaVersion, deviceId, per-module versions, outbox seq), `fq:c:<module>:<name>` (collections),
  `fq:d:<module>:<name>` (docs), `fq:outbox` (pending sync changes).
- **Collection** = map of records. `put(obj)` adds/keeps `id` (UUID if missing), `createdAt`, `updatedAt`, `rev`
  (+1 per write), `deletedAt: null`. `remove(id)` writes a **tombstone** (`deletedAt`), never hard-deletes.
  `get(id)`, `all({includeDeleted})` (sorted by createdAt), `where(fn)`, `purge(olderThanMs)` (sync only).
- **Doc** = one value (settings, goals, totals): `get(default)`, `set(v)`, `update(fn, default)`, `meta()`.
- **All or nothing:** every `put`, `remove` and `set` either stores record and outbox entry or changes nothing and throws
  "Not saved: the storage of this device is full or blocked." For several writes that belong together use
  `ctx.db.transaction(() => {...})` (synchronous): if one fails, every key gets back exactly what it held before.
  Check the input before, and **send events only after** the transaction, never inside it.
- `{ local: true }` = device-only data, never goes to the outbox (e.g. UI state, running rest timer, event log).
- **Versioning:** `fq:meta.schemaVersion` (core, `SCHEMA_VERSION`) + per-module version. A module changes its data
  shape with `ctx.db.migrate({ 2: (store) => {...}, 3: ... })` in `init`; each step runs once, in order.
- Backup: settings sheet → export/import JSON (`store.exportAll/importAll`), "Reset all data" (`clearAll`). Both go
  through the outbox. Import queues a `put` / `delete` for every record or doc that differs (records missing from an
  imported collection become tombstones; a collection or doc that is not in the backup at all stays) and keeps this device's `deviceId` and pending changes. Reset turns every
  synced record into an empty tombstone and every synced doc into `{ value: null, deletedAt }` (`get` then returns its
  default). Device-only names are listed in `LOCAL_KEYS`; add new `{ local: true }` names there (a test checks).
- Sync only (§4): `syncState()` = every synced record/doc with tombstones; `applyRemote(changes)` merges another device's
  changes; `clearAll({ forget: true })` leaves no tombstones and an empty outbox, `clearAll({ keep: [key] })` spares device-only keys.
- **3.1 Backup reminder** (`js/core/backup.js` rules, `backup-view.js` card + "Your data" in Settings, `files.js` share/download).
  Local doc `core/backup`: `{ last, importedAt, snoozedAt, pending: { at, how }, retry, keepAsked }`. It belongs to the device: never
  synced, left out by `exportAll`, ignored by `importAll` (`NOT_IN_BACKUP`), removed by `clearAll`.
  - Reminder: last confirmed backup (or import) older than 14 days **and** a record changed since (`store.dataSpan()`: live records of
    synced collections; settings and other docs do not count). Without either, 14 days after the first record. "Later" = 3 days.
  - Shown above the start pages of the tabs only, decided when the page opens; never while a module says `busy()`.
  - After the hand-over the export is `pending` and the app asks "Is the backup file saved?" until it is answered, also after a reload.
    "Yes, saved" sets `last` to the moment of the **export**; "Not yet" offers it again; no answer = no backup.
  - Phone/tablet: share menu if `canShare`, else download. Closed by the user (`AbortError`) = nothing happened. Refused by the
    browser = download at once; in the iPhone Home Screen app "Download instead", where a download needs a tap of its own.
  - `navigator.storage.persist()`: silently at the start once there is data; Firefox asks the user, so only after an export, once.
- Records must be plain JSON (no Dates/functions). Keep collections modest (localStorage ~5 MB); a workout history of
  years fits easily.

### 3a. Shared profile (`js/core/profile.js`, namespace `profile`, synced)
| Name | Kind | Content |
|---|---|---|
| `profile` | doc | `{ name?, sex, birthDate? \| age? + ageAsOf?, heightCm, activity, goal, weeklyPaceKg, goalWeightKg?, completedAt? }` – `sex: female\|male`, `birthDate` YYYY-MM-DD (age 13–100) **or** `age` (int, 13–100; `ageAsOf` = day it was given, so it ages), `heightCm` 100–250, `activity: sedentary\|light\|moderate\|active\|athlete`, `goal: cut\|maintain\|bulk`, `weeklyPaceKg` 0–1.5, `goalWeightKg` 25–350 (optional, only for the forecast on the profile screen, never a base of the calorie goals), `completedAt` (ts) set by onboarding when finished |
| `bodyweight` | collection | `{ id: 'bw-<date>', date, weightKg (25–350, stored to 0.01 kg: typed kg are rounded to 0.1, lb to 0.01 kg so the same lb are shown again), source? }` – one entry per local day; **current bodyweight = latest entry** (not stored in the profile doc) |

`isComplete()` = all required fields valid + `completedAt` + at least one bodyweight entry. `save(patch)` merges (`null`
deletes a field; giving `birthDate` drops `age`), throws on invalid values and writes nothing then. `bodyweightOn(date)`
= latest entry on or before `date` (earliest entry if none before). Migration `profile` v2 copies the old device-only
nutrition calculator doc (`fq:d:nutrition:profile`, `lose/gain` → `cut/bulk`) once, without `completedAt`. The
names `profile` and `bodyweight` in the `profile` namespace are reserved for `js/core/profile.js`.

### 3b. Exercise library (`js/core/exercises.js`, code only, nothing stored)
Every entry has a fixed `id`, `name`, `aliases`, `muscles`, optional `standard` (rank) and `load` (`dumbbell`: weight of one
dumbbell; `bodyweight`: `weightKg` is only the added weight). Plans, workouts and `training.*` events keep the name as chosen or
typed and the raw `exerciseId` of that name. To put data of one exercise together use `exerciseKey(name)`, never the raw id:
"Bankdrücken" and "Bench press" share the key `ex-bench-press`. Names the library does not know are own exercises (key = raw id).
Do not rename or remove an entry without keeping its old name as an alias.

### 3c. Suggestion for today's sets and strength records (training, calculated, nothing stored)
`js/modules/training/suggest.js`, compared set by set with the last workout that had the same target (a workout whose plan day
asks for other reps is skipped). Target = `reps`, with a range `reps`–`repsMax`.
1. No such workout: no suggestion.
2. All sets planned today were done and reached the target (range: its upper end): one step more weight, reps from `reps`.
   Pull-ups/dips without added weight start with one step; other exercises without weight get one more rep.
3. Twice in a row at the same weight at least half of the sets missed `reps` by 2 or more: 10 % less, rounded to the step, at
   least one step, never below 0.
4. Otherwise the same weight and one rep more per set, up to the target. Fewer sets than planned: never more weight.

Steps (`weightStep` in `js/core/exercises.js`): 2.5 kg / 5 lb; dumbbells 2 kg / 5 lb per dumbbell; squat, front and hack squat,
deadlifts, leg press, hip thrust 5 kg / 10 lb. "Use" fills only open sets the user has not typed into (`typed` in `activeWorkout`).

Strength records: `strengthRecords()` in `js/modules/training/logic.js` is the only calculation (chips in the workout, history,
summary). Most reps counts only with the heaviest weight lifted before (heavier = weight record), so many light reps are no record.
The `prs` stored in a workout are kept for older app versions and are not shown.

### Suggested collections (owners may refine; document changes in their handover)
| Namespace | Name | Kind | Content |
|---|---|---|---|
| nutrition | `goals` | doc | `{ calories, protein, carbs, fat }` |
| nutrition | `entries` | collection | `{ date, mealGroup, name, calories, protein, carbs, fat, foodId?, servings, basis?, amount? }` – `basis: 100g\|portion` and `amount` (g or portions) since saved meals; missing in older entries, quick adds and photos |
| nutrition | `meals` | collection | saved meals `{ name, mealGroup, items: [{ id, name, basis, amount, base: { amount, calories, protein, carbs, fat } }] }` – own values, no link to foods or entries (`js/modules/nutrition/meals.js`) |
| nutrition | `foods` | collection | favorites / recent foods `{ name, per: {calories,…}, favorite, lastUsedAt }` |
| training | `plans` | collection | `{ name, days: [{ id, name, exercises: [{ exerciseId, name, sets, reps, repsMax?, restSec }] }] }` (`repsMax` = upper end of a rep range; missing = fixed number) |
| training | `workouts` | collection | `{ planId, dayId, startedAt, finishedAt, sets: [{ exerciseId, setIndex, reps, weightKg }] }` |
| training | `records` | collection | `{ id: exerciseId, bestWeightKg, bestE1rm, bestReps, … }` |
| training | `activeWorkout` | doc, local | in-progress workout + rest timer end |
| ranks | (Rank Developer) | | e.g. per-exercise best e1RM + announced tiers; document in handover |

## 4. Sync (optional, between the user's own devices)

Off until the user enters a sync code (Settings → Sync). Without it the app works exactly as before; sync never blocks anything.
Files: `js/core/sync.js` (engine + `startAuto`), `sync-view.js` (Settings card), `crypt.js` + `words.js` (code, keys,
encryption), `safety.js` (safety copy), server `netlify/sync-core.mjs` (Netlify Function `netlify/functions/sync.mjs`, locally
`serve.js` with a memory store). Same origin (`POST /api/sync`): no CSP change.

- **Code:** 6 words of the EFF list (7772 words, ≈ 77 bit), never stored. PBKDF2-SHA256 1.2 M rounds (salt `fitquest-sync-v1`) → HKDF:
  AES-GCM-256 key (stays on the device) and a token (Bearer). The server knows only SHA-256(token), the **fingerprint**.
- **Device-only doc** `core/sync` (in `LOCAL_KEYS` and `NOT_IN_BACKUP`): `{ on, keyRaw, token, hash, cursor, epoch, joined, status,
  lastOk, lastTry, next }`. `status`: ok, offline, error, locked (code refused), too_big, not_set_up, wiped, change_pending.
- **Package:** gzip + AES-GCM, `{ v: 1, from, at, full, changes: [{ kind, module, name, id?, rec }] }`. A device that has not joined
  (turned on, or a code entered again) sends `store.syncState()` (everything, tombstones included), afterwards only the outbox.
- **Merge:** `store.applyRemote(changes)`: per record / doc the version with the later `updatedAt` wins, then higher `rev`, then the
  tombstone, then the larger JSON (`wins()`, same result on every device). No echo into the outbox; a pending local change that lost
  is dropped from it. Device-only names and malformed entries are skipped. All or nothing.
- **When:** at start, back in front (≥ 1 min since the last), going to the back with pending changes, back online, 20 s after a
  change; never while a module is `busy()`. Offline / 5xx / 429: pauses of 1, 2, 5, 15, 60 min. **401, 413, 503 (not set up), 409:
  no retry by itself** until the user acts.
- **First join with data on both sides:** safety copy (IndexedDB `fitquest-safety`, newest 3, restorable in Settings; restoring turns
  sync off first). Without a copy nothing is merged.
- **Change code:** the device stores the new keys (`next`) before it asks. Server: writes the full package under the new generation,
  then the conditional write of `auth` (Blobs `onlyIfMatch` / `onlyIfNew`) is the commit; a second device that was later gets 409.
  Interrupted: new token accepted → use it; old one accepted → "Try again" / "Keep old code"; neither → "Enter the current sync code".
  Other devices get 401, keep their outbox, and send everything once the new code is entered.
- **Delete cloud data:** all packages go, `auth.wipedAt` is set; other devices get `wiped` at their next sync and turn off. Data on
  the devices stays. **Turn off** only forgets the code on this device.
- **Reset all data:** sync on → tombstones go out (deletes on all devices, the dialog says so); sync off → `clearAll({ forget: true })`.
- **Server limits** (`LIMITS`): 1 MB per request, 30 requests/min per address (+ Netlify `rateLimit` 30/60 s), 120/min in all, pack hint
  above 100 packages, refuse above 400, cursor overlap 2 min. Order of checks: 405 → 413 → 401 (format) → 503 → 429 → 401 (cached,
  no storage) → storage. Errors: 500 without details; nothing of a request is logged.
- **Server storage** (Netlify Blobs `fq-sync`, eu-central-1, strong): `auth` `{ base, hash, at, wipedAt? }`, packages
  `p/<gen>/<ms>-<device>-<rand>`, gen = first 20 hex of sha256(valid fingerprint). Valid fingerprint = `auth.hash` while
  `auth.base` = `SYNC_ACCESS_HASH`, else `SYNC_ACCESS_HASH` itself (new start key at Netlify = emergency reset).
- **Accounts:** a sync code is an account. The owner's is `SYNC_ACCESS_HASH`; more people = their start keys in `SYNC_MORE_HASHES`
  (comma separated), stored the same way below `u/<first 20 hex of the start key>/`. No request names an account: the token alone
  decides, so a code never reaches the data of another one.

### 4.1 Photo analysis: `POST /api/analyze`

Logic `netlify/analyze-core.mjs`; online `netlify/functions/analyze.mjs` (Claude through Netlify AI Gateway), on the PC `serve.js`.
- Request: `{ image: <base64, no data: prefix>, mimeType: 'image/jpeg' }` as `application/json`; online also
  `Authorization: Bearer <token of core/sync>` (localhost ignores it).
- 200: `{ items: [{ name, grams, kcal, protein, carbs, fat, confidence 0-1 }], source: 'netlify'|'cli'|'api' }`; values for that portion,
  `items: []` = no food. Errors: `{ error: { code, message } }`: 400 `bad_request`, 401 `unauthorized`, 413 `payload_too_large`, 429
  `too_many` | `limit_reached`, 502 `analysis_failed`, 503/504 `unavailable`. The app never retries by itself (credits).
- Limits (`ANALYZE_LIMITS`): 3 MB, 6 per minute and address, 10 photos per account and day (UTC), 100 per month for the whole site.
  Counters in the Blobs store `fq-photo`. The photo is neither stored nor logged.
- The AI key is injected by Netlify into the function only. Never set `ANTHROPIC_API_KEY` at Netlify: it would replace the free gateway.

## 5. Design & security rules

- Colors, spacing, radii, motion only via tokens in `css/tokens.css`; module CSS scoped under `.screen--<id>` or `.<id>-*`.
- Animations use `--fq-dur-*` (they become 0 under reduced motion); JS effects check `ctx.settings.motionAllowed()`.
- CSP (`index.html`) allows only same-origin scripts/styles: no inline `<script>`, no `style="…"` attributes, no CDNs,
  no network calls except to the own origin (`/api/analyze`, `/api/sync`) and the one exception approved by the user for Nutrition:
  `connect-src` allows `world.openfoodfacts.org` and `search.openfoodfacts.org`). Set dynamic CSS with `el.style.setProperty(...)`.
- User text only via `textContent` / `ui.h()` children — never `innerHTML` with user data.
