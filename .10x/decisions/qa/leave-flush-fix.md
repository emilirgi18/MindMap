# QA: leave-flush-fix (2026-12-31)
- Gates: `npm test` 93 passed, `npm run typecheck` clean, `next build` passes.
- **The R1-T6 reproduction now passes** (production build, Ideas test note, two pane tabs).
  - Tab B typed and saved (version 27). Tab A, loaded at version 26, had B's text through the relay; it typed and navigated away at once.
  - A's edit was stored with one save (version 28), and both the document and the body hold both edits. No server errors.
  - The first run, before the double-leave fix, also stored the edit but took two saves (see `decisions/sde/leave-flush-fix.md`).
- The note is back to its original text (version 29).
- Not reproduced by hand: leaving while a save is in flight (the timing can't be hit reliably with the pane), and a leaving save missing stored edits (needs the relay to fail). Both are covered by unit tests against the server's real rules.
