# Handoff

**From:** DevOps + SRE (`yjs-sync` delivered, 2026-12-30) → **To:** CTO + Architect (sub-project 2, `platform-upgrade`), **waiting on the user**

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` → 3 `data-layer` → 4 `kit-screens` → 5 `files-page` (spec: `.10x/specs/2026-12-30-general-notes-direction.md`). Each starts with its own brainstorm and design approval.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
