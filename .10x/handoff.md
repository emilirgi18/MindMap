# Handoff

**From:** CTO + PM (`data-layer` phase 1, 2026-12-31) → **To:** Architect + Staff Engineer (phase 2: ADR-008, `decisions/architect/data-layer.md`, `decisions/staff-engineer/data-layer.md`)

- **Spec:** `.10x/specs/2026-12-31-data-layer-design.md`, approved by the user on 2026-12-31 ("Spec approved"). §1 lists the decisions, and §16 lists what design and planning settle.
- **Phase 1:**
  - `decisions/cto/data-layer.md`: verdict build now, in one release, with the brainstorming choices and their accepted costs in one table.
  - `decisions/product-manager/data-layer.md`: stories and visible changes. It adds one requirement to spec §7 (marked there): **viewers get a read-only interface**, with no write controls anywhere.
- **For the ADR (phase 2):**
  - Record the decisions: the data layer with scoped repositories, Better Auth on `profiles`, revision polling, and the two migration histories.
  - Record the Realtime token design (spec §6) with its fallbacks.
  - Pick the JWT signer (`jose` or Node `crypto`).
  - Define the module boundaries the CI check enforces (spec §3).
- **For planning (phase 3):**
  - The Realtime token spike comes first. If Realtime refuses a server-signed token, stop and choose a fallback with the user.
  - Then the GET route list, Better Auth's column mapping from `npx auth generate` (1.7.x), and the claim format.
- **Branch:** `claude/awesome-shtern-af3bba`, fast-forwarded onto `c609f59` (release 2 delivery notes), so it carries those notes to `main` with the next merge. Not pushed.
- **Facts found:**
  - The project's anon key is a legacy JWT, so a legacy JWT secret exists to sign Realtime tokens.
  - Docker, the Supabase CLI, `pg_dump` and `psql` aren't installed on this machine. The drift check and the rehearsal use read-only introspection and PGlite.
  - The migration files leave 39 RLS policies, 13 functions and 6 triggers.
- **Nothing has touched the live database or production** in phases 0 and 1.

## Earlier: platform-upgrade delivered (DevOps, R2-T18, 2026-12-31)

- **platform-upgrade is delivered.** Release 2 is merged into `main` as `577a57e` and live on production: CI passed, the Vercel deploy passed, and production was checked signed out and signed in at both widths (`decisions/devops/platform-upgrade.md`). Rollback: `git revert -m 1 577a57e`, no database change.
- **These notes** were committed on `platform-redesign` after the merge and not pushed, so they cause no docs-only deploy (the user's choice for notes: "With the next merge"). Merge `platform-redesign` into `main` with the next change that ships.
- **Still for the user to check by hand on production:** pointer drags on the board (into an empty column too) and on the timeline; two people typing (cursor labels in the new colours) and an image upload; a real Google sign-in round trip; Waiting for approval with an unapproved account; `error.tsx`; a workspace with no notes; member role change and removal with a second account; the site admin pages, signed in as production's site admin (the pane's account isn't). The graph's folder hues are gone (spec).
- **Kit follow-ups for `@emilirgi/ui`, the user's call:** a focus ring in `listItemStyles` (MindMap adds it in `globals.css`), and a `relative` scroll box in `DataTable` (MindMap wraps the actions header).
- **Left for later:** an open linked graph doesn't redraw when this tab adds or removes a link; the inspector's width could be kept in a cookie; the live database has drifted from the migrations; images of workspaces deleted outside the app stay in storage.
- **Clean-up, only with the user's OK:** the local branches `platform-redesign` (after the notes merge), `platform-upgrade`, `editor-deps`, `leave-flush-fix`, `private-images`, and the worktrees of the finished side sessions under `.claude/worktrees/`. The test workspace "Test fixtures (delete later)" can be deleted from the site admin page, which also removes its two test images.
- Preview: `.claude/launch.json` (untracked) has `mindmap-check`, `next start` on port 3001.

## Earlier: R2-T17 verify (QA, 2026-12-31)
- No blockers: `.10x/reviews/2026-12-31-platform-upgrade-r2-qa-report.md` and `-security-review.md`. Screenshots at both widths in two contact sheets in the session scratchpad, kept out of the repository (admin pages show real accounts).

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
