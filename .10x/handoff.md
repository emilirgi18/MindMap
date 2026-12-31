# Handoff

**From:** EM + Senior Engineer (`platform-upgrade` planning, 2026-12-31) → **To:** SDE (release 1, starting at R1-T1)

- Spec: `.10x/specs/2026-12-31-platform-upgrade-design.md`. Decisions: the redesign is folded in; two releases; one version step per commit; a pilot (shell and note screen) before the other screens.
- Facts checked: every kit part the spec names exists in `@emilirgi/ui` 1.0.0; TipTap 2, the graphs, zustand and dnd-kit accept React 19; the server `createClient()` has 49 calls in 21 files that need `await`; Next 16 refuses the current `webpack()` block.
- Strategy: `decisions/cto/platform-upgrade.md` (verdict, options, added and removed packages), `decisions/product-manager/platform-upgrade.md` (stories, success criteria).
- Design: ADR-004 (`.10x/adrs/004-platform-upgrade-and-kit-ui.md`, proposed), `decisions/architect/platform-upgrade.md`, `decisions/staff-engineer/platform-upgrade.md`.
- ADR-004 accepted (2026-12-31). Plan: `decisions/engineering-manager/platform-upgrade.md`. Approach and tricky parts per task: `decisions/senior-engineer/platform-upgrade.md`.
- R1-T1 done: baseline and test workspace in `decisions/qa/platform-upgrade.md`. R1-T2 done (Next 15.5.31, React 19.3.1; `decisions/sde/platform-upgrade.md`). R1-T3 done (Next 16.5.3, `proxy.ts`, Turbopack; `yjs` is a server external). R1-T4 done (Tailwind 4.3.5, CSS-first config, v3 palette pinned until release 2; screens match the baseline). R1-T5 done (`@supabase/ssr` 0.12.7, supabase-js 2.121). Found and fixed: the proxy had never run, because it was at the root instead of `src/`. It now runs, verifies sessions with `getClaims()`, and leaves the approval check to the pages (ADR-005, proposed). The board, timeline and graph crashed on the new realtime client and now share one refresh channel (`src/lib/workspaceSync.ts`). Next: R1-T6 verify, which adds sign-out/sign-in (by the user), a real token expiry, and a quick note switch with two tabs. Release 1 must look identical; dev is prod, so test only with throwaway notes.

## Earlier: `yjs-sync` delivered (2026-12-30)

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` (includes the redesign) → 3 `data-layer` → 4 `files-page`.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
