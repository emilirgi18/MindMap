# DBA: yjs-sync (2026-12-30)

## Schema
- `notes.yjs_version integer not null default 0`. It's an `integer`, not a `bigint`, because node-postgres returns bigint as a string, and 2^31 saves of one note is not a real risk. Existing rows get 0, which is right: the first save through the route expects 0.
- No index. Every write is by primary key (`WHERE id = ? AND yjs_version = ?`).

## Migrations (expand, then contract)
| File | What | When | Safe with the live code? |
|---|---|---|---|
| `20240101000012_notes_yjs_version.sql` | add the column and a comment | **before** deploying `yjs-sync` | yes, the old code never reads it |
| `20240101000013_notes_doc_column_grants.sql` | revoke table-level `UPDATE` on `notes` from `anon` and `authenticated`; grant `UPDATE (title, dm_only, folder_id, kanban_column_id, kanban_position, timeline_position)` to `authenticated` | **after** `yjs-sync` is live | no: old tabs' saves fail until they reload |

- **Applied:** 000012 on 2026-12-30, run by itself in one transaction through `DATABASE_URL` and recorded in `supabase_migrations.schema_migrations` (version, name, statements), so `supabase db push` won't run it again. 118 notes, all at version 0, and none are legacy (body without Yjs state), so the seed path has nothing to convert today.
- **Applied:** 000013 on 2026-12-30, after `4935abf` was live on production and the user's Chrome check passed (user-approved). Same method as 000012: one transaction with a 5 s lock timeout, recorded in the migration history; the latest recorded migrations are now 000013 and 000012. Before applying, it checked that no invoker-rights function updates `notes`, and found none.
  - Before: `anon`, `authenticated` and `service_role` all had table-wide `UPDATE`.
  - After: `anon` can update no column of `notes`. `authenticated` can update only the six columns below, and is refused (42501) on `yjs_state`, `body` and `yjs_version`. `service_role` is unchanged, and `SELECT`, `INSERT` and `DELETE` are unchanged for every role.
  - Through the app afterwards: a title rename (a direct browser write) and a document save through the route both stored correctly, on a throwaway note that is now in the trash.
- Column list check: every `.update(` on `notes` in `src/` writes only these columns. `deleted_at` is set through the service role (`createAdminClient`), which keeps its grants.
- After 000013, check with `\dp public.notes`: `authenticated` should show column privileges only, and `service_role` and `postgres` should be unchanged.
- Undo 000013: `grant update on table public.notes to authenticated;`. Undo 000012: `alter table public.notes drop column yjs_version;` (only after reverting the code).
- The live database has drifted from the migrations (discovery review). Both files are additive or grant-only and use `if not exists` where they can.

## Queries (portable, Kysely)
- Save: `UPDATE notes SET yjs_state=?, body=?, yjs_version=yjs_version+1 WHERE id=? AND yjs_version=? AND deleted_at IS NULL`. Success is `numUpdatedRows = 1`.
- Seed: the same, plus `AND yjs_state IS NULL`, with version 0.
- Access: `notes LEFT JOIN workspace_members (user) LEFT JOIN profiles (user)` by primary key, one round trip.
- Connection: `DATABASE_URL` as the table owner through the Supabase transaction pooler (port 6543). The pool holds at most 3 connections per server instance. RLS doesn't apply on this connection, so the app's policy check is the guard.
