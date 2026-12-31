# Handoff

**From:** DevOps (release 1 and follow-ups merged, 2026-12-31) → **To:** QA (production check), then DevOps (migration 000014, on the user's go-ahead)

- Merged into `main` without pull requests, as the user asked ("Dont use PR, just merge"), one merge commit per branch so each can be reverted alone:
  - `platform-upgrade` (release 1: Next 16.5.3, React 19.3.1, Tailwind 4.3.5, `@supabase/ssr` 0.12.7; the proxy now runs, ADR-005).
  - `editor-deps` (editor library advisories).
  - `leave-flush-fix` (ADR-006: stale saves that hold the stored document land; leaving saves merge on the server).
  - `private-images` (ADR-007: notes link to `/api/images/...`, which checks membership and redirects to a 1-hour signed URL).
- **Production check:**
  - Sign out and in: a workspace URL lands on `/login?next=…` and comes back after sign-in.
  - Sign-in, pending, invite, admin, board, timeline and both graphs look as before.
  - In a test note, insert an image: its `src` is `/api/images/…` and it loads.
  - Production keeps its own `ADMIN_USER_ID`.
- **Then migration 000014** (bucket private, no SVG), with the user's go-ahead, and the checks after it: `decisions/devops/private-images.md`. Until it is applied, image storage URLs still work without a session (S-R1-1 open).
- **Rollback:**
  - Revert the merge commit of the branch at fault.
  - For `private-images` after 000014, make the bucket public again first.
  - For release 1, see `decisions/devops/` and the R1 security review.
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
