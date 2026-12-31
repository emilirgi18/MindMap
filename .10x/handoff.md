# Handoff

**From:** SDE (R2-T16 clean-up gates, 2026-12-31) → **To:** QA, for R2-T17 verify

- Branch `platform-redesign` (not pushed). Release 2 ships in one merge after the user approves a preview at T18.
- **Done:** R2-T1 kit foundation, R2-T2 shell, R2-T3 and R2-T4 notes tree, R2-T5 search palette, R2-T6 note screen, R2-T7 note panels, R2-T8 pilot review (approved as it is), R2-T9 and R2-T10 board, R2-T11 timeline, R2-T12 graph, R2-T13 members and invites, R2-T14 site admin, R2-T15 sign-in pages, dialogs and loading, R2-T16 clean-up gates. Details: `decisions/sde/platform-upgrade.md`.
- **The board is done:** `src/components/board/` (the generic `Board`, its moves, `dragHold`, `useFocusLater`) and `src/components/kanban/` (`KanbanView`, `ColumnDialogs`). Column colours are dropped (the user's choice); `kanban_columns.color` is left as stored.
- **The timeline is done:** `src/components/timeline/TimelineView.tsx` on the kit's `ListView`. dnd-kit is gone from the project.
- **For T17:** by hand, a pointer drag on the board (into an empty column too) and on the timeline: the browser tool's mouse can't drive native drag and drop. Also the empty board. Focus after deleting a column is checked (R2-T11).
- **S-R2-1 is fixed and live** (merged into `main` as `a117767`, 2026-12-31) and merged into this branch (`c0baa3b`), with CI.
- **State between tasks:** every screen is on the kit: the shell, notes tree, search palette, note screen, board, timeline, graph, members, site admin, sign-in, waiting for approval, invite, not found and error pages. The v3 palette block stays until T16.
- **Next:** T17 verify: tests, `tsc`, build, the board test pass, two-tab checks, and screenshots of every screen at 1440 and 375 for the user on the preview. Bring in `ed3c9c1` from `claude/quizzical-panini-61327f` first. The gates are clean (T16): see the sde notes for what each grep skips. A kit follow-up for `@emilirgi/ui`: a focus ring in `listItemStyles` (MindMap adds it in `globals.css` for now).
- **Site admin is done:** `src/components/admin/` (kit `DataTable` in client components, `AdminHeader` tabs, `AdminShell`). In a kit table, focus a control through its cell (`focusAfterRemoving`), and anchor any `sr-only` text inside a cell (`actionsHeader`). Known and not new: a deleted workspace's images stay in storage.
- **Members are done:** `src/components/members/` (kit `MemberList` through `changeMember`; invite links on kit parts). `useFocusLater` now lives in `src/components/`. For T17: check a role change, a removal and the Admin and Editor views with a second person.
- **Left for later, outside release 2:** an open linked graph doesn't redraw when this tab adds or removes a link (the refresh signal only reaches other tabs). Keeping the inspector's width in a cookie is a possible later change.
- **Still to check at T17:** a real Google sign-in round trip; the Waiting for approval page with an unapproved account; a workspace with no notes; member role changes and removal with a second account; on the site admin, focus after a real delete or revoke (only with the user's go-ahead, since it changes live data); two people typing at once (cursor labels in the new colours) and an image upload's toast.
- **The graph is done:** `src/components/graph/` reads the theme's colours through `src/lib/roleColors.ts`; folders filter through kit checkboxes. Folder hues are gone (spec), so mention it at the T17 preview in case the user misses them.
- Use icons only from `src/components/icons.ts` and role words only from `src/lib/labels.ts`. In the browser, take each click's element reference from a search in an earlier step, never the same message. Before focusing something in the page from a script, press a key in the page first: a page without focus doesn't fire focus events, and React Aria then moves focus on the next key. With the Browser pane hidden, pages run in the background: dialogs and menus don't finish fading out, so check them only with the pane showing.
- Preview: `.claude/launch.json` (untracked) has `mindmap-check`, `next start` on port 3001, next to `mindmap-prod` on 3000. Run `rm -rf .next && npx next build` first, and restart any running `next start` after a build.
- Test board, as it started and as it is now: columns To do (0) and Doing (1000); Weekly plan in To do at 0, Reading list in Doing at 0. Put it back after a test.
- CI: `.github/workflows/ci.yml` is on `main` and in this branch since `c0baa3b`; it runs tests, typecheck and build on every push. The CI branch `claude/quizzical-panini-61327f` still has `ed3c9c1` (its production-check notes, `.10x` only); bring it along before T17.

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
