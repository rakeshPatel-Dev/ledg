# Custom month / budget cycle

**Goal.** Let each user choose which day of the month their "month" starts on
(default 1). Every calendar-month boundary in the app — dashboard totals,
insights, budgets, the spaces page, monthly labels — follows that cycle instead
of the literal 1st.

**Status:** implemented. Migration `0005`, cycle helpers in `@ledg/shared`,
`monthStartDay` on `/me/profile`, and the Settings → Monthly cycle picker.
Remaining: run the DB-backed test suite in CI (no local Postgres here); the pure
cycle tests pass.

## Decisions

- **Scope:** app-wide per user. One `monthStartDay` on `users`. No per-space
  override (would need a `spaces` column and shared-space precedence rules).
- **Range:** 1–31, clamped to the month's real last day when the chosen day does
  not exist (`31` in February → `28`/`29`). Non-drifting: each month clamps
  independently, so day 31 gives 31 → 31 → 28 (Feb) → 31. Choosing `31`
  therefore _is_ "last day of month".
- **Where it is set:** Settings → Monthly cycle (a sheet, like the theme/motion
  pickers).
- **Cycle length** varies 27–31 days, exactly like calendar months. The timeline
  is fully tiled: every date belongs to exactly one cycle, no gaps or overlaps.

## Out of scope

- Cycle-aware trend buckets for the **year**/**all** charts (they use `YYYY-MM`
  buckets; with a custom start day the bars won't align to cycles — coarse view,
  low impact).
- A cycle-based "year" period — stays a calendar year.
- Per-space cycles.

## Shape

- The cycle maths lives once in `@ledg/shared` (`client/src/shared/utils`, synced
  to the server) and is used by both sides:
  - `clampToMonth(y, m, day)` — clamp a start day to a month's length.
  - `cycleStartFor({y,m,d}, startDay)` — start of the cycle containing a day.
  - `cycleStartForOffset({y,m,d}, startDay, n)` — walk `n` cycles back.
  - `nextCycleStartFor(...)` — start of the following cycle.
- Server period math (`analytics/service.ts`) replaces `firstOfZonedMonth` with
  the cycle helpers, still building boundaries through `zonedBoundary` (fixed
  Asia/Kathmandu app timezone).
- The setting rides on `/me/profile` (`getProfile` / `updateProfile`); changing it
  invalidates the per-user dashboard cache.

## Files

Server: `db/schema.ts` (+ migration), `domains/users/{repository,service,validator}.ts`,
`domains/analytics/{service,controller,cache}.ts`, `shared/{types,schemas,utils}`.

Client: `shared/utils`, `lib/{api,queries,cycle}.ts`,
`pages/{settings,dashboard,analytics,space-detail,spaces}.tsx`.

Tests: `domains/analytics/period.test.ts` (cycle boundaries incl. Feb clamp) and
`shared/utils` pure-function coverage.
