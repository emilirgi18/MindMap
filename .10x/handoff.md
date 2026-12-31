# Handoff

**From:** SDE (R2-T7 note panels, 2026-12-31) → **To:** the user, for the pilot review (R2-T8)

- Branch `platform-redesign` (not pushed). Release 2 ships in one merge after the user approves a preview (T8 pilot, T18 ship).
- **Done:** R2-T1 kit foundation, R2-T2 shell, R2-T3 and R2-T4 notes tree, R2-T5 search palette, R2-T6 note screen, R2-T7 note panels. Details: `decisions/sde/platform-upgrade.md`.
- **State between tasks:** the shell, the notes tree, the search palette and the whole note screen are on the kit, panels included. The linked graph is in the shell's inspector (the user's choice): a resizable column from 1280px, a sheet below. Notes and folders move with the row menu's "Move to"; there is no dragging (the user's choice, R2-T4). Still dark: the board, timeline, graph, members, admin and auth pages. The v3 palette block stays until T16.
- **Now, R2-T8 pilot review:** the user is reviewing the shell, the tree, the palette and the note screen at desktop and phone width, on the local production build (`mindmap-check`, port 3001), not a Vercel preview (the user's choice, 2026-12-31). The checklist, the open questions and a place for the feedback are in `reviews/2026-12-31-r2-pilot-review.md`. Record the feedback there, make the changes it asks for, then mark T8 done.
- **After the review:** T9 to T15, in any order (T10 after T9).
- **To raise at the pilot:**
  - The places (Graph, Board, Timeline, Members) are in the sidebar, not the header as the spec says; the reason is in the R2-T2 notes.
  - A note found in the palette by a tag doesn't say which tag matched (the kit's palette items have no second line).
  - Links to other notes no longer show `[[ ]]` in the text, only the dot and the title. The stored text keeps the brackets.
  - The inspector's width isn't kept across reloads (a cookie, like the sidebar's, would keep it).
  - An open linked graph doesn't redraw when this tab adds or removes a link (the refresh signal only reaches other tabs). This was already so before release 2.
  - Not yet seen in the browser: two people typing at once (cursor labels in the new colours) and an image upload's toast.
- For R2-T12 (graph): `src/lib/roleColors.ts` reads the theme's colours for a canvas, and the hover label is already styled in globals.css.
- Use icons only from `src/components/icons.ts` and role words only from `src/lib/labels.ts`. In the browser, take each click's element reference from a search in an earlier step, never the same message.
- Preview: `.claude/launch.json` (untracked) has `mindmap-check`, `next start` on port 3001, next to `mindmap-prod` on 3000. Run `rm -rf .next && npx next build` first, and restart any running `next start` after a build.
- CI: the CI session pushed `.github/workflows/ci.yml` to `main` (`86d8d14`), after this branch's base. CI passed on `main` (run 52899557781). The CI branch `claude/quizzical-panini-61327f` has one more commit, `ed3c9c1` (its production check in `decisions/devops/ci.md`), not pushed: bring it along at the next merge into `main`. Merge `main` into this branch before T17; its `.10x/status.md` change may conflict with this branch's, keep both.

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
