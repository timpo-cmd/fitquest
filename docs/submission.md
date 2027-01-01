# Project description: FitQuest Pro Benchmark

Text for the AQX Sports Analytics Data Bowl 5.0. Every number is taken from `js/modules/ranks/pro-data.js` and
[pro-benchmark.md](pro-benchmark.md).

## Short description

How strong are your squat, bench press and deadlift, compared with whom? FitQuest puts them next to 110,551 powerlifting
competitors and 1,575 elite lifters, with sample sizes, sources and limits on screen.

## The problem

Strength standards on the internet rarely say who they were measured on. An athlete who asks "how strong is my squat?" gets a
label, not a population, a sample size or a source. And comparing three lifts in kilos says nothing about which one is behind,
because the three have different typical values.

## What it does

- **Shows where you stand in two groups:** all competitors and the elite, same sex and bodyweight group. One group alone misleads:
  the built-in example (80 kg man, squat 200 kg × 3, bench 140 × 3, deadlift 240 × 3) is stronger than 80.7 / 91.2 / 89.7 % of all
  competitors, but only 15.2 / 35.8 / 27.9 % of the elite.
- **Finds the lagging lift.** Each lift is expressed as a share of the median elite lifter, which makes the three comparable. If
  they differ, the page names the weakest and says how much estimated 1RM would close the difference. If they are within 5
  percentage points, or rest on sets too long to estimate from, it says so instead of picking one.
- **Shows the trend:** the share of the elite median month by month, per lift, from the training log.
- **Shows the distribution, not just a number:** 10th to 90th percentile, middle half, median with a 95 % interval, next mark.
- **Works without a training log:** "Try other numbers" compares typed or example numbers, clearly labelled, and saves nothing.

## Method

- The value per lift is the best estimated one-rep max (Epley: weight × (1 + reps / 30); a single is the weight itself). A set of at
  most 10 reps is preferred if it reaches 90 % of the highest estimate. 1 rep is labelled measured, 2 to 10 estimated, more rough.
- Group: sex and bodyweight on the day of the set; for the trend, today's bodyweight for all months, so that a new class makes no jump.
- Percentile = 100 × (below + half of equal) / n. Quantiles by linear interpolation (type 7). 95 % interval of the median from
  order statistics (distribution-free, normal approximation).
- One result per lifter, the most recent meet, not the best one, so that the medians are not pushed up.
- Groups with fewer than 20 people give no comparison.
- The reference counts were recomputed from the raw file with separate code, without differences.

## Data

**OpenPowerlifting, OpenIPF data** (public domain), version 2026-12-26, revision a3d94123: raw, full-meet results since 2022-01-01.
This page uses data from the OpenPowerlifting project, https://www.openpowerlifting.org.

- All competitors: 110,551 lifters, every age group and division, meets of the IPF and its member federations only.
- Elite: 1,575 lifters, Open division of meets hosted by the IPF.

The app ships counts per value and group only: no athlete names, no single results.

## Limitations

- A gym estimate is compared with a judged competition lift (squat depth, paused bench), so it is likely to flatter you.
- Competitors are people who enter meets, not average gym-goers. Beginners land low in both groups.
- Raw powerlifting allows knee sleeves and a belt.
- Your all-time best is compared with each lifter's one most recent meet.
- Neither group controls for age or training years.
- The 90 % rule and the 5-point margin for "balanced" are our own choices, not published values.
- Everything is descriptive. Nothing predicts performance or injury, and the numbers are not a training target.
- Tested in desktop Chrome at phone and desktop widths; not on a real phone, Firefox, Safari or with a screen reader.

## How it was built

Vanilla JavaScript PWA, no build step, no runtime dependencies for this feature. A small Node script turns the public file into
about 59 KB of counts; all comparisons run in the browser, offline. Automated tests with Node's test runner.

**AI assistance:** code, tests, data preparation and text were all written with Claude Code, an AI coding assistant.

**What existed before:** FitQuest, a fitness log with nutrition goals and strength ranks. The Pro Benchmark was added to it: data
preparation, statistics, page, tests and documentation.

## Try it

- Live: https://fitquest-timo7.netlify.app
- Source: https://github.com/timpo-cmd/fitquest
- Local: `node serve.js`, open http://localhost:8080
- Fill in the short profile (it stays on your device), then **Ranks → Open Pro Benchmark → See an example**. With lifts already
  logged, open "Try other numbers" → "Use example numbers".
