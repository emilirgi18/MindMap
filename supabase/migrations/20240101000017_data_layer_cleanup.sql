-- data-layer (ADR-008), clean-up, Supabase part, days after the switch.
--
-- Runs only through `npm run db:migrate -- --apply --with-supabase`, right
-- after the Kysely migration 0004_cleanup (which drops notes.dm_only) and in
-- the same transaction. Never with `supabase db push`; no BEGIN or COMMIT.
--
-- 20240101000008 set REPLICA IDENTITY FULL on tags and note_links for the old
-- app's postgres_changes subscriptions. The new app has none, and live's
-- supabase_realtime publication holds no tables (2026-12-31), so the full old
-- row only adds to the WAL.

alter table public.tags replica identity default;
alter table public.note_links replica identity default;
