# Status

## General notes: Strategy Complete (2026-12-30)
- Spec: `.10x/specs/2026-12-30-general-notes-direction.md`. Phase 1: `decisions/cto/general-notes.md`, `decisions/product-manager/general-notes.md`.
- Direction: general-purpose linked notes, personal and shared, weighted equally. UI: `@emilirgi/ui` with the Parchment palette.
- Database: engine-agnostic (Postgres, MySQL 8+ or SQLite); spec §11.
- Sub-projects, in order: 1 `yjs-sync` (done) → 2 `platform-upgrade` (now includes the redesign that was `kit-screens`; user, 2026-12-31) → 3 `data-layer` → 4 `files-page`.
- `platform-upgrade`: **Planning Complete** (2026-12-31); ADR-004 accepted by the user. Plan: `decisions/engineering-manager/platform-upgrade.md`; approach: `decisions/senior-engineer/platform-upgrade.md`. Found in planning: the tree can't reorder within a folder without a database change, so it only moves items between folders (spec corrected).
  - Release 1: [x] T1 baseline screenshots (12 screens at two widths; test workspace `c6c70775…`; `decisions/qa/platform-upgrade.md`) · [x] T2 Next 15 + React 19 (15.5.31, 19.3.1) · [x] T3 Next 16 (16.5.3, proxy.ts, Turbopack) · [x] T4 Tailwind 4 (4.3.5, CSS-first, v3 palette pinned) · [x] T5 `@supabase/ssr` 0.12 (0.12.7 + supabase-js 2.121; proxy moved to `src/` and now runs, ADR-005 accepted; board realtime crash fixed) · [x] T6 verify (screens match the baseline at both widths; two-tab sync, image upload and a real session refresh pass; QA and security reviews in `.10x/reviews/2026-12-31-platform-upgrade-r1-*`, no blockers; found a pre-existing yjs-sync edit loss on leaving a page) · [x] T7 ship (merged into `main` without a pull request, as the user asked on 2026-12-31: "Dont use PR, just merge"; production checked the same day: sign-in redirect, image route, Kanban, Timeline and Graph)
  - Release 2 (branch `platform-redesign`): [x] T1 kit foundation · [x] T2 shell · [x] T3 tree, part 1 · [x] T4 tree moves (row menu; no drag, the user's choice) · [x] T5 search palette (⌘K) · [x] T6 note screen · [x] T7 note panels (linked graph in the inspector, the user's choice) · [x] T8 pilot review (approved as it is, on the local build; `reviews/2026-12-31-r2-pilot-review.md`) · [x] T9 board, part 1 (generic Board on React Aria drag and drop, card and column menus) · [x] T10 board, part 2 (header, column add, rename and delete, refreshes held during a drag; column colours dropped, the user's choice) · [x] T11 timeline (kit list, keyboard and menu moves; dnd-kit removed) · [x] T12 graph (Parchment canvas, folder filter on kit checkboxes; folder hues dropped per spec) · [x] T13 members and invites (kit MemberList; invite links on kit parts, the kit's email InviteForm/InviteList don't fit) · [x] T14 site admin (kit DataTable ×3, PageHeader tabs, AppHeader; actions report errors) · [x] T15 auth pages, dialogs, loading (AuthLayout ×6, Google mark kept, empty workspace, note Skeleton) · [x] T16 gates (palette block and 19 icons removed, motion on kit tokens, menu focus ring) · [ ] T17 verify · [ ] T18 ship
  - Earlier: Design Complete (2026-12-31). Design: `decisions/architect/platform-upgrade.md`, `decisions/staff-engineer/platform-upgrade.md`. Earlier: Strategy Complete (2026-12-31), on branch `platform-upgrade`. Spec approved by the user: `.10x/specs/2026-12-31-platform-upgrade-design.md`. Phase 1: `decisions/cto/platform-upgrade.md`, `decisions/product-manager/platform-upgrade.md`. Two releases: (1) Next 16.5, React 19.3, Tailwind 4.3, `@supabase/ssr` 0.12 with no visible change, one version step per commit; (2) every screen on `@emilirgi/ui` in Parchment, pilot (shell and note screen) first, shipped in one merge.
- `yjs-sync`: **Delivery Complete** (2026-12-30). PR emilirgi18/MindMap#1 merged as `4935abf` and live on production. 53 Vitest tests, `tsc` and `next build` pass. QA fixed 5 bugs found in review (`4107f67`). Security: no blockers; S1 closed. Reports are in `.10x/reviews/2026-12-30-yjs-sync-*`. Ops: `decisions/devops/yjs-sync.md`, `decisions/sre/yjs-sync.md`.
  - **Rollout:**
    - [x] `DATABASE_URL` in `.env.local` (2026-12-30; connection checked read-only: role `postgres`, the `notes` owner, bypasses RLS as designed)
    - [x] 000012 applied to the live database (2026-12-30, user-approved), alone and recorded in `supabase_migrations.schema_migrations`. 118 notes, all at version 0, 0 legacy notes to seed
    - [x] `DATABASE_URL` on Vercel (user, 2026-12-30). `DATABASE_CA_CERT` not set (optional, S2)
    - [x] Manual two-tab checks, locally against the live database (2026-12-30): live relay, saves, conflict merge, late-joiner catch-up and leave-page flush pass. Closing a tab in the pane sent no save, to re-check in Chrome after the deploy. A presence-name bug that predates this work was fixed
    - [x] Supabase Auth redirect URLs: added `http://localhost:3000/**` and `https://mindmap.irgi.eu/**` (user-approved, via the Management API); kept the two old entries
    - [x] Merged and deployed (2026-12-30): `4935abf` live on production about 80 s after the merge. User's Chrome check passed: closing a tab within 2 s of typing kept the edit
    - [x] 000013 applied after the deploy (2026-12-30, user-approved), recorded in the migration history. Browsers can no longer write document state directly
  - Plan (ADR-003, `decisions/engineering-manager/yjs-sync.md`):
  - [x] T1 tooling · [x] T2 migrations (split 000012 and 000013; both applied) · [x] T3 db factory · [x] T4 DocStore + SQLite tests · [x] T5 policy + tests · [x] T6 route
  - [x] T7 transport + provider + tests · [x] T8 save loop + tests · [x] T9 seed · [x] T10 NoteView · [x] T11 verify (automated, local two-tab checks, and the Chrome check on production)

**Phase:** general-notes: Strategy Complete; yjs-sync: Delivery Complete (2026-12-30); platform-upgrade: release 1 verified (2026-12-31); release 1 and the follow-ups `editor-deps`, `leave-flush-fix` (ADR-006) and `private-images` (ADR-007) merged into `main` (2026-12-31). Production checked; migration 000014 applied (2026-12-31). Release 2 started on `platform-redesign`: R2-T1 to R2-T16 done (2026-12-31); the pilot was approved as it is. Next R2-T17 verify. security-hardening: shipped 2026-11-24, awaiting manual verification
**Last code activity:** 2026-06-30 (`3b59898 hotfix`)

## Open findings (awaiting user confirmation)
See `.10x/reviews/2026-11-24-discovery-review.md`.
- ~~[CRITICAL] Users can self-approve via `profiles: own update` policy~~ fixed (ADR-001, live)
- ~~[CRITICAL] Any approved user can list every pending invite token~~ fixed (ADR-001, live)
- ~~[HIGH] Collab broadcast channels are public: DM-only note edits leak~~ fixed (ADR-001, live)
- ~~[HIGH] Invite flow for brand-new (unapproved) users looks broken~~ fixed (ADR-002, live)
- ~~[HIGH] Yjs has no initial-sync handshake, so last-writer-wins snapshots can drop edits~~ fixed (ADR-003, `yjs-sync`, live)
- ~~[MED] Image URLs work without a session: the live `workspaces` bucket is public (security S-R1-1)~~ fixed (ADR-007; code live and migration 000014 applied 2026-12-31). The storage CDN serves already-cached copies until they expire within an hour
- ~~[MED] Leaving a page right after typing loses the edit if another tab saved in the meantime (yjs-sync, found in R1-T6)~~ fixed (ADR-006, merged 2026-12-31)
- ~~[MED] Editor libraries carry 3 high advisories (`prosemirror-view` paste XSS, `markdown-it`, `linkify-it`)~~ fixed (merged 2026-12-31)
- ~~[MED] `reorderKanbanNotes` and `reorderTimeline` update notes by id with the service-role client after checking membership of the workspace passed, not the note's: a member of one workspace can change board and timeline positions of another workspace's notes whose ids they know (found in R2-T9, live; `decisions/security/platform-upgrade.md`)~~ fixed (`aba8a57`, merged into `main` as `a117767` and pushed 2026-12-31): updates match `workspace_id`, a column of another workspace is refused
- [MED] Live DB has drifted from migrations (see migration 000009 comment)
- ~~[MED] No CI: the Vitest suite (134 tests) runs only locally (`npm test`); Vercel builds but doesn't test~~ fixed (`.github/workflows/ci.yml`, `decisions/devops/ci.md`; branch `claude/quizzical-panini-61327f` merged into `main` as `0f01c7e`, 2026-12-31): tests, typecheck and build on every push. It reports, it does not gate Vercel's deploy

## Blockers
Shipped 2026-11-24: migrations 000010 + 000011 applied via `supabase db push`. `88e078b` deployed to Vercel production (success). Manual checks are in the handoff.
