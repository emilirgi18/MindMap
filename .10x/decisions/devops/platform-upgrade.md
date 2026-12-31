# DevOps: platform-upgrade

## Release 1 (R1-T7, 2026-12-31)
- Merged into `main` without a pull request (user: "Dont use PR, just merge"), with the follow-ups `editor-deps`, `leave-flush-fix` and `private-images`, one merge commit each. Production checked: sign-in redirect, image route, Kanban, Timeline and Graph.

## Release 2 shipped (R2-T18, 2026-12-31)
- The user approved the screenshots and said "Yes, ship it". `platform-redesign` was merged into `main` with `--no-ff` as `577a57e`, no pull request.
- `ed3c9c1` (the CI branch's notes) was already on `main`: another session merged and pushed it at 12:29 UTC (`71c2d77`, `041940a`), just before this merge.
- Before the push: 228 tests and the typecheck passed on `main`. `main`'s code is the tree R2-T17 verified, including its clean build; only `.10x/decisions/devops/ci.md` differs.
- Pushed `041940a..577a57e` at 12:31 UTC.
  - CI run [52965051112](https://github.com/emilirgi18/MindMap/actions/runs/52965051112) passed in 60 s.
  - The Vercel Production deployment for `577a57e` reported success at 12:31:49 UTC, 42 s after the push.
- **Production check, signed out** (fresh headless browser):
  - `/login` gives 200 and renders release 2's page (Parchment background, Newsreader heading, "Continue with Google") at 1440 and 390, with no console errors.
  - `/`, `/workspace/…` and `/admin/users` give 307 to `/login?next=…`; `/pending` goes to `/login`.
  - The image route gives 401 on a well-formed path and 404 on a malformed one.
- **Production check, signed in** (the pane's session, test workspace, view only):
  - At 1440: the board, the note (says "Saved"), the timeline, the graph and members render.
  - At 390: the board and the note, with no sideways page scroll.
  - No console errors.
  - Not checked: the site admin pages. The pane's account isn't production's site admin, so `/admin` sends it home, as designed.
- **Rollback:** `git revert -m 1 577a57e` on `main` and push. Release 2 has no database change.
