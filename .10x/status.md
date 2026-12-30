# Status

## General notes: Strategy Complete (2026-12-30)
- Spec: `.10x/specs/2026-12-30-general-notes-direction.md`. Phase 1: `decisions/cto/general-notes.md`, `decisions/product-manager/general-notes.md`.
- Direction: general-purpose linked notes, personal and shared, weighted equally. UI: `@emilirgi/ui` with the Parchment palette.
- Database: engine-agnostic (Postgres, MySQL 8+ or SQLite); spec §11.
- Sub-projects, in order: 1 `yjs-sync` (the first slice of the portable data layer) → 2 `platform-upgrade` → 3 `data-layer` → 4 `kit-screens` → 5 `files-page`.
- `yjs-sync`: **Planning Complete** (2026-12-30). ADR-003 accepted. Plan in `decisions/engineering-manager/yjs-sync.md`:
  - [ ] T1 tooling · [ ] T2 migration (not applied) · [ ] T3 db factory · [ ] T4 DocStore + SQLite tests · [ ] T5 policy + tests · [ ] T6 route
  - [ ] T7 transport + provider + tests · [ ] T8 save loop + tests · [ ] T9 seed · [ ] T10 NoteView · [ ] T11 verify

**Phase:** general-notes: Strategy Complete; yjs-sync: Planning Complete (2026-12-30). security-hardening: shipped 2026-11-24, awaiting manual verification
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
