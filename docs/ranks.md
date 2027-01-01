# Strength ranks (`#/progress`)

Owner: Rank Developer. Code: `js/modules/ranks/` (`standards.js` thresholds, `logic.js` tiers + 1RM,
`service.js` events → sets → ranks, `muscles.js` muscle map, `balance.js` muscle balance, `figure.js` loads the artwork
(`muscle-art-male.js`, `muscle-art-female.js`), `card.js` rank card (picture), `card-view.js` its preview, `views.js` screen + rank-up, `detail.js` page of one exercise,
`js/core/chart.js` its chart (shared with the weight trend), `ranks.js` module). Tests: `tests/ranks.test.mjs`, `tests/rank-history.test.mjs`, `tests/progression.test.mjs`,
`tests/muscles.test.mjs`, `tests/rank-card.test.mjs`.
Replaces the old gamification (XP, levels, badges, streaks, HUD, confetti/rockets), which is deleted.

## What the screen shows
- Every exercise with at least one logged set, most recently trained first: tier emblem + name, **estimated 1RM**
  (Epley) and the set it came from, a bar towards the next tier with the 1RM needed for it at today's bodyweight.
  The head of the card and its "History" row open the detail page.
- Exercises without a standard (e.g. cable curls, own exercises) show 1RM and history only. Sets with 0 kg are listed
  but carry no 1RM, except for pull-ups and dips (see Calculation).
- All names of one exercise ("Bench Press", "Bankdrücken") are one card, titled with the name used last.
- **Overall rank** on top: mean of (tier index + progress) over the standard lifts trained, each standard counted once
  (e.g. Deadlift and Sumo deadlift count as the better of the two).
- **Rank history**: every rank-up of all exercises, newest first (five, the rest on demand). Per exercise and day one entry,
  from the best tier before to the new one ("Unranked → Gold").
- Without sex or bodyweight in the profile every standard lift is Unranked and the screen links to the profile.

## Detail page (`#/progress/<exercise key>`)
- Same head as in the Ranks tab, chart, best sets (heaviest weight; best 1RM), rank-ups of this exercise, all sets by day.
- Chart: one point per training day = its best set, on a true time axis; "Strength score" or "Est. 1RM" (exercises without
  a rank: 1RM only). The highest **score** is always the score of today. The highest **1RM** can be on another day, because
  the bodyweight changes; that is right. Date and value axis and the last value are always visible; a tap or the arrow keys
  (one Tab stop, Home/End) show any other day.
- Everything on both pages comes from one `computeRanks()` result, so rank, chart and rank history cannot disagree.

## Pro Benchmark (`#/progress/pro-benchmark`)
- Opened from the card "Compare with the pros" in the Ranks tab. Squat, bench and deadlift next to all powerlifting
  competitors and elite powerlifters. No rank, score or reward comes from this page. Method, data and limits: [pro-benchmark.md](pro-benchmark.md).
- Code: `pro-view.js` (page), `pro-benchmark.js` (calculation), `pro-data.js` (generated). Tests: `tests/pro-view.test.mjs`,
  `tests/pro-benchmark.test.mjs`.
- "Where you stand" shows the share of both powerlifting groups that is weaker; the card below switches between "All competitors"
  (start) and "Elite". The choice is kept while the page is open, not stored.
- "Your share over time" draws the best set of each month as a share of the elite median, per lift, from two months of data on.
- A set of up to 10 reps is preferred there if it reaches 90 % of the highest estimate, so the 1RM can be lower than in this tab.
- "Try other numbers" compares typed or example numbers without saving them; they are labelled as such on the page.

## Workout summary
"Stronger" card in training's summary (hook `workoutSummary`, `summary.js`): ranked lifts whose best score of all workouts up to
this one is higher than the best of the workouts before it, "495 → 528 (+33)", with the old and new tier if it changed. A lift
without an earlier score shows "First score". It is only text: the rank-up screen still comes when the set is checked off.

## Rank card
"Share rank card" (only with an overall rank) opens a preview of a PNG, 1080 × 1350, drawn on a canvas on the device; nothing is uploaded.
- On it: overall rank, strength score, muscle map, the 3 best lifts by score (each standard once), date, "FitQuest". The name is off
  every time and can be switched on. Never: bodyweight, age, height, lifted weights. File: `fitquest-rank-<day>.png`.
- Page CSS does not reach into an SVG image, so `figureImage` writes the colours as `fill` attributes. They are read from
  `css/tokens.css` (`cardStyle`), nothing is kept twice. Names are drawn as canvas text, never put into markup.
