# Strength ranks (`#/progress`)

Owner: Rank Developer. Code: `js/modules/ranks/` (`standards.js` lifts + names, `logic.js` tiers + 1RM,
`service.js` events → sets → ranks, `views.js` screen + rank-up, `ranks.js` module). Tests: `tests/ranks.test.mjs`.
Replaces the old gamification (XP, levels, badges, streaks, HUD, confetti/rockets), which is deleted.

## What the screen shows
- Every exercise with at least one logged set, most recently trained first: tier emblem + name, **estimated 1RM**
  (Epley) and the set it came from, a bar towards the next tier with the 1RM needed for it at today's bodyweight,
  and a collapsible history (best 1RM and number of sets per day).
- Exercises without a standard (e.g. curls, pull-ups) show 1RM and history only. Sets with 0 kg (bodyweight) are
  listed but carry no 1RM.
- **Overall rank** on top: mean of (tier index + progress) over the standard lifts trained, each lift counted once
  (two names of one lift, e.g. "Bench Press" and "Bankdrücken", count as the better of the two).
- Without sex or bodyweight in the profile every standard lift is Unranked and the screen links to the profile.

## Tiers (`ranks.tier.changed` → `tier`)
`unranked`, `bronze`, `silver`, `gold`, `platinum`, `diamond`, `master`, `grandmaster` (in this order; `up` compares
the order). Emblems are original SVGs: dashed ring (Unranked), shield with 1–3 chevrons (Bronze–Gold), gem in a
hexagon (Platinum, Diamond with rays), star in a hexagon (Master, Grandmaster with a crown). Colours: tokens
`--fq-tier-<id>` in `css/tokens.css`.

## Calculation
- 1RM of a set = Epley: `kg × (1 + reps / 30)`, a single = the weight. Only sets with weight > 0 and reps ≥ 1.
- Ratio of a set = its 1RM ÷ bodyweight on the day of the set (`ctx.profile.bodyweightOn(date)`); the set with the
  best ratio sets the tier. The target for the next tier uses the latest bodyweight.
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

Rough guide values in the spirit of common beginner → elite strength tables (no age adjustment); tune in
`standards.js` only together with this table.

## Name matching (`matchStandard`)
Lower case, `ß → ss`, accents removed and `ä/ae → a`, `ö/oe → o`, `ü/ue → u` (both sides), punctuation ignored,
filler words dropped (barbell, Langhantel, LH, mit, with, am, flat, standing …). Then exact alias match (German and
English, e.g. Bankdrücken, Flachbankdrücken, Kniebeuge(n), Kreuzheben, Schulterdrücken, Langhantelrudern,
Schrägbankdrücken, Beinpresse, Hüftstoß), else up to 1 typo (5–8 letters) or 2 (9+), only if one lift is closest.
Variants with other equipment ("Dumbbell Bench Press", "KH Bankdrücken", "Kabelrudern", SZ bar, Smith machine) deliberately
match nothing: a name with such a word is rejected before the typo tolerance. "LH Rudern" only matches exactly.

## Data and no double counting
- `fq:d:ranks:ledger` (device-only): one entry per set slot `workoutId|exerciseId|setIndex` – re-checking a set
  replaces it, unchecking removes it, discarding/deleting a workout removes all its sets. `fq:d:ranks:tiers`
  (device-only): the tiers already announced.
- History from before this module (and workouts brought in by a backup import): on `app.ready`, training's
  `reconcile()` sends `training.set.logged` once per set of every finished workout it has not announced on this
  device, with the extra fields `date` (workout day) and `backfill: true` (contract allows extra fields); workouts
  that disappeared without an event (import) get `training.workout.deleted`. Its list: `fq:d:training:announced`
  (device-only). Backfilled changes are announced but never animated.
- Old gamification data (`fq:*:gamification:*`) is left untouched and ignored; `gamification` stays a storage module
  so old backups still import.
