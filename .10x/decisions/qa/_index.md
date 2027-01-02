# QA: index
- [DISCOVERED 2026-11-24] There were no tests, and the history is heavy on "fix"/"hotfix". Vitest since yjs-sync (2026-12-30); still no CI.
- Done: [yjs-sync](yjs-sync.md) (53 tests; manual checks passed 2026-12-30; leaving a page after another tab saved can lose an edit, found 2026-12-31)
- Active: [platform-upgrade](platform-upgrade.md) (release 1 verified 2026-12-31; release 2 verified 2026-12-31 (R2-T17): 228 tests, board pass by keyboard in two tabs, screenshots at both widths; pointer drags and typing checks left for the user)
- Active: [leave-flush-fix](leave-flush-fix.md) (R1-T6 reproduction passes; 93 tests)
- Active: [private-images](private-images.md) (upload, reload, browser cache, signed-out 401, old link, second tab and SVG refusal pass; 134 tests)
- Active: [data-layer](data-layer.md) (DL-T31: the cut-over rehearsal passed all 11 steps on live's export, 2027-01-02, and again on the pre-expand backup in DL-T32; QA proper is DL-T33)
