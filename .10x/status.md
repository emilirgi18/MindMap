# Status

## General notes: Strategy Complete (2026-12-30)
- Spec: `.10x/specs/2026-12-30-general-notes-direction.md`. Phase 1: `decisions/cto/general-notes.md`, `decisions/product-manager/general-notes.md`.
- Direction: general-purpose linked notes, personal and shared, weighted equally. UI: `@emilirgi/ui` with the Parchment palette.
- Database: engine-agnostic (Postgres, MySQL 8+ or SQLite); spec §11.
- Sub-projects, in order: 1 `yjs-sync` (the first slice of the portable data layer) → 2 `platform-upgrade` → 3 `data-layer` → 4 `kit-screens` → 5 `files-page`.
- `yjs-sync`: **Verification Complete** (2026-12-30), on branch `yjs-sync`. 53 Vitest tests, `tsc` and `next build` pass. QA fixed 5 bugs found in review (`4107f67`). Security: no blockers. Reports are in `.10x/reviews/2026-12-30-yjs-sync-*`.
  - **Rollout:**
    - [x] `DATABASE_URL` in `.env.local` (2026-12-30; connection checked read-only: role `postgres`, the `notes` owner, bypasses RLS as designed)
    - [x] 000012 applied to the live database (2026-12-30, user-approved), alone and recorded in `supabase_migrations.schema_migrations`. 118 notes, all at version 0, 0 legacy notes to seed
    - [ ] `DATABASE_URL` on Vercel (user)
    - [x] Manual two-tab checks, locally against the live database (2026-12-30): live relay, saves, conflict merge, late-joiner catch-up and leave-page flush pass. Closing a tab in the pane sent no save, to re-check in Chrome after the deploy. A presence-name bug that predates this work was fixed
    - [x] Supabase Auth redirect URLs: added `http://localhost:3000/**` and `https://mindmap.irgi.eu/**` (user-approved, via the Management API); kept the two old entries
    - [ ] Merge `yjs-sync` and deploy (needs the user's go-ahead)
    - [ ] 000013 after the deploy (needs the user's go-ahead). `supabase db push` would now apply only 000013 ADR-003 accepted. Plan in `decisions/engineering-manager/yjs-sync.md`:
  - [x] T1 tooling · [x] T2 migrations (split 000012 and 000013; **not applied**) · [x] T3 db factory · [x] T4 DocStore + SQLite tests · [x] T5 policy + tests · [x] T6 route
  - [x] T7 transport + provider + tests · [x] T8 save loop + tests · [x] T9 seed · [x] T10 NoteView · [ ] T11 verify (automated part done; two-tab manual test waits for the migration and `DATABASE_URL`)

**Phase:** general-notes: Strategy Complete; yjs-sync: Verification Complete (2026-12-30). security-hardening: shipped 2026-11-24, awaiting manual verification
**Last code activity:** 2026-06-30 (`3b59898 hotfix`)

## Open findings (awaiting user confirmation)
See `.10x/reviews/2026-11-24-discovery-review.md`.
- ~~[CRITICAL] Users can self-approve via `profiles: own update` policy~~ fixed (ADR-001, live)
- ~~[CRITICAL] Any approved user can list every pending invite token~~ fixed (ADR-001, live)
- ~~[HIGH] Collab broadcast channels are public: DM-only note edits leak~~ fixed (ADR-001, live)
- ~~[HIGH] Invite flow for brand-new (unapproved) users looks broken~~ fixed (ADR-002, live)
- [HIGH] Yjs has no initial-sync handshake, so last-writer-wins snapshots can drop edits (sub-project 1, `yjs-sync`)
- [MED] Images use getPublicUrl on a private bucket
- [MED] Live DB has drifted from migrations (see migration 000009 comment)
- [MED] No tests, no CI (Vitest starts in `yjs-sync`)

## Blockers
Shipped 2026-11-24: migrations 000010 + 000011 applied via `supabase db push`. `88e078b` deployed to Vercel production (success). Manual checks are in the handoff.
