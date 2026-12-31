# Handoff

**From:** QA (R2-T17 verify, 2026-12-31) → **To:** DevOps, for R2-T18 ship

- Branch `platform-redesign` (not pushed), at the commit after `5a6f2d0`, the merge of `main` (workspace image cleanup). Release 2 ships in one merge into `main` once the user approves the screenshots.
- **Verify passed, no blockers:** `.10x/reviews/2026-12-31-platform-upgrade-r2-qa-report.md` and `-security-review.md`. 228 tests, typecheck, clean build, contrast and `npm audit --omit=dev` (0) pass. The board's six keyboard moves showed live in a second tab, and the board is back as it started.
- **Screenshots for the user:** two before/after contact sheets in the session scratchpad (`shots-r2/sheet-desktop.png`, `shots-r2/sheet-phone.png`). Kept out of the repository: the admin pages show real accounts.
- **T18 ship:**
  1. The user approves the preview.
  2. Merge `platform-redesign` into `main` with `--no-ff`, no pull request.
  3. Ask before pushing: a push deploys production.
  4. After the deploy, check production: sign-in redirect, a note, the board, the timeline, the graph, members and the site admin pages, at both widths.
  5. Rollback: revert the merge commit. Release 2 has no database change.
- **Ask the user at T18:** whether to bring in `ed3c9c1` from `refs/heads/claude/quizzical-panini-61327f` (the CI branch's production-check notes, `.10x/decisions/devops/ci.md` only). It wasn't merged at T17.
- **By hand, for the user (the test tools can't):** pointer drags on the board (into an empty column too) and on the timeline; two people typing (cursor labels in the new colours) and an image upload's toast; a real Google sign-in round trip; Waiting for approval with an unapproved account; `error.tsx`; a workspace with no notes; member role change and removal with a second account; site admin focus after a real delete or revoke (live data, only with the user's go-ahead). The graph's folder hues are gone (spec): mention it.
- **Kit follow-up for `@emilirgi/ui`, the user's call:** a focus ring in `listItemStyles` (MindMap adds it in `globals.css`), and a `relative` scroll box in `DataTable` (MindMap wraps the actions header).
- **Left for later, outside release 2:** an open linked graph doesn't redraw when this tab adds or removes a link. The inspector's width could be kept in a cookie.
- Preview: `.claude/launch.json` (untracked) has `mindmap-check`, `next start` on port 3001. Run `rm -rf .next && npx next build` first, and restart `next start` after a build. Test board: To do (0) with Weekly plan, Doing (1000) with Reading list.
- In the browser: a background pane tab gets no animation frames, so a reloaded page can stay on its loading fallback; navigate afresh instead. Take each click's element reference from a search in an earlier step.

## Earlier: R2-T16 clean-up gates (SDE, 2026-12-31)
- Every screen is on the kit. The board is `src/components/board/` and `src/components/kanban/`, the timeline `src/components/timeline/TimelineView.tsx`, site admin `src/components/admin/`, members `src/components/members/`. Details: `decisions/sde/platform-upgrade.md`.
- Use icons only from `src/components/icons.ts` and role words only from `src/lib/labels.ts`.

## Earlier: release 1 and follow-ups live (2026-12-31)

- **Live on production** (merged into `main` without pull requests, as the user asked; one merge commit per branch so each can be reverted alone):
  - Release 1: Next 16.5.3, React 19.3.1, Tailwind 4.3.5, `@supabase/ssr` 0.12.7; the proxy now runs (ADR-005).
  - Editor library advisories fixed.
  - ADR-006: edits made right before leaving a page are kept.
  - ADR-007: images go through `/api/images/...` and signed URLs.
- **Migration 000014 applied** (bucket private, no SVG), recorded in the migration history.
- **Production check:**
  - Done: signed-out redirect to `/login?next=…`, image route (401 signed out, signed URL signed in, before and after 000014), Kanban, Timeline and Graph.
  - Left to the user: sign out and in, and come back to the page asked for.
- **To re-check after 04:50 UTC (11:50 local):** the two test images' bare public storage URLs, which the storage CDN still served from cache right after 000014. Expect 400. URLs and what to do otherwise: `decisions/devops/private-images.md`.
- **Rollback:**
  - Revert the merge commit of the branch at fault.
  - For `private-images`, first `update storage.buckets set public = true where id = 'workspaces';`.
- Test workspace `c6c70775…` stays for the release 2 comparisons. Two test images stay in storage under it (R1-T6 QA report, and `decisions/qa/private-images.md`); delete them with the workspace, with permission.
- The local branches `platform-upgrade`, `editor-deps`, `leave-flush-fix` and `private-images` are merged and can be deleted.
- Next: release 2 (redesign on `@emilirgi/ui`) on branch `platform-redesign`, starting at R2-T1. Plan: `decisions/engineering-manager/platform-upgrade.md`.

## Earlier: `yjs-sync` delivered (2026-12-30)

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` (includes the redesign) → 3 `data-layer` → 4 `files-page`.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
