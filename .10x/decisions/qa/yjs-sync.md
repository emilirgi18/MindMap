# QA: yjs-sync (2026-12-30)
Report: `.10x/reviews/2026-12-30-yjs-sync-qa-report.md`.

- **Strategy:** test the units against in-memory doubles (`TransportHub`, `FakeDocServer` in `src/lib/collab/testing.ts`), and run `DocStore` and the policy loader as contract tests on SQLite. The same fixture (`src/server/db/testing.ts`) is meant for Postgres and MySQL in CI (`data-layer`).
- **Gates:** `npm test` (53 passed), `tsc` clean, `next build` passes. No lint config.
- **Bugs found and fixed:** 5 (commit `4107f67`).
- **Release condition:** the manual two-tab checklist in the report, once 000012 and `DATABASE_URL` are in place.
- **Regression watch:** the title, board, timeline and folder updates from the browser after 000013 (the column grants).
