# DBA: data-layer (ADR-008)

## Migration order (DL-T5, 2026-12-31)
Kysely owns the app tables on every engine. The Supabase-only SQL runs inside the matching Kysely migration's transaction (`npm run db:migrate -- --with-supabase`), and is recorded in `supabase_migrations.schema_migrations`.

| Step | Kysely | Supabase | Live, when | Reversible |
|---|---|---|---|---|
| Baseline | `0001_baseline`, recorded, not run | none | DL-T32: recorded 2027-01-02 | (nothing done) |
| Expand | `0002_expand` | `000015`, after | DL-T32: applied 2027-01-02 | additive; old app unaffected |
| Switch | `0003_switch` | `000016`, before | DL-T35 | `supabase/rollback/data_layer_reverse_switch.sql` |
| Clean-up | `0004_cleanup` | `000017`, after | DL-T36 | no: `dm_only` is gone |

## Schema decisions
- **Better Auth tables** (`session`, `account`, `verification`):
  - Ids are `uuid` on Postgres, like `profiles.id`, which they reference. They are `varchar(36)` on MySQL and `text` on SQLite.
  - Indexed text is `varchar(255)` on MySQL.
  - Unique `session.token` and `account (provider_id, account_id)`.
  - Cascade on profile delete.
  - No defaults: the app writes every id and time.
- **`profiles`:**
  - A unique index on `email`. Live's emails are lowercase and distinct (DL-T2).
  - `updated_at` starts as `created_at`.
- **`notes.restricted`** has no index. Live's `idx_notes_dm_only` is a boolean index of no use, and queries go through `workspace_id`. It goes with `dm_only` in the clean-up.
- **Search:** `gin (lower(title) gin_trgm_ops)` on Postgres replaces the `title` trigram index, because the portable query is `lower(title) LIKE ? ESCAPE '!'`.
- **CHECKs:**
  - Postgres and MySQL have them; SQLite has none.
  - The expand widens them to allow the old and new names; the switch narrows them to the new.
  - `invites_role_check` allows editor and viewer.
- **Kysely's bookkeeping** is in the schema `app_migrations` on Postgres, closed to Supabase's browser roles.

## Safety on live
- **One transaction per step on Postgres.** A failure leaves nothing applied. On MySQL, DDL auto-commits.
- **The switch drops the old triggers before the data updates.** Otherwise the type trigger would refuse the rename, and the updated_at trigger would stamp every note.
- **Locks:** short. Tables are small (9 profiles; notes in the hundreds), and the GIN index build and the column adds are instant at this size.
- **The reverse switch:**
  - It refuses, listing ids, when a viewer, several admins or a pending viewer invite exists, or when `dm_only` is gone.
  - It is idempotent.
  - It is proved against a PGlite replay of `000000`–`000014`: the catalog after it equals the expanded state.
- **Supabase permissions:** `supautils` lets `postgres` manage the Storage and Realtime policies and drop the `auth.users` trigger (checked read-only).