- The file is ready before "Share" and "Save image" can be tapped (phones open the share menu only directly in a tap). "Share" is shown
  only if the browser can share the file; in the iPhone Home Screen app "Save image" opens the same menu ("Save Image" there).
- Names that are too long get a smaller font first, then "…". Missing figure: message with "Try again".

## Muscle map: figures on demand
Only the figure of the sex in the profile is loaded, by a dynamic `import()` when the Ranks tab draws the map, not at the start.
The box has a fixed ratio (400 : 420), so nothing jumps. If the file does not come, the list of muscles stays and "Try again" asks
for `?retry=1`, `?retry=2` …, because some browsers remember a failed `import()`. Both files are in `PRECACHE` (offline).

## Muscle balance (`balance.js`)
Information only: it changes no rank, score or colour and gives no points.
- Level of a muscle = its rank in the muscle map + the progress to the next rank. **Typical rank** = median of the *other* ranked
  muscles (with an even number the lower one of the middle two).
- Behind = at least 2 ranks below the typical rank and at least 1.5 levels (so Bronze 90 % is not behind Gold 10 %). At most 3,
  furthest behind first.
- Compared from 4 ranked muscle groups and 3 different ranked standards (one deadlift alone ranks 4 groups).
- Muscles without a ranked lift are "Not measured yet", never behind. Calves, abs, forearms, adductors have no standard at all.
- Exercises (2–3 per muscle): ranked lifts with it as the main muscle, one per standard. Triceps, traps and lower back have none:
  there first one ranked lift that trains it along (only that can move the rank), then unranked ones. Logged ones are links.

## Tiers (`ranks.tier.changed` → `tier`)
`unranked`, `bronze`, `silver`, `gold`, `platinum`, `diamond`, `master`, `grandmaster` (in this order; `up` compares
the order). Emblems are original SVGs: dashed ring (Unranked), shield with 1–3 chevrons (Bronze–Gold), gem in a
hexagon (Platinum, Diamond with rays), star in a hexagon (Master, Grandmaster with a crown). Colours: tokens
`--fq-tier-<id>` in `css/tokens.css`.

## Calculation
- 1RM of a set = Epley: `kg × (1 + reps / 30)`, a single = the weight. Only sets with weight > 0 and reps ≥ 1.
- **Pull-ups, chin-ups, dips:** the logged weight is only the added weight; 1RM = Epley of (bodyweight on that day + added
  weight). Sets with 0 kg rank too: one clean pull-up at 80 kg = 80 kg = Bronze, 9 = 104 kg = Gold, 8 with +20 kg = Platinum.
  Without a bodyweight in the profile they stay Unranked without a 1RM.
- **Dumbbell lifts:** the logged weight, the 1RM and the standard are the weight of **one** dumbbell.
- Ratio of a set = its 1RM ÷ bodyweight on the day of the set (`ctx.profile.bodyweightOn(date)`); the set with the
  best ratio sets the tier. The target for the next tier uses the latest bodyweight. The bodyweight of a day is the last
  entry up to that day, before the first entry the first one. So a later weight gain never lowers a rank, but correcting an
  old entry changes the ranks, the chart and the rank history of that time. The sex is the one in the profile today.
- Re-ranked on every `training.set.logged/unlogged`, `training.workout.discarded/deleted`, `profile.updated` and
  `profile.bodyweight.*`; each changed tier is emitted once as `ranks.tier.changed` (also downwards).
- Rank-up animation (`ctx.slots.fx`, ~2 s, scale/fade with `--fq-dur-slow`) only for a tier rise caused by a set just
  checked off and only when motion is allowed; a toast "Rank up: Gold in Bankdrücken" is always shown.

