# Handoff

**From:** SDE (R2-T3 notes tree, 2026-12-31) → **To:** SDE (R2-T4 tree moves)

- Branch `platform-redesign` (not pushed). Release 2 ships in one merge after the user approves a preview (T8 pilot, T18 ship).
- **Done:** R2-T1 kit foundation, R2-T2 shell, R2-T3 notes tree part 1. Details: `decisions/sde/platform-upgrade.md`.
- **To raise at the pilot (T8):** the places (Graph, Board, Timeline, Members) are in the sidebar, not the header as the spec says; the reason is in the R2-T2 notes.
- **State between tasks:** the shell and the notes tree are on the kit. Notes move with the row menu's "Move to"; folders can't be moved into other folders until R2-T4 (the old tree dragged both). The note screen's toolbar and panels, the board, timeline, graph, members, admin and auth pages are still dark. The v3 palette block stays until T16.
- **Next, R2-T4 tree moves:** dragging and keyboard moves on the kit's `Tree` (`onReorder`/`allowsDropInto`, `moveTreeItems`) in `src/components/notes/NotesTree.tsx`. A drop on a folder calls `setNoteFolder` or `setFolderParent`; a drop between rows changes only the parent, as no sibling order is stored. Refuse a folder dropped into itself or its descendants. Approach: `decisions/senior-engineer/platform-upgrade.md`.
- **R2-T5 note:** under 640px the header has an empty 12px search row until the palette fills it; the tree's search field goes into the palette then.
- Use icons only from `src/components/icons.ts` and role words only from `src/lib/labels.ts`.
- CI: the CI session pushed `.github/workflows/ci.yml` to `main` (`86d8d14`), after this branch's base. Merge `main` into this branch before T17; its `.10x/status.md` change may conflict with this branch's, keep both.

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
