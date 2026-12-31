# Handoff

**From:** QA + Security (`platform-upgrade` R1-T6 verify, 2026-12-31) → **To:** DevOps (R1-T7 ship, on the user's go-ahead)

- Release 1 is verified and ready to ship: Next 16.5.3, React 19.3.1, Tailwind 4.3.5, `@supabase/ssr` 0.12.7 and supabase-js 2.121, with no visible change. Commits `6b5fd72`..`490870a` plus R1-T6, on local branch `platform-upgrade` (not pushed).
- Reports: `.10x/reviews/2026-12-31-platform-upgrade-r1-qa-report.md` and `…-r1-security-review.md`. No blockers.
- R1-T7 needs the user's go-ahead for each outward step: push, open the PR, add the Vercel preview URL to the Supabase redirect list (approval first), and merge.
  - On the preview, the user signs out and in: a workspace URL should land on `/login?next=…` and come back after sign-in. Also look at sign-in, pending, invite, admin, board, timeline and both graphs.
  - After the merge: check production the same way. Production keeps its own `ADMIN_USER_ID`; the one in `.env.local` is the pane's test account.
- Follow-up branches, stacked in this order on `platform-upgrade` (none pushed):
  - `editor-deps` (`843887e`): in-range editor library updates; production audit at 0; editor re-checked. Done.
  - `leave-flush-fix`: ADR-006 proposed, waiting for the user. Then implement per `decisions/architect/leave-flush-fix.md`.
  - `private-images`: ADR-007 proposed, waiting for the user. Then implement per `decisions/architect/private-images.md`; migration 000014 only after the code is live, with a go-ahead.
- Found in R1-T6, not part of release 1 (now covered by the branches above):
  - An edit made right before leaving a page is lost if another tab saved in the meantime (yjs-sync save loop; QA finding 1 has the cause and two fixes).
  - Compatible fixes exist for the editor's three high advisories (`npm audit fix --omit=dev`, browser only); do it as its own change with an editor re-check.
  - The live image bucket is public (S-R1-1).
- Test workspace `c6c70775…` stays for the release 2 comparisons. One test image stays in storage under it (path in the QA report); delete it with the workspace.
- What each step changed (T1 to T6): `decisions/sde/platform-upgrade.md`.
- After release 1: release 2 (redesign on `@emilirgi/ui`) on branch `platform-redesign`, starting at R2-T1. Plan: `decisions/engineering-manager/platform-upgrade.md`.

## Earlier: `yjs-sync` delivered (2026-12-30)

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` (includes the redesign) → 3 `data-layer` → 4 `files-page`.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
