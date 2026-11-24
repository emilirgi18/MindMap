# Status

**Phase:** security-hardening: Shipped 2026-11-24, awaiting manual verification
**Last code activity:** 2026-06-30 (`3b59898 hotfix`)

## Open findings (awaiting user confirmation)
See `.10x/reviews/2026-11-24-discovery-review.md`.
- ~~[CRITICAL] Users can self-approve via `profiles: own update` policy~~ fixed (ADR-001, live)
- ~~[CRITICAL] Any approved user can list every pending invite token~~ fixed (ADR-001, live)
- ~~[HIGH] Collab broadcast channels are public: DM-only note edits leak~~ fixed (ADR-001, live)
- ~~[HIGH] Invite flow for brand-new (unapproved) users looks broken~~ fixed (ADR-002, live)
- [HIGH] Yjs has no initial-sync handshake, so last-writer-wins snapshots can drop edits
- [MED] Images use getPublicUrl on a private bucket
- [MED] Live DB has drifted from migrations (see migration 000009 comment)
- [MED] No tests, no CI

## Blockers
Shipped 2026-11-24: migrations 000010 + 000011 applied via `supabase db push`. `88e078b` deployed to Vercel production (success). Manual checks are in the handoff.
