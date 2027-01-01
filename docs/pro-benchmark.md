# Pro Benchmark: method, data and limits

The page `#/progress/pro-benchmark` shows where a user's best squat, bench press and deadlift stand against published results of
all powerlifting competitors and of elite lifters. It gives no rank, score or reward, and it is a reference, not a training target.

Code: `js/modules/ranks/pro-benchmark.js` (calculation, no DOM), `pro-data.js` (generated data), `scripts/build-pro-data.mjs`
(data preparation). Not affiliated with the IPF.

## Data sources

| | |
|---|---|
| Source | [OpenPowerlifting, OpenIPF data](https://openpowerlifting.gitlab.io/opl-csv/bulk-csv.html) |
| Licence | Public domain ([statement](https://openpowerlifting.gitlab.io/opl-csv/)); attribution suggested |
| Version used | 2026-12-26, revision a3d94123 |
| Downloaded | 2026-12-31 |
| Period | meets from 2022-01-01; latest qualifying one 2026-12-19 (all competitors), 2026-11-21 (elite) |

Attribution: This page uses data from the OpenPowerlifting project, https://www.openpowerlifting.org.

The app ships counts per value and group only. No athlete names and no single results are included.

## Rebuild

```
mkdir data/raw/opl        # data/raw/ is not committed
# OpenIPF: https://openpowerlifting.gitlab.io/opl-csv/files/openipf-latest.zip  -> data/raw/opl, unpack with: tar -xf
node scripts/build-pro-data.mjs data/raw/opl/openipf-<date>-<rev>/openipf-<date>-<rev>.csv
npm test
```

The script prints the rows dropped per filter and the size of every group. OpenIPF is republished often, so a later download gives
other numbers: update the table above, the counts below and the group sizes in `tests/pro-data-build.test.mjs`. `pro-data.js` may
have at most 80 KB (test); this version has 58.6 KB.

## Filters

**Powerlifting, elite.** `Federation` = IPF (the host of the meet), `Event` = SBD, `Equipment` = Raw, `Division` = Open, `Place` a
positive integer (no disqualified or guest lifters), `Sanctioned` not "No", `Sex` M or F, bodyweight and all three best lifts
above 0, `Date` from 2022-01-01. One result per lifter: the **most recent** qualifying meet, all three lifts from it (two results
on one day: the higher total). Taking each lifter's best meet would push the medians up. If more than 2 of the 16 groups had fewer
than 20 lifters, all groups would start at 2018-01-01; this was not needed.

Rows of 1,558,702 dropped by the first filter they fail: federation 1,501,277; event 18,165; equipment 26,451; division 7,825;
place 150; values 1; date 2,377.

| Group (kg) | n | Group (kg) | n |
|---|---|---|---|
| Men up to 59 | 58 | Women up to 47 | 50 |
| up to 66 | 83 | up to 52 | 80 |
| up to 74 | 108 | up to 57 | 109 |
| up to 83 | 165 | up to 63 | 107 |
| up to 93 | 162 | up to 69 | 115 |
| up to 105 | 145 | up to 76 | 100 |
| up to 120 | 109 | up to 84 | 61 |
| over 120 | 66 | over 84 | 57 |

Together 1,575 lifters.

**Powerlifting, all competitors.** The same filters without `Federation` and `Division`: every federation in the file, every age
group and division, the elite lifters included. OpenIPF holds only the IPF and its member federations (`ParentFederation` is IPF in
every row), so lifters of other federations are not in it. Always from 2022-01-01. One result per lifter as above. The lifts are
rounded to 2.5 kg in the histograms, halves up, which keeps the file small; the user's number is not rounded.

Rows dropped by the first filter they fail: event 401,309; equipment 511,903; place 28,253; sanctioned 238; sex 5; values 742;
date 335,946.

| Group (kg) | n | Group (kg) | n |
|---|---|---|---|
| Men up to 59 | 3,060 | Women up to 47 | 1,281 |
| up to 66 | 5,773 | up to 52 | 2,516 |
| up to 74 | 11,722 | up to 57 | 4,481 |
| up to 83 | 16,962 | up to 63 | 6,426 |
| up to 93 | 17,438 | up to 69 | 6,504 |
| up to 105 | 12,385 | up to 76 | 5,378 |
| up to 120 | 6,122 | up to 84 | 3,593 |
| over 120 | 2,999 | over 84 | 3,911 |

Together 110,551 lifters.

## Method

- **The user's lift** is the best estimated one-rep max (1RM) per lift, with the same Epley formula as the Ranks tab:
  weight × (1 + reps / 30); a single is the weight itself. The best set of at most 10 reps counts if its estimate reaches at least
  90 % of the highest one; otherwise the highest one counts and is labelled "rough". So 125 kg × 3 (137.5) is used, not 100 kg × 12
  (140), and the number can be slightly lower than in the Ranks tab. The 90 % are our own choice, not a published value. 1 rep is labelled "measured", 2 to 10 "estimated", more "rough".
  Variants with their own strength standard (front squat, dumbbell bench ...) do not count.
- **Group:** sex and the bodyweight **on the day of the set**, upper limit inclusive. A group with fewer than 20 lifters gives
  no comparison.
- **Two powerlifting groups:** "Where you stand" shows the percentile in both. "At a glance" (weakest lift) always uses the elite
  median, whichever group is chosen below it.
- **Share over time:** per lift the best set of each calendar month with at most 10 reps, as a percentage of the elite median. All
  months are set against the group of **today's** bodyweight, so a change of class shows no jump without a change of strength; the
  latest point can therefore differ from "At a glance", which uses the bodyweight on the day of the set. The chart appears from two
  months with such a set on, and not for typed or example numbers.
- **Percentile:** 100 × (below + 0.5 × equal) / n. Below 1 and above 99 the page says "almost everyone" ("< 1 %", "> 99 %").
  Ties matter at round weights: 220 kg in the squat (men up to 83 kg) is above 79.4 % of all competitors, 2.7 % lifted exactly
  220 kg, so the page shows 80.7 %.
- **Quantiles** (p10, p25, median, p75, p90): linear interpolation between order statistics (type 7).
- **95 % interval of the median:** the order statistics at ranks floor(n/2 − 0.98√n) and ceil(1 + n/2 + 0.98√n). It describes how
  firmly the median is known if the pool is seen as a sample, not how far lifters differ (that is p10 to p90).
- Rounding happens in the output only (1 decimal).

## Limits

- A gym estimate is set against a judged competition lift (squat depth, pause on the bench, referees). The user's number is
  likely to be flattering.
- Competitors are people who enter meets, not average gym-goers; all ages are included (juniors to masters). Beginners land low in
  this group too: a squat of 100 kg × 5 is above 3.5 % of the men up to 83 kg.
- The competitor group holds lifters of the IPF and its members only, and it includes the elite lifters.
- "Raw" allows knee sleeves and a belt.
- The user's all-time best is compared with each lifter's one most recent meet day.
- Elite powerlifters in this pool compete at IPF-hosted meets; they are not salaried professionals.
- The groups control for sex and bodyweight, not for age or training years.
- Recreational lifters often land below the 10th percentile of the elite. That is what this pool is, not an error.
- All statistics are descriptive. Nothing here predicts performance or injury.

## Checks

- `tests/pro-benchmark.test.mjs`: calculation with normal, missing and extreme input.
- `tests/pro-data-build.test.mjs`: filters, one result per lifter, groups, and the shape and plausibility of the shipped data.
- On 2026-12-31 every shipped count was recomputed from the raw files with separate C#/PowerShell code that shares nothing with the
  build script: 48 elite histograms (1,888 values) and 48 competitor histograms (4,059 values). No difference. The code is not in
  the repository.
- Both calculations use the filters described above, so this check finds errors in the code, not in the choice of filters.
