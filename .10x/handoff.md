# Handoff

**From:** EM + Senior Engineer (`yjs-sync` plan, 2026-12-30) → **To:** SDE + DBA (implementation)

Ordered tasks T1–T11 are in `decisions/engineering-manager/yjs-sync.md`, and the approach for each is in `decisions/senior-engineer/yjs-sync.md`.

Read ADR-003 (`.10x/adrs/003-yjs-sync-portable.md`), then `decisions/architect/yjs-sync.md` (components, data flow, failure modes) and `decisions/staff-engineer/yjs-sync.md` (conventions). Spec: `.10x/specs/2026-12-30-general-notes-direction.md` §9 and §11.

To plan: tasks of half a day or less, in dependency order. Tooling and migration first, then the server store, policy and route, then the client transport, provider and save loop, then the seed and `NoteView` integration, then verification.

Constraints: engine-agnostic SQL only; dev is prod; Next 14 for this sub-project. The migration (`yjs_version` plus the `notes` column grants) needs the user's go-ahead before `supabase db push`, and `DATABASE_URL` must be added to `.env.local` and Vercel by the user.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
