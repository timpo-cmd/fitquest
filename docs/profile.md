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
