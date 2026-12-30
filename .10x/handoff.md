# Handoff

**From:** SDE + DBA (`yjs-sync` built, 2026-12-30) → **To:** QA + Security (verification)

Built on branch `yjs-sync`: see `decisions/sde/yjs-sync.md` (files, deviations, debt) and `decisions/dba/yjs-sync.md` (migrations and their order).

To verify:
- Automated: `npm test` (50 tests), `npx tsc --noEmit`, `npx next build`.
- Review: `src/app/api/notes/[noteId]/doc/route.ts`, `src/server/policy/notes.ts` (the only guard, since the route bypasses RLS), and migration 000013's column list.
- Manual, once the user applies 000012 and sets `DATABASE_URL`: two tabs on one note. Edit both, one offline for a while, reload; open a legacy note in two tabs at once; close a tab within 2 s of typing.

Rollout order (dev is prod): apply 000012 → deploy → apply 000013. Each step needs the user's go-ahead.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
