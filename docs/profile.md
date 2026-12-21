# Profile, first start and nutrition goals

Everything stays on the device (`localStorage`); nothing here makes a network request.

## First start
Until the profile is complete, every route leads to `#/profile/setup`: name (optional), sex, age **or** birth date,
height, weight (kg or lb, per Settings), activity, cut / maintain / bulk, weekly pace. "Save and start" writes the
bodyweight (`source: onboarding`) and the profile (`completedAt`), nutrition computes the daily goals, and the app
opens Nutrition. Nothing is written while a field is missing or out of range.

## Editing (Settings → Profile & goals)
- **Your details:** goals are recalculated when sex, height, age/birth date, activity, goal or pace change.
  Changing only the name keeps goals you edited by hand.
- **Bodyweight:** one entry per day. A new weight never changes goals by itself; from 0.5 kg difference to the weight
  used last, "Recalculate with new weight" is offered. The last remaining entry cannot be removed.
- **Recalculate goals** (also "Recalculate" in Nutrition → Goals) replaces hand-made goals.

- **Goal weight** (optional, kg or lb): only for the forecast. It never changes calories or macros. Empty = no forecast.

## Weight trend (`js/modules/profile/trend.js`)
- **Chart:** single weigh-ins as points, the trend as a line; 1 month, 3 months or all, counted back from the latest
  weigh-in. Shared chart: `js/core/chart.js` (also the exercise detail page).
- **Trend** = average of all weigh-ins of the last 7 **calendar** days up to that day. Days without one are not filled in.
  Where more than 14 days lie between two weigh-ins, the line is dashed.
- **Pace** = straight line of best fit through the weigh-ins of the last 4 weeks up to the latest one. It needs 5 weigh-ins
  over at least 14 days, or 4 over at least 21 days (weekly weighing).
- **Forecast** = trend + pace until the goal weight: early (1–10) / mid (11–20) / late month up to 3 months ahead, after that
  only the month (with the year if it is another one).
- **No date**, but a neutral sentence instead: latest weigh-in older than 14 days ("Log your weight to update the forecast",
  the chart stays) · too few weigh-ins · goal reached (trend within 0.5 kg) or already passed (below it with "Cut", above it with
  "Bulk") · less than 0.1 kg per week · trend away from the goal · more than 365 days away · goal weight with a BMI below 18.5 ·
  under 18 years.
- Neutral on purpose: no praise, no blame, no colours for good or bad.
- **lb:** stored in kg to 0.01, so 171 lb are 171 lb again after reload, export and import. Entries from before 2026-12-21 were
  rounded to 0.1 kg and are left as they are.

## Backup
Goal weight is part of the profile. Importing a backup replaces the whole profile (the dialog says so); a backup from before the
goal weight existed therefore leaves it empty.

## Formulas (`js/modules/nutrition/logic.js`, `calcGoals`)
- BMR (Mifflin-St Jeor) = 10·kg + 6.25·cm − 5·age + 5 (male) / −161 (female)
- calories = BMR × activity (1.2 / 1.375 / 1.55 / 1.725 / 1.9) ∓ pace × 1100 kcal (cut / bulk), rounded to 10,
  at least 1500 (male) / 1200 (female). Under 18 a cut is calculated like maintain.
- protein = cut 2.0, maintain 1.6, bulk 1.8 g per kg, at most 40 % of calories
- fat = 25 % of calories (cut, bulk), 30 % (maintain); carbs = the rest

Estimates, not medical advice.

## How the parts talk
`profile.updated` → nutrition (`tracker.goalsFromProfile`) → `nutrition.goals.updated` with `source: 'profile'` → profile
remembers the result and the weight used (`fq:d:profile:targets`). Nutrition notices relevant changes by comparing the
profile fields with `fq:d:nutrition:goalsBasis`; the profile screen asks for a recalculation by changing
`goalsRequestedAt` in the profile doc.