## Standards (1RM ÷ bodyweight, men; women = men × factor, rounded to 0.01)
| Lift | Bronze | Silver | Gold | Platinum | Diamond | Master | Grandmaster | women × |
|---|---|---|---|---|---|---|---|---|
| Bench press | 0.5 | 0.75 | 1.0 | 1.25 | 1.5 | 1.75 | 2.0 | 0.6 |
| Squat | 0.75 | 1.0 | 1.25 | 1.5 | 1.75 | 2.25 | 2.75 | 0.75 |
| Deadlift | 1.0 | 1.25 | 1.5 | 1.75 | 2.0 | 2.5 | 3.0 | 0.75 |
| Overhead press | 0.35 | 0.5 | 0.65 | 0.8 | 0.95 | 1.1 | 1.3 | 0.6 |
| Barbell row | 0.5 | 0.65 | 0.8 | 1.0 | 1.2 | 1.4 | 1.6 | 0.65 |
| Front squat | 0.6 | 0.85 | 1.05 | 1.25 | 1.5 | 1.85 | 2.2 | 0.75 |
| Romanian deadlift | 0.6 | 0.85 | 1.1 | 1.4 | 1.7 | 2.0 | 2.4 | 0.75 |
| Incline bench press | 0.4 | 0.6 | 0.85 | 1.05 | 1.25 | 1.5 | 1.7 | 0.6 |
| Hip thrust | 0.75 | 1.0 | 1.5 | 2.0 | 2.5 | 3.0 | 3.5 | 0.8 |
| Leg press | 1.0 | 1.5 | 2.0 | 2.75 | 3.5 | 4.25 | 5.0 | 0.8 |
| Barbell curl (also EZ bar) | 0.2 | 0.3 | 0.4 | 0.55 | 0.7 | 0.85 | 1.0 | 0.6 |
| Leg curl (machine) | 0.3 | 0.45 | 0.6 | 0.8 | 1.0 | 1.2 | 1.4 | 0.7 |
| Pull-up, chin-up (bodyweight + added) | 1.0 | 1.15 | 1.3 | 1.5 | 1.7 | 1.9 | 2.1 | 0.9 |
| Dip (bodyweight + added) | 1.0 | 1.2 | 1.4 | 1.65 | 1.9 | 2.15 | 2.4 | 0.9 |
| Dumbbell bench press (one dumbbell) | 0.2 | 0.3 | 0.4 | 0.5 | 0.6 | 0.7 | 0.8 | 0.6 |
| Dumbbell curl (one dumbbell) | 0.1 | 0.15 | 0.2 | 0.28 | 0.36 | 0.44 | 0.52 | 0.6 |

Rough guide values in the spirit of common beginner → elite strength tables (no age adjustment); tune in
`standards.js` only together with this table. Leg press and leg curl depend on the machine: compare only with yourself.

## Exercise library and name matching (`js/core/exercises.js`)
The library maps every exercise to its standard (if there is one) and its muscles; `matchStandard(name)` and the muscle
map read it. Nothing of it is stored: a name is looked up when it is read, so old free-text names keep working.
Several exercises can share a standard (Sumo deadlift → Deadlift, Chin-up → Pull-up, EZ-bar curl → Barbell curl): each
has its own card and history, the overall rank counts the standard once.

`matchExercise(name)`: lower case, `ß → ss`, accents removed and `ä/ae → a`, `ö/oe → o`, `ü/ue → u` (both sides), punctuation
ignored, filler words dropped (barbell, Langhantel, LH, mit, with, am, flat, standing …). Then exact alias match (German
and English), else up to 1 typo (5–8 letters) or 2 (9+), only if one exercise is closest. No match is better than a wrong one:
- Implements (dumbbell = KH/DB/Kurzhantel, kettlebell, EZ = SZ, cable, machine, Smith) must be the same on both sides:
  "KH Bankdrücken" is the dumbbell bench press, "Dumbbell deadlift" matches nothing.
- So must words that make it another exercise (French, decline, negative, hack, assisted, band, triceps …).
- "Curls" without an implement is the barbell curl (its standard is the stricter one, so it never ranks too high).
- An alias starting with `=` ("LH Rudern") only matches exactly.

## Data and no double counting
- `fq:d:ranks:ledger` (device-only): one entry per set slot `workoutId|exerciseId|setIndex` – re-checking a set
  replaces it, unchecking removes it, discarding/deleting a workout removes all its sets. `fq:d:ranks:tiers`
  (device-only): the tiers already announced, per `exerciseKey(name)`; entries under the old free-text ids are moved to the
  shared key on start, so the library does not cause false drops.
- History from before this module (and workouts brought in by a backup import): on `app.ready`, training's
  `reconcile()` sends `training.set.logged` once per set of every finished workout it has not announced on this
  device, with the extra fields `date` (workout day) and `backfill: true` (contract allows extra fields); workouts
  that disappeared without an event (import) get `training.workout.deleted`. Its list: `fq:d:training:announced`
  (device-only), written after the events, so a start that was cut off is repeated. The sets of one catch-up are saved and
  compared once at its end. Backfilled changes are announced but never animated.
- Speed: `service.js` keeps the last result in memory and hands it out until the stored ledger, the sex or the bodyweight log
  differ (checked on every read, so an import or another tab is noticed without an event).
- Old gamification data (`fq:*:gamification:*`) is left untouched and ignored; `gamification` stays a storage module
  so old backups still import.
