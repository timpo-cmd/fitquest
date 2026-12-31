# FitQuest backlog

Decided with the owner on 2026-12-20/21. Build these in their own sessions (mode "Planung", then "Feature bauen").

## Wanted (functional, not design)
17. Photo analysis online: server built 2026-12-28 with **Netlify AI Gateway** (Claude Sonnet 5.5 on the free plan; owner agreed).
    - Trial deploy, the same 5 photos against the PC analysis: drink and bar equal, pasta equal, burger plate -9 %, pizza -23 %;
      3-11 s and 0.5-1 credit per photo. Haiku 5.5 is 10 times cheaper but was 27-44 % over on the pizza.
    - From the PC (`netlify dev`) the gateway refuses the free plan (403 free_direct_disabled); only deployed functions work.
    Earlier search, before the gateway was known:
    Owner rules: never pay (no card, no paid plan); photos must not be used for training or kept longer than needed.
    - Claude API: no free tier (min. 5 USD with a card); API credits only in Max/Ultra/Team, the owner has Pro.
    - Gemini free tier: rejected, too unsure whether the photos are used for training.
    - Cloudflare Workers AI (free, no training, no retention), test 2026-12-28 with 5 photos against the PC analysis:
      Llama 4 Scout off by more than 25 % kcal on 2 of 5 (burger plate -32 %, protein bar +56 %); Mistral Small 3.1
      off on 2 of 5 (burger plate -31 %, pizza -42 % and called it a pepperoni pizza). Packaged products and pasta
      were close. Clearly worse, so not used.
    - On the device / home Wi-Fi only: not possible (no model for phones; an https page cannot call the PC by http).

## Netlify credits (Free plan: 300 per month, hard limit, never charged; when used up all sites pause until the next month)
- **Every production deploy costs 15 credits** (= 20 deploys a month). Collect changes, deploy rarely. Deploy previews cost 0.
- **Setting up sync costs one deploy (15)**: set SYNC_ACCESS_HASH before the deploy, a change of it counts only after a deploy.
  Changing the sync code later in the app costs nothing (no deploy).
- Sync (measured 2026-12-22 with the probe, 3 devices): a training day ≈ 13 requests ≈ 0.02 credits, a month ≈ 390 requests
  ≈ 0.5 credits (mostly function time). Rejected requests are assumed to cost too: the app never retries after 401 or 413.
- Production must be public: Project configuration → General → Visitor access → Project visibility → Public.

## Done
14. Sync between own devices (2026-12-22): optional, end-to-end encrypted, own Netlify site (Function + Blobs in Frankfurt).
    Set-up and code change: README "Sync"; rules: docs/CONTRACT.md §4. Not live yet: deploy together with the owner.
16. Backup reminder (2026-12-21): quiet card on the start pages, "Last backup" in Settings; rules in docs/CONTRACT.md 3.1. An export
    counts only after "Yes, saved", because no browser tells whether the file was really stored. Chrome refuses to share `.json`
    files (its `canShare` still says yes), so Android normally gets a download; iPhones use the share menu.
10. Rank card (2026-12-21): "Share rank card" in the Ranks tab, PNG 1080 × 1350 made on the device; docs/ranks.md "Rank card".
11. Weight trend and forecast (2026-12-21): card "Weight trend" in the profile, optional goal weight; rules in docs/profile.md.
12. Saved meals (2026-12-21): "Save as meal" below a meal, tab "Meals" and "+ Add" log it with one tap; "Undo" stands in the list
    right below it (no floating button, so it covers nothing). A second tap within 0.6 s counts as a double tap.
    Weekly overview (2026-12-21): `#/nutrition/week/<Monday>`; the average counts finished days with entries only.
    Goals of earlier days are not stored, therefore "Current goal". Writes are all or nothing since then (`transaction`).
1. Exercise detail page (2026-12-21): `#/progress/<exercise key>`, opened from the Ranks tab and from a finished workout; chart
   (score / est. 1RM), best sets, rank-ups, all sets. "Back" returns to where it was opened from (`ctx.back`).
9. Rank history (2026-12-21): calculated from the logged sets with the bodyweight of their day, nothing extra is stored.
6. Muscle balance (2026-12-21): card below the muscle map, `js/modules/ranks/balance.js`; rules in docs/ranks.md.
18. Muscle figures on demand (2026-12-21): one file per figure, loaded when the Ranks tab opens. Start 535 → 316 KB.
    Updates since then: always one complete version from the cache (`sw.js`), looked for at most hourly in the foreground
    (`js/core/update.js`), never reloads the page. Raise `CACHE_VERSION` with every change.
2. Post-workout summary (2026-12-21): `#/training/finished/<id>` after "Finish workout", `#/training/summary/<id>` from the
   history. Calculated from the sets, nothing stored. Strength records are now calculated in one place (`strengthRecords`).
3. Next-set suggestion (2026-12-21): `js/modules/training/suggest.js`, optional rep range in the plan ("Reps up to").
   Rules: docs/CONTRACT.md 3c.
4. Exercise library with search (2026-12-21): `js/core/exercises.js`, picker in the plan editor; own exercises allowed (no rank).
5. More ranked lifts (2026-12-21): pull-ups/dips with added weight, dumbbell bench press, curls, leg curl. Dumbbells are logged
   **per dumbbell**; old names keep their text and share the history of the library exercise.
13. Git (2026-12-21), local only.

## Decided against
- German UI: the app stays in English on purpose.
- Rest timer as a ring, plate calculator, warm-up sets.
- Ready-made training plans (PPL, 5×5), RPE per set, CSV import from other apps.

## Design rules (owner)
- Gamification only for real strength gains (heavier sets), never for usage (no XP, streaks, set counters).
- Look: calm dark graphite, one orange accent, no neon or glow; Liftoff-like in spirit, not a copy. Design is done: do not restyle.
