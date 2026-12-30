# Handoff

**From:** CTO + PM (general-notes strategy, 2026-12-30) → **To:** Architect (sub-project 1, `yjs-sync`)

The product is now **general-purpose linked notes**, personal and shared. Read `.10x/specs/2026-12-30-general-notes-direction.md` first. It holds the positioning, the role mapping (§4), the UI direction and the components (§6–7), the five sub-projects (§8) and the proposed Yjs design (§9).

Next, for `yjs-sync`:
1. Present §9 to the user for approval: catch-up on connect over `CollabTransport`; saves through a server route into the Kysely `DocStore`, keyed on `notes.yjs_version`; converting legacy notes once; Vitest with `DocStore` contract tests on SQLite. Every choice must follow the portability rules in spec §11.
2. Write ADR-003 (Yjs sync), plus `decisions/architect/yjs-sync.md` and `decisions/staff-engineer/yjs-sync.md`.
3. Plan the work (EM and senior engineer), then build. The DBA writes the migration that adds `yjs_version`.

Constraints: the database is engine-agnostic (spec §11, no Postgres-only SQL in app code); dev is prod (one Supabase project), the live database has drifted from the migrations, and the stack stays on Next 14 for this sub-project. The platform upgrade is sub-project 2.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (see the ADR-001 and ADR-002 checklists in git history, `88e078b`).
