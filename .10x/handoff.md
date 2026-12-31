# Handoff

**From:** Architect + Staff Engineer (`platform-upgrade` design, 2026-12-31) → **To:** EM + Senior Engineer (planning), **after the user approves ADR-004**

- Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`. Decisions: the redesign is folded in; two releases; one version step per commit; a pilot (shell and note screen) before the other screens.
- Facts checked: every kit part the spec names exists in `@emilirgi/ui` 1.0.0; TipTap 2, the graphs, zustand and dnd-kit accept React 19; the server `createClient()` has 49 calls in 21 files that need `await`; Next 16 refuses the current `webpack()` block.
- Strategy: `decisions/cto/platform-upgrade.md` (verdict, options, added and removed packages), `decisions/product-manager/platform-upgrade.md` (stories, success criteria).
- Design: ADR-004 (`.10x/adrs/004-platform-upgrade-and-kit-ui.md`, proposed), `decisions/architect/platform-upgrade.md`, `decisions/staff-engineer/platform-upgrade.md`.
- Next: once ADR-004 is accepted, plan release 1 as tasks (baseline screenshots, Next 15, Next 16, Tailwind 4, `@supabase/ssr`, preview checks, ship), then release 2 (pilot, then the remaining screens).

## Earlier: `yjs-sync` delivered (2026-12-30)

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` (includes the redesign) → 3 `data-layer` → 4 `files-page`.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
