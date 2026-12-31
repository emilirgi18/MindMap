# QA: index
- [DISCOVERED 2026-11-24] There were no tests, and the history is heavy on "fix"/"hotfix". Vitest since yjs-sync (2026-12-30); still no CI.
- Done: [yjs-sync](yjs-sync.md) (53 tests; manual checks passed 2026-12-30; leaving a page after another tab saved can lose an edit, found 2026-12-31)
- Active: [platform-upgrade](platform-upgrade.md) (71 tests; release 1 verified 2026-12-31: screens match the baseline; a pre-existing yjs-sync edit-loss bug found)
- Active: [leave-flush-fix](leave-flush-fix.md) (R1-T6 reproduction passes; 93 tests)
- Active: [private-images](private-images.md) (upload, reload, browser cache, signed-out 401, old link, second tab and SVG refusal pass; 134 tests)
