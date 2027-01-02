# SDE: data-layer

Plan: `decisions/engineering-manager/data-layer.md` · Approach: `decisions/senior-engineer/data-layer.md` · ADR-008

## DL-T1 Realtime spike: passed (2026-12-31)
The script was throwaway, in the session scratchpad, and nothing was committed. Tokens were HS256 JWTs signed with Node's `crypto` using `SUPABASE_JWT_SECRET`. No secret or token was printed.

**The secret.** `SUPABASE_JWT_SECRET` verifies the anon key's own signature when used as UTF-8 text. It doesn't when base64-decoded. So Supabase uses it as plain text, as ADR-008 assumed.

**Part (a): today's policy, read-only.** Each case joined `collab:<note>` in the test workspace `c6c70775…` with claims `sub`, `role: authenticated`, `aud: authenticated`, `iat` and `exp`:

| Case | Result |
|---|---|
| The owner (your account), correct secret | `SUBSCRIBED`. It stayed joined after `setAuth()` with a renewed token, and rejoined after `disconnect()` and a fresh join |
| Wrong secret | Refused: `JwtSignatureError: Failed to validate JWT signature` |
| Expired | Refused: `InvalidJWTToken: Token has expired …` |
| Correct secret, a `sub` that isn't a member | Refused by today's policy (`Unauthorized …`) |

- Today's `can_access_collab_topic` also passes for the owner when simulated read-only, with `set local role authenticated` and `request.jwt.claims`.
- **Finding:** supabase-js 2.121's `accessToken` option doesn't work for Realtime here. The first join went out before the callback's token arrived, and every case was refused with the anonymous message, even with a valid token.
- **Decision for DL-T18:** the transport doesn't use `accessToken`. It calls `await supabase.realtime.setAuth(token)` before each join and again on renewal. This is the fallback named in ADR-008 decision 5. A manual token survives a reconnect.

**Part (b): claim-based policies, with the user's go-ahead.** Two temporary policies were added to the live `realtime.messages`, covering only `spike-*` topics:
```sql
create policy "spike: claim receive" on realtime.messages for select to authenticated
  using (realtime.messages.extension = 'broadcast' and realtime.topic() like 'spike-%'
    and realtime.topic() in (select jsonb_array_elements_text(coalesce(auth.jwt() -> 'collab' -> 'read', '[]'::jsonb))));
create policy "spike: claim send" on realtime.messages for insert to authenticated
  with check (… the same, with 'write' …);
```

| Case | Result |
|---|---|
| `collab.read` lists the topic | `SUBSCRIBED` |
| `collab.write` lists it, send with ack | `ok`, and a listener received it |
| Read only, send | `error`, and nothing was delivered |
| The claim lists another topic | Refused |
| No `collab` claim | Refused |

- Both policies were dropped in a `finally` block. Afterwards `pg_policies` on `realtime.messages` showed only `collab: note access receive` and `collab: note access send`.
- The one test broadcast may sit in Realtime's message partitions until Supabase cleans them up.
- **For `000015`:** the same expressions, with `like 'collab:%'` in place of `like 'spike-%'`.

**Effect on the plan:** the ADR-008 fallbacks aren't needed. DL-T2 can start.

## DL-T2 Better Auth schema check: done (2026-12-31)
- **Installed** `better-auth@~1.7.32`, which brings `@better-auth/kysely-adapter` 1.7.32. Both use the project's own `kysely` 0.29.10, with no second copy. This is the only package change.
- **Adapter call:** `database: { db: <our Kysely>, type: 'postgres' | 'mysql' | 'sqlite' }`. `type` matches `DATABASE_DIALECT` one to one, and PGlite in tests counts as `postgres`. `casing` applies only to table names, so the columns are mapped through `fields`.
- **How:** the schema came from Better Auth's own migration planner (`getMigrations` from `better-auth/db/migration`, which the `auth generate` CLI wraps), with the `profiles` mapping, on in-memory SQLite and on Postgres and MySQL compilers with no connection. The CLI is a separate npm package (`auth`), so this avoided installing it. It is a deviation from the plan's wording, with the same result.

**What Better Auth expects** (field → column, after our map):

| Table | Columns |
|---|---|
| `profiles` (user) | `id`, `full_name` (from `name`, required), `email` (required, unique), `email_verified` (required), `image`, `created_at`, `updated_at` (both required), `approved` (our extra field, required, default `false`, not writable by requests) |
| `session` | `id`, `expires_at`, `token` (unique), `created_at`, `updated_at`, `ip_address`, `user_agent`, `user_id` → `profiles.id` on delete cascade (indexed) |
| `account` | `id`, `account_id`, `provider_id`, `user_id` → `profiles.id` on delete cascade (indexed), `access_token`, `refresh_token`, `id_token`, `access_token_expires_at`, `refresh_token_expires_at`, `scope`, `password`, `created_at`, `updated_at` |
| `verification` | `id`, `identifier` (indexed), `value`, `expires_at`, `created_at`, `updated_at` |

**Findings that change the plan:**
1. **No `issuer` column in 1.7.32.** The account identity is `(provider_id, account_id)`. Sign-in looks for that pair first, so the import writes `provider_id = 'google'` and `account_id` = the Google `sub` (Better Auth's Google provider uses `profile.sub`). The spec, the senior-engineer file and the plan said "issuer"; they're corrected.
2. **Better Auth declares no unique `(provider_id, account_id)`.** `0002_expand` adds it, as planned, because the import's `insertIgnore` depends on it.
3. **Email linking:** with no matching account row, Better Auth links by lowercased email when Google says the email is verified and the local profile has `email_verified`. The spec says returning users are matched "never by email", so DL-T15 sets `account.accountLinking.disableImplicitLinking: true`. A missing account row then fails sign-in instead of linking.
4. **After-create hooks run once Better Auth's transaction commits** (`queueAfterTransactionHook`). So the "My Notes" hook can't deadlock SQLite, but the profile already exists if the hook fails. The idempotent heal at `/` (spec §5) covers that.

5. **Telemetry** (`@better-auth/telemetry`) is off unless the config or `BETTER_AUTH_TELEMETRY` turns it on. DL-T15 sets `telemetry: { enabled: false }` so an environment variable can't turn it on.
6. **Lockfile:** about 20 new packages, `jose` among them. 31 `"dev": true` flags were dropped because packages such as `zod` are now runtime dependencies too. DL-T18 adds `jose` as a direct dependency when it uses it.

**Our migration keeps its own types where Better Auth's generator differs.** The adapter accepts these:
- **Ids:** `uuid` on Postgres, because `profiles.id` is `uuid` on live and `session.user_id` and `account.user_id` must match it. `varchar(36)` on MySQL and `text` on SQLite.
- **Times:** `timestamptz` on Postgres, `datetime(3)` in UTC on MySQL (Better Auth's generator uses `timestamp(3)`, which stops in 2038), and ISO text on SQLite. On SQLite Better Auth writes `toISOString()`, the same format as `toDbTime`.
- **Booleans:** Better Auth writes 0/1 on SQLite and MySQL and `true`/`false` on Postgres, the same as `toDbBool` reads.
- **Indexed text on MySQL:** `account_id`, `provider_id`, `token` and `identifier` are `varchar(255)`. Better Auth's generator makes `account_id` and `provider_id` `text`, which MySQL can't put in a unique index.
- **`profiles.full_name` stays nullable,** as on live. Better Auth always writes a name, and live has none missing.

**Read-only check of live** (counts only): 9 profiles, none with an uppercase email, no duplicate emails ignoring case, none without a name. 9 Google identities, one per profile, and no profile without one. The unique email index and the account import have nothing to settle.

**Effect on the plan:** none on the order or size. DL-T3 is next.

## DL-T3 db foundation: done (2026-12-31)
- **Packages:** `mysql2` ^3.27.0 and `uuid` ^14.0.3. `mysql2` is added to `serverExternalPackages`, as Next's built-in list doesn't include it; `pg` and `better-sqlite3` are already on that list.
- **`src/server/db/index.ts`:**
  - `DatabaseDialect` is `postgres | mysql | sqlite`, and `readDbConfig` accepts all three. `Executor` is `Kysely<Database> | Transaction<Database>`.
  - `dialectOf(executor)` reads Kysely's adapter (`PostgresAdapter`, `MysqlAdapter`, `SqliteAdapter`), so repositories never pass the engine around. PGlite is expected to use `PostgresAdapter`; DL-T4 confirms it.
  - **MySQL:** a `mysql2` pool with `flags: ['FOUND_ROWS']`, `timezone: 'Z'`, `dateStrings: false`, 3 connections and the same TLS rule as Postgres. Each new connection runs `set time_zone = '+00:00'`, so `NOW()` is UTC too.
  - **SQLite:** `foreign_keys = ON` on every connection. A file database (not `:memory:`) also gets WAL and a 5-second busy timeout, because the dev server and the scripts share it.
  - **`portableSqlite`** wraps better-sqlite3. A `Date` is bound as `toISOString()` and a boolean as 0/1, since better-sqlite3 can bind neither.
- **`values.ts`:** `newId()` makes a UUIDv7. `toDbTime(value = now)` returns a `Date` to bind, and `fromDbTime` returns ISO 8601 in UTC from a `Date` or text. A time with no zone, such as SQLite's `CURRENT_TIMESTAMP`, is read as UTC, not local time.
- **`sql.ts`:** `insertIgnore`, `upsert` (one row), `escapeLike`, `containsText(column, term)` and `forUpdate(executor, query)` (a no-op on SQLite).
- **`src/server/errors.ts`:**
  - The typed errors `BadRequest`, `Unauthorized`, `Forbidden`, `NotFound` and `Conflict`, each with a default message that is safe to show.
  - `toActionResult` answers `{ data }` or `{ error }`. `toRouteResponse` answers JSON with `no-store`; `Forbidden` becomes 404.
  - Both call `unstable_rethrow` (still `unstable_` in Next 16.5), so `redirect()` and `notFound()` reach Next.
  - `logUnexpected` logs the tag, the error name, its code and the stack frames, never the message.
- **`schema.ts`** types all nine tables as live has them, checked read-only on 2026-12-31. A timestamp is read as `Date | string` and written as a `Date`. Columns whose live default is a function (`now()`, `gen_random_uuid()`) are required on insert, because only Postgres has those defaults. Constant defaults are `Generated`. DL-T5 adds the expand columns and Better Auth's tables.
- **Tests:** 31 new: `values`, `index` (the MySQL setup through a fake `mysql2` pool, SQLite's Date and boolean binding, foreign keys), `sql` (run on SQLite; compiled for Postgres and MySQL with a driver that answers nothing) and `errors`. The full suite passes: 259 tests. `npm run typecheck` is clean, and `next build` passes.
- **Fixture:** `testing.ts` gains `testProfile`, `testMember` and `testNote`, which fill the newly required columns. Three existing tests use them. DL-T4 replaces `createTestSchema` with the real migrations.

**Deviations from the standards file (`decisions/staff-engineer/data-layer.md`), now corrected there:**
1. **Times are bound as a `Date`, not as text.** It isn't certain that MySQL accepts the `Z` suffix, and every engine's driver handles a `Date`, SQLite's through `portableSqlite`. SQLite then stores exactly the format Better Auth writes.
2. **No `INSERT IGNORE` on MySQL.** It also turns foreign-key and data errors into warnings. `insertIgnore` uses `ON DUPLICATE KEY UPDATE <first key column> = <itself>` instead, so only a duplicate is skipped. It returns nothing: with `FOUND_ROWS`, MySQL reports a skipped duplicate as 1 row, the same as an insert.
3. **The LIKE escape character is `!`, not a backslash.** A backslash in `ESCAPE` is written `'\\'` on MySQL but `'\'` on Postgres and SQLite. `!` is the same everywhere.
4. **`forUpdate(executor, query)`** reads the engine from the executor rather than taking a dialect argument.

**Notes for later tasks:**
- **DL-T4:** a script that imports `src/server/db/index.ts` (which has `import 'server-only'`) must run with `node --conditions=react-server`, which turns `server-only` into an empty module. `values.ts` has no such import, so the seed can use `newId` directly.
- **Counts:** `count(*)` comes back as a string from Postgres (int8) and as a number from MySQL and SQLite. Always wrap it in `Number(...)`.
- **SQLite's `lower()`** folds ASCII letters only, so a search for "É" is case-sensitive in local development. Postgres and MySQL fold every letter.
- The project has no ESLint config, so lint isn't a gate.

## DL-T4 Baseline, migrator and harness: done (2026-12-31)
- **`src/server/db/migrations/`:**
  - `_types.ts` holds the column types and defaults per engine (`kit(engine)`):
    - `id`: `uuid` on Postgres, `varchar(36)` on MySQL, `text` on SQLite
    - `time`: `timestamptz`, `datetime(3)`, `text`
    - `bool`, `int`, `text`, and `longText` (`longtext` on MySQL)
    - `shortText(n)`: `varchar(n)` on MySQL, for indexed text
    - Postgres-only `now()` and `gen_random_uuid()` defaults
    - text defaults written as expressions on MySQL
    - `checkIn`, which adds nothing on SQLite
    - `tableDefaults`, for MySQL collation (below).
  - `0001_baseline.ts` creates the nine tables, in live's column order, with live's constraint and index names.
  - `index.ts` lists the migrations, and `src/server/db/migrator.ts` provides `createMigrator` and `migrateToLatest`. Kysely 0.29 exports the migrator from `kysely/migration`.
- **The baseline equals live.** It was built on PGlite and its catalog compared with live's, read-only on both sides:
  - All 54 columns (types, nullability, defaults), all 32 indexes and 29 of the 30 constraints are identical.
  - The one difference is `profiles_id_fkey` to `auth.users`, left out on purpose.
  - PGlite also lists each `NOT NULL` as a constraint, a catalog change in newer Postgres. Those rows were filtered out.
  - The SQLite schema was checked by eye: the same keys, cascades, partial indexes and descending index.
- **`npm run db:migrate`** (`scripts/db-migrate.ts`):
  - It lists every migration as applied or pending. That only reads: Kysely checks whether its table exists and creates nothing.
  - `-- --apply` runs the pending ones.
  - It prints the engine, host and database name, never credentials. A failure prints only the error's name and code, because a database message can quote row data.
  - It runs with `node --conditions=react-server` (for `server-only`) and `--env-file-if-exists=.env.local`. It also turns off Node's warning about `package.json` declaring no module type. Adding `"type": "module"` would change how the other config files load.
  - Tried on a scratch SQLite file: list, apply, list again.
- **`tsconfig.json`** gains `allowImportingTsExtensions`, so migrations and scripts import `./x.ts` as Node's type stripping needs. `noEmit` was already on.
- **Harness** (`src/server/db/testing/`, which replaces `testing.ts`):
  - `testEngines()` returns SQLite (in memory) and PGlite (in memory, with `pg_trgm`) always, and Postgres or MySQL when `TEST_POSTGRES_URL` or `TEST_MYSQL_URL` is set.
  - Postgres and MySQL get a new database per `open()`, dropped on `close()`. Every engine is built by the real migrations.
  - `testEngine(name)` gives one engine, and `clearTables(db)` empties the tables, children first.
  - Row builders: `testId(label)` gives a stable UUID, because Postgres rejects ids like `'n1'`. Also `testProfile`, `testWorkspace`, `testMember` and `testNote`.
  - `createTestSchema` is gone.
- **Packages (dev only):** `@electric-sql/pglite` ^0.6.4 and `kysely-pglite-dialect` ^1.5.0. The dialect uses `PostgresAdapter`, so `dialectOf` reports `postgres`. It runs one query at a time and reports updated rows.
- **Tests:** 289 pass, `npm run typecheck` is clean, and `next build` passes.
  - **On every engine:** `helpers.contract.test.ts` (12 cases), `docStore.contract.test.ts` (renamed from `docStore.test.ts`), and the `loadNoteAccess` and `loadWorkspaceAccess` suites.
  - **On SQLite only:** `saveWithMerge`, the image route, and the SQLite storage format in `index.test.ts`.
  - The contract suite checks:
    - constant defaults
    - UTC times to the millisecond, compared correctly
    - booleans
    - an update to the same values counting as 1 row
    - foreign keys with cascade and set null
    - role CHECKs on Postgres and MySQL only
    - exact text comparison
    - `insertIgnore`, `upsert`, `containsText` and `forUpdate`
    - rollback.
  - **One test case changed:** "a membership whose user has no profile" can't exist under live's foreign keys, so it is now "a user the database has never seen".

**Found and handled here:**
- **MySQL collation.** MySQL's default `utf8mb4_0900_ai_ci` ignores case and accents, so the tags "Lore" and "lore", or "cafe" and "café", would clash in the unique key. Postgres and SQLite keep them apart. Every MySQL table is now `utf8mb4_bin`, and a contract test checks this on every engine. Added to the staff-engineer file.
- **MySQL 8.0.13 or later** is needed: TEXT columns take defaults only as expressions, such as `default ('Untitled')`.

**For later tasks:**
- **DL-T5 and DL-T32, Supabase grants on the migrator's tables.** The first `--apply` on live creates `kysely_migration` and `kysely_migration_lock` in `public`. Supabase grants new `public` tables to `anon` and `authenticated` (the planning finding), so `000015` must revoke on those two tables as well. The alternative is Kysely's `migrationTableSchema` with a private schema.
- **DL-T32, recording the baseline as applied.** The baseline is recorded on live without running. `db:migrate` needs a `--mark-applied 0001_baseline` option for that, which inserts the row Kysely would write.
- **DL-T5 and DL-T11, search index.** `idx_notes_title_trgm` serves `title ILIKE`, not `lower(title) LIKE`, so `containsText` won't use it on Postgres. At today's size that doesn't matter. DL-T5 can replace it with `gin (lower(title) gin_trgm_ops)` on Postgres, or drop it.
- **DL-T29 and DL-T31, PGlite's version.** PGlite 0.6.4 runs Postgres 19, and live runs 17.12. CI's `postgres:17` matches live. For the drift check and the rehearsal, filter `NOT NULL` constraint rows, and pin a PGlite build on Postgres 17 if replaying the Supabase migrations shows other differences.
- **DL-T7:** the Postgres and MySQL engines have only been typechecked. Their first real run is in CI.

## DL-T5 Expand, switch and clean-up migrations: done (2026-12-31)
Nothing live was changed. The checks of live were read-only and schema-only: catalog names, definitions and counts, no rows.

- **Kysely migrations** (`src/server/db/migrations/`), registered in `index.ts`:
  - **`0002_expand`:**
    - `profiles` gains `email_verified` (default false), `image` and `updated_at`. Existing rows take `created_at`. On Postgres the default is `now()`, so the old sign-up trigger still inserts. MySQL gets a default only for the add and drops it afterwards. SQLite keeps a constant epoch default, because it can't add a NOT NULL column without one or drop a default later.
    - A unique index, `profiles_email_key`.
    - Better Auth's `session`, `account` and `verification` tables with DL-T2's types:
      - unique `token`
      - unique `(provider_id, account_id)`
      - `user_id` foreign keys with cascade, and indexes on `user_id` and `identifier`
      - no defaults: the app writes every id and time.
    - `workspaces.revision` (default 0) and `invites.role` (`varchar(16)` on MySQL, default `editor`, CHECK editor or viewer).
    - `notes.restricted` (default false).
    - The role and type CHECKs are widened to allow both the old and the new values.
    - On Postgres, `idx_notes_title_lower_trgm gin (lower(title) gin_trgm_ops)`, for `containsText`.
  - **`0003_switch`:**
    - Renames the values: `dm` → `admin`, `player` → `editor`, `campaign` → `shared`.
    - Sets `restricted = dm_only` where they differ.
    - Replaces the CHECKs with the new values only.
  - **`0004_cleanup`:** drops `idx_notes_dm_only`, then `notes.dm_only` (SQLite won't drop an indexed column), and on Postgres the old `idx_notes_title_trgm`.
  - **`_types.ts`:** gains `addCheckIn` and `replaceCheckIn`. Neither does anything on SQLite.
- **Supabase steps** (`supabase/migrations/`). None has BEGIN or COMMIT, because each runs inside its Kysely migration's transaction:
  - **`20240101000015_data_layer_expand.sql`,** after `0002`:
    - RLS on, and every grant to `anon` and `authenticated` revoked, on the three Better Auth tables.
    - `alter default privileges … revoke` on tables and sequences.
    - Drops `profiles_id_fkey`, live's name, checked.
    - Adds the policies `collab: claim receive` and `collab: claim send` on `realtime.messages`, with the spike's expressions.
    - Fills `email_verified` from `email_confirmed_at`, and `image` from `avatar_url` or `picture`. All 9 live users have both keys (key names and counts only).
  - **`20240101000016_data_layer_switch.sql`,** before `0003`:
    - First fills the same profile fields again, for anyone who signs up between expand and switch.
    - Then drops, by live's names and with IF EXISTS:
      - the 33 app-table policies
      - the 4 Storage policies
      - the old collab pair
      - the 6 triggers, including `on_auth_user_created` on `auth.users`
      - the 13 functions.
    - Then `revoke all on all tables / sequences in schema public from anon, authenticated`, which takes the column grants with it.
  - **`20240101000017_data_layer_cleanup.sql`,** after `0004`: `tags` and `note_links` go back to `replica identity default`. `000008` set FULL for the old app's `postgres_changes`, and live's publication holds no tables.
- **`supabase/rollback/data_layer_reverse_switch.sql`:**
  - **Refuses first, changing nothing,** when the old rules can't hold the data:
    - a viewer
    - a workspace with more than one admin
    - a pending viewer invite
    - no `dm_only` column (the clean-up ran).

    The refusal lists them by id only.
  - **Otherwise it restores the expanded state:**
    - It widens the CHECKs, maps the values back, and sets `dm_only` from `restricted`.
    - It recreates the 13 functions, the 6 triggers and the 39 policies from live's own definitions (`pg_get_functiondef`, `pg_get_triggerdef`, `pg_policies`, generated read-only).
    - It restores each function's EXECUTE grants: `get_invite` and `can_access_collab_topic` stay closed to `anon`.
    - It restores live's table and column grants.
    - It deletes the `0003_switch` and `20240101000016` history rows, so the switch can run again.
  - Every statement is idempotent: a second run changes nothing.
- **`src/server/db/migrateOps.ts`,** used by the script and the tests, never by the app:
  - `SUPABASE_STEPS` maps each Kysely migration to its Supabase file, to run before or after it.
  - `withSupabaseSteps` folds each Supabase step into its migration's `up()`. On Postgres, Kysely runs all pending migrations in one transaction, so a step shares it.
  - `splitSqlStatements` and `runSqlScript` run a file one statement at a time, because PGlite's query takes one statement at a time and errors then name the statement. The splitter knows quotes, `$tag$` bodies and comments.
  - Each step is recorded in `supabase_migrations.schema_migrations` (version, name and statements), so `supabase db push` won't run it.
  - `withBaselineMarked` turns the baseline into a no-op, and refuses unless the nine tables exist in `public`.
  - `planRun` decides what a run does. `reverseSwitch` runs the reverse file as one transaction.
- **`npm run db:migrate`** gains:
  - `--to <name>`, `--mark-applied 0001_baseline`, `--with-supabase` and `--reverse-switch`.
  - **It refuses:**
    - a migration with a Supabase step on a Supabase database without `--with-supabase`
    - `--with-supabase` or `--reverse-switch` on any other database
    - a baseline mark that isn't first in the run
    - an unknown or finished `--to`.
  - **Output:** the list shows each migration's Supabase step. The reverse file's own refusal is printed in full, since it holds ids only; other errors still print only the name and code.
  - Tried on a scratch SQLite file: list, apply to 0002, refusals, apply the rest.
- **The migrator's tables on Postgres live in the schema `app_migrations`** (`migrationTableSchema`). On Supabase the browser roles have no USAGE on it, so `kysely_migration` never reaches the REST API, not even while a run's transaction is still open. This settles DL-T4's first follow-up without revokes.
- **Harness:**
  - `open({ to })` stops after a named migration.
  - `clearTables` covers the Better Auth tables.
  - `src/server/db/testing/supabase.ts` is a Supabase stand-in on PGlite: Supabase's roles and default privileges; stubs of `auth`, `storage` and `realtime`; the publication; and the history table. It replays `000000`–`000014`, and DL-T31 can reuse it.
- **Tests:** 324 pass in 36 files, `npm run typecheck` is clean, and `next build` passes.
  - **`supabaseSwitch.contract.test.ts`** (PGlite, on the replay) runs these steps in order:
    1. **Before:** 39 policies, 13 functions, 6 triggers and open grants.
    2. **Expand:**
       - It is additive: every old policy, function and trigger is unchanged.
       - It adds the claim policies.
       - Better Auth's tables have RLS on and no grants.
       - There is no USAGE on `app_migrations`, and a new table gets no `anon` grant.
       - The profile fill works, and the old sign-up trigger still works.
    3. **Switch:**
       - Only the two claim policies remain, with no functions, triggers or table or column grants.
       - The values are renamed and `restricted` is copied.
       - `notes.updated_at` is untouched.
       - The CHECKs refuse `dm` and `campaign`.
    4. **Reverse refused:** a viewer plus two admins are listed, and nothing changes.
    5. **Reverse:**
       - Policies, functions with their EXECUTE grants, triggers, grants, constraints and RLS equal the expanded state exactly.
       - The values and `dm_only` are mapped back, and the history rows are gone.
       - A second run changes nothing.
    6. **Switch again, then clean-up:**
       - `dm_only` is gone, replica identity is the default, and only the new trigram index is left.
       - The reverse now refuses.

    A deliberately broken reverse file (a dropped column grant and a changed policy) fails it.
  - **`migrations.contract.test.ts`, on every engine:**
    - The old data is carried from 0001 to 0004: `updated_at` comes from `created_at`, and the roles, type and `restricted` are mapped.
    - The latest schema has the right defaults.
    - Email, Google identity and session token are each unique, and sessions and accounts cascade with their profile.
    - On Postgres and MySQL the CHECKs allow only the new names; SQLite leaves the names to the app.
    - The full MySQL DDL for 0002–0004 is checked in compiled form.
  - **`migrateOps.test.ts`:**
    - The splitter.
    - The step files exist, and none has BEGIN or COMMIT.
    - `planRun`'s refusals.
    - `withBaselineMarked`.
    - `isSupabase`.

**Deviations from the plan:**
1. **`restricted` is copied in `0003_switch` only, not in `0002_expand`.** On live, live's `notes_set_updated_at` trigger would stamp every copied note as edited at the expand, and nothing reads `restricted` before the switch. At the switch the trigger is already gone, so the copy leaves `updated_at` alone, which the test checks. The spec §9 line is annotated.
2. **The migrator's tables are in `app_migrations` on Postgres,** not in `public` with revokes (above).
3. **MySQL 8.0.19 or later** (was 8.0.13), for `ALTER TABLE … DROP CONSTRAINT` on the CHECKs. The staff-engineer file is updated.
4. **`000017` resets the replica identity.** The plan had it dropping `dm_only`, which `0004_cleanup` already does on every engine.
5. **The two Kysely policy modules moved to the new names now, not in DL-T8,** because test databases now get the switched schema:
   - `policy/notes.ts` reads `restricted`. Restricted notes are for the owner and admins. `canEditNote` refuses viewers.
   - `policy/workspaces.ts` knows owner, admin, editor and viewer.
   - Both refuse `dm` and `player`.
   - DL-T8's `can()` still replaces them.
   - `schema.ts` has the new columns and tables, and no `dm_only`.
6. **The reverse refuses on a pending viewer invite too,** because the old `redeem_invite` would make that person a player.
7. **`000016` fills the profile fields again** for anyone who signs up between the expand and the switch.

**Found on live (read-only), for later tasks:**
- **DL-T29, drift:** `20240101000008` adds `notes`, `tags` and `note_links` to the `supabase_realtime` publication, but live's publication holds no tables. The replay has them, so the drift check will report this. It is harmless: the new app uses no `postgres_changes`.
- **DL-T32, the command:**

  ```
  npm run db:migrate -- --apply --to 0002_expand --mark-applied 0001_baseline --with-supabase
  ```

  This is one transaction (the baseline recorded, `0002`, `000015`), plus Kysely creating `app_migrations` just before it.
  - **The switch (DL-T35):** `--apply --to 0003_switch --with-supabase`.
  - **The clean-up (DL-T36):** `--apply --with-supabase`.
  - **A rollback:** `--reverse-switch`.
- **DL-T32 and DL-T35, Supabase's permissions.** `postgres` on live is not a superuser and owns no Supabase table. `supautils` (4.0.1) lets it manage policies on `storage.objects` and `realtime.messages`, and drop triggers on `auth.users` (`policy_grants`, `drop_trigger_grants`). It holds TRIGGER on `auth.users`, so the reverse can recreate `on_auth_user_created`. The rehearsal can't check this on PGlite, which runs as superuser. If live refuses a statement, the whole transaction rolls back.
- **The reverse switch's known limit:** someone who first signs in after the cut-over has a profile but no Supabase Auth user, so the old app can't sign them in after a rollback.
- **DL-T7:** the MySQL DDL has been checked in compiled form only. Its first real run is in CI.

## DL-T6 Local SQLite seed: done (2026-12-31)
- **`npm run seed:local`** (`scripts/seed-local.ts`, with the fixtures in `src/server/db/seedLocal.ts`):
  - **Usage:**

    ```
    DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local [-- --reset]
    ```

    Variables on the command line win over `.env.local`.
  - **`seedTarget` refuses:**
    - any engine but SQLite, naming the dialect and never the URL
    - `:memory:`, an empty path, `.local` itself, and anything that resolves outside `<root>/.local/` (such as `./mindmap.db`, `.local/../x.db`, `/tmp/x.db` or `.localx/`).

    A relative path resolves from where the script runs, as better-sqlite3 opens it. So a `.env.local` that points at live is refused.
  - **`--reset`** deletes the file and its `-wal` and `-shm` before seeding. This happens only after the target has passed `seedTarget`.
  - **Without `--reset`,** a database that already has profiles is refused, and nothing is written.
  - **The run:** it creates `.local/`, runs every migration (`migrateToLatest`, so 0001–0004), then writes the fixtures in one transaction.
  - **Output:** the fixture users (emails and names, all made up) and the counts. When `ADMIN_USER_ID` is set, the site admin takes that id. When it isn't, the script prints the new id to set, so `/admin` works locally.
- **Fixtures:**
  - **Users:** owner, admin, editor, viewer, an unapproved user and the site admin, all `…@example.test`. Each has a personal "My Notes".
  - **Project Atlas:**
    - Members: owner, admin, editor and viewer.
    - Folders: Research with Interviews nested inside it, and Planning.
    - The restricted note "Budget".
    - A note in the trash.
    - A board with three columns and three cards, and a timeline of four notes.
    - Tags, and links including Roadmap → Budget (a link to a restricted note, for DL-T11).
    - A pending editor invite, a pending viewer invite and a used invite.
  - **Reading group:**
    - Owned by the admin user. The editor user is an admin there and the owner user a viewer, so each person also has a second role.
    - An archive folder and a folder in the trash, plus a board column and a timeline note.
  - **The site admin** belongs to no shared workspace.
  - **Ids** come from `newId()`. Positions step by 1000, as the app's own actions do. Note bodies are markdown with no Yjs state, so DocStore converts them the first time they open.
- **Housekeeping:**
  - `.local/` is added to `.gitignore`.
  - `.env.local.example` suggests `file:.local/dev.db` for SQLite.
- **Tests:** `seedLocal.contract.test.ts`, on every engine:
  - The target rules.
  - Users and approval, with the site admin from `ADMIN_USER_ID`.
  - One personal workspace each.
  - The roles in both shared workspaces.
  - The restricted note, trash, nested folders, board, timeline, the restricted link and the invites.
  - The rules on the seed: restricted for owner and admin only; viewers and the site admin can't edit; the unapproved user sees no files.
  - A second seed is refused.

  348 tests pass in 37 files, `npm run typecheck` is clean, and `next build` passes. The script was tried on `.local/dev.db`: the refusals, a seed, a refused repeat, `--reset`, and `ADMIN_USER_ID`.
- **Deviations from the plan:**
  - **It runs every migration,** not "through 0003": the harness and the app use the latest schema since DL-T5.
  - **The fixtures live in `src/server/db/seedLocal.ts`,** so the tests run them; the script is a thin wrapper.

**Found here:** in a multi-row insert, Kysely fills a column that some rows leave out with `DEFAULT` on Postgres and MySQL, but with `NULL` on SQLite, which breaks NOT NULL columns. Every row of a multi-row insert must name the same columns. Added to the staff-engineer file.

**For later tasks:** DL-T16 adds dev sessions, so these users can sign in locally without Google.

## DL-T7 CI and safety: done locally, not pushed (2026-12-31)
- **CI** (`.github/workflows/ci.yml`):
  - **Services:** `postgres:17` and `mysql:8.4`, each with a health check. MySQL's check pings over TCP, so it stays unhealthy while the image's first-start setup runs its temporary server without networking.
  - **Test step:** gets `TEST_POSTGRES_URL` and `TEST_MYSQL_URL`, so every contract test also runs on real Postgres 17 and MySQL 8.4, each test in a database of its own.
  - **Passwords:** fixed, public values (`ci-…-not-a-secret`). The containers live only as long as the job.
  - **Boundary step:** `npm run check:boundaries` runs right after `npm ci`, before the tests.
- **The boundary check** (`scripts/check-boundaries.mjs`, with `scripts/boundary-allowlist.json`):
  - **How it reads code:** with the TypeScript parser. It sees `import`, `import type` and `{ type X }`, `export … from`, `import()`, `require()` and `typeof import()`. It resolves `@/` and relative paths, so `../db` counts the same as `@/server/db`.
  - **The five staff-file rules:** `supabase`, `db`, `client-server`, `copy`, `server-only`.
  - **Two rules added:**
    - `migrations`: migrations import only `kysely`, `kysely/migration` and their own folder. This is the staff-file migration rule, and it is why migrations may skip `server-only`.
    - `node-imports`: in `scripts/` and `src/server/db/`, value imports carry their extension and never use `@/`. This would have caught the DL-T6 seed crash.
  - **The ratchet:** the check fails on an offender the list doesn't name for that rule. It also fails on a listed file that is clean, gone, listed twice, or under an unknown rule.
  - **Today's list:** supabase 42, db 4, copy 16, server-only 5, and 0 for the other three rules.
  - **Exempt:** test code (`*.test.*`, `testing.*`, `testing/`).
- **Fixed instead of listed:** `src/server/db/sql.ts` imported `./index` without `.ts`, so any script that loaded it would have crashed, as the seed did in DL-T6.
- **`vercel.json`:** `git.deploymentEnabled` is false for `claude/awesome-shtern-af3bba`, so a push builds no preview against the live database. Once merged, it's harmless on `main`, because it names only this branch.
- **Tests:** `scripts/check-boundaries.test.ts` has 16 cases, one or more per rule, plus the list comparison and the repository's own list. Vitest now also runs `scripts/**/*.test.ts`.
  - Four deliberate breaks of the checker (type-only imports, the copy words, the `//` note, the Supabase wrapper) each failed the tests.
  - From the command line: a new offender exits 1 with the file and line, and so does a clean file left on the list.
  - Overall: 364 tests pass in 38 files, typecheck is clean, `next build` passes, and `git diff --check` is clean.
- **First run on GitHub** (user: "Push and check CI"): the branch's first push, `cb7c37f`, started run [52987004856](https://github.com/emilirgi18/MindMap/actions/runs/52987004856). **Success in 1 min 35 s.**
  - Every step passed, the boundary check included.
  - **436 tests passed, against 364 locally.** The 72 extra are the contract tests on real Postgres 17 and MySQL 8.4. For example, the seed's six engine tests ran four times: 36 tests in CI against 24 locally.
  - This is the first time the migrations, helpers, policy, DocStore and seed ran on real MySQL 8.4 and Postgres 17. All passed, with no change needed.
  - **Vercel made nothing for the branch:** no deployment, status or check run, more than two minutes after the push. Earlier branch pushes each got a Preview, such as `557530e` at 04:06. So `deploymentEnabled` works.
- **Clarified in the staff file:**
  - The Supabase wrapper (`src/lib/supabase/`) counts as `@supabase/*`.
  - Test code is exempt.
  - The two added rules.
- **For later tasks:**
  - **Already shared only with tests:** the four pure Yjs helpers in `src/server/docs/` (`mergeDocs`, `saveWithMerge`, `saveRequest`, `validateState`) are listed under `server-only`. Their only other user is the client test double `src/lib/collab/testing.ts`, which runs only under Vitest, where `server-only` is empty. So they can take the import, or move to `src/lib/`.
  - **`values.ts`** is listed under `server-only` too. Every script now runs with `--conditions=react-server`, so it can take the import.
  - **`src/server/auth/currentUser.supabase.ts`** is listed under `supabase`. It moves to `adapters/supabase/` or goes away with DL-T16.

## DL-T8 Policy: done (2026-12-31)
- **`src/lib/data/roles.ts`** (shared with client components, imports nothing):
  - The lists: `ROLES`, `ASSIGNABLE_ROLES` (admin, editor, viewer), `INVITE_ROLES` (editor, viewer), `DEFAULT_INVITE_ROLE` (editor) and `WORKSPACE_TYPES`.
  - One parse function per list: `parseRole`, `parseAssignableRole`, `parseInviteRole`, `parseWorkspaceType`. Each returns the value or `null`, and refuses retired names, case variants, padding and non-strings.
- **`src/server/policy/can.ts`:**
  - **Signature:** `can(actor, action, resource?)` is pure: one `switch` over the 21 actions, with a helper for each rule family (sees note, writes note, manages invites, manages members, site). The `never` default makes a new action without a case fail to compile, and it returns false at run time.
  - **`MemberActor`** is `{ userId, workspaceId, approved, role, workspaceType }`, with role and type **as stored** (`string | null`). `can()` parses them itself, so an unapproved user, a non-member, an unknown or retired role, or an unknown workspace type is refused by the same function. DL-T9's facts query builds this actor.
  - **`SiteActor`** is `{ userId, site: true }`. It allows `site.admin`, and `workspace.delete` on a shared workspace only (`{ workspaceType }`). Nothing else: the site admin opens no notes.
  - **Per-action resource types:**
    - `{ restricted }` is required for `note.view`, `note.edit` and `note.delete`, `tag.write`, `link.write` (restricted when either end is), `timeline.write`, and `collab.receive` and `collab.send`. Leaving it out is a type error. At run time, anything but `false` counts as restricted.
    - It's optional for `note.create` and `board.write` (the columns have no note).
    - `member.manage` needs `{ targetUserId, targetRole, newRole? }`; `invite.manage` takes an optional `{ inviteRole }`.
  - **Rules beyond the spec §7 table, taken from §7's other rules and today's database policies:**
    - The owner can't manage themselves, another owner, a member with an unknown role, or a non-member, and can't give `owner` or an unknown role.
    - Invites carry only editor or viewer.
    - In a personal workspace: no invites, no member management, no leaving, no delete.
    - The owner may rename any workspace, personal ones included, as today.
  - **Out of `can()`:** whether a note is in the trash. Repositories filter `deleted_at IS NULL`, and `canEditNote` keeps its own check.
- **Thin wrappers until DL-T23:**
  - `canEditNote(facts)` is `!deleted && can(facts, 'note.edit', { restricted })`.
  - `canViewWorkspaceFiles(facts)` is `can(facts, 'workspace.view')`.
  - `loadNoteAccess` and `loadWorkspaceAccess` now also return `userId`, `workspaceId` and the workspace's type (one join more), so the facts are a `MemberActor`. `MEMBER_ROLES` and `RESTRICTED_ROLES` are gone.
- **Tests:**
  - **`matrix.test.ts`:** 388 rows, generated from compact tables:
    - every action × owner, admin, editor and viewer in a shared workspace
    - the note actions on a restricted note
    - the owner in a personal workspace
    - nine kinds of nobody × every action: unapproved, non-member, unknown, empty, `dm`, `player`, `Owner`, a `campaign` workspace, an unknown workspace
    - the site admin × every action
    - 31 special cases (owner self-management and ownership transfer, invite roles, missing facts, site deletes by type, an approved flag that isn't `true`, a fake site actor, an unknown action).
    - Three `@ts-expect-error` lines prove the compiler catches a missing or unexpected resource.
  - **Eight deliberate breaks of `can()`** each failed the matrix: restricted notes visible to everyone, viewers writing, the owner managing themselves, a missing fact failing open, the site admin deleting any workspace, approval ignored, any invite role, the owner leaving.
  - **`src/lib/data/roles.test.ts`:** 22 cases.
  - **`src/server/db/roles.contract.test.ts`:** on every engine, every listed value is stored. On Postgres and MySQL the CHECKs refuse `campaign`, `dm`, `player`, `superuser`, and admin or owner invites. SQLite stores them, which is why `parseRole` is the check there.
  - **Totals:** 775 tests in 41 files, typecheck, `next build` and `check:boundaries` (183 files) all pass.
- **Deviations from the plan:**
  - **The matrix has 388 rows,** not about 120. It is generated, and the deny rows cover every action, not a sample.
  - **The actor carries `approved`** and the stored strings, where the architect's sketch had a parsed role. So the refusals are tested in one place.
- **For later tasks:**
  - **DL-T9:** `openWorkspace` builds a `MemberActor` from its facts query and still throws `NotFound` for non-members. `can()` refusing them as well is a second line.
  - **Repositories pass the note's real `restricted`.** For a link, pass whether either end is restricted; for a board move, the card's note. The SQL still adds `restricted = false` for editors and viewers.

## DL-T9 Scopes and revision: done (2026-12-31)
- **`src/server/repos/facts.ts`, `loadWorkspaceFacts(db, userId, workspaceId)`:** the facts query, one statement. It reads `profiles.approved`, `workspace_members.role`, and `workspaces.type`, `owner_id` and `revision`, and returns `{ actor: MemberActor, ownerId, revision }`.
  - **Null** when the workspace doesn't exist, or when either id isn't a UUID.
  - **Shared:** the scopes, `readRevision` and `loadWorkspaceAccess` all use this one query.
- **`src/server/repos/scope.ts`:**
  - **`openWorkspace(db, user, workspaceId)`** returns a `WorkspaceReader`: `{ db, actor, workspaceId, ownerId, can(), require() }`.
    - The actor is narrowed to `WorkspaceActor`: approved, with a known `Role` and `WorkspaceType`.
    - Everyone else gets `NotFound`: non-members, unapproved users, unknown users, retired roles (only possible on SQLite), missing workspaces and malformed ids.
    - `require()` throws `Forbidden`.
  - **`writeWorkspace(db, user, workspaceId, fn)`** runs one transaction:
    1. `bumpRevision`; zero rows means `NotFound`.
    2. The facts, loaded on the transaction.
    3. `fn(writer)`, whose `db` is the transaction.

    Any error rolls back everything, the revision included. That covers `Forbidden` from `require()` and `NotFound` for a non-member, which is found after the bump and rolls it back.
  - **`openSite(db, user, adminUserId = process.env.ADMIN_USER_ID)`** returns a `SiteScope` with a `SiteActor`. The value is trimmed; unset or empty lets nobody in, and an empty id never matches an empty setting. No approval check, as today's admin pages.
- **`src/server/events/revision.ts`:**
  - **`bumpRevision(trx, workspaceId)`** is `revision = revision + 1`, counted in matched rows. Only `writeWorkspace` calls it.
  - **`readRevision(db, user, workspaceId)`** is the facts query plus `can(…, 'workspace.view')`, and answers `NotFound` otherwise.
- **`src/lib/data/ids.ts`, `parseId`:** accepts a UUID of any version and returns it in lower case; anything else is null. This way a malformed id is "not found" on every engine; on Postgres it would otherwise be a uuid syntax error.
- **`can.ts`** exports `ResourceArgs`, so the scopes' `can`/`require` keep the per-action resource types.
- **`loadWorkspaceAccess`** now returns the facts query's actor. `policy/workspaces.ts` no longer imports `@/server/db/values`, so it is off the `db` list in `scripts/boundary-allowlist.json` (db: 3 left).
  - One visible change: a non-member's facts now carry the workspace type. They are still refused, because the role is null.
- **Tests:**
  - **`scope.contract.test.ts`:** 18 cases per engine.
    - Each role is let in with its facts, and so is a personal workspace; upper-case ids are accepted; everyone else gets `NotFound`.
    - `can`/`require`.
    - The bump: once, committed, returning `fn`'s value. It rolls back on a throw, on `Forbidden`, and on `NotFound` without running `fn`.
    - Four concurrent read-wait-write calls all land, with the revision up 4.
    - `readRevision` for members, `NotFound` for others, and moving with writes.
    - `openSite`.
  - **`ids.test.ts`:** 14 cases. `workspaces.test.ts` adds missing workspaces and malformed ids.
  - **Six deliberate breaks of `scope.ts`:**
    - **Four failed the tests:** no bump, no membership check, `require` that never refuses, and facts read outside the transaction.
    - **The empty-setting guard** was missed at first. An empty-id case was added, and it now fails.
    - **Bump after `fn`** passes locally, because SQLite and PGlite run one transaction at a time (the PGlite dialect queues connections). Only Postgres and MySQL, in CI, can show it: the concurrent test would lose letters there.
  - **Totals:** 825 tests pass (1 skipped: the retired role is SQLite-only), in 43 files. Typecheck, `next build` and `check:boundaries` (189 files) pass.
- **CI** (user: "Push and check CI"): `cb7c37f..60777c9` pushed, and run [53007738970](https://github.com/emilirgi18/MindMap/actions/runs/53007738970) passed in 1 min 53 s.
  - **940 tests:** 937 passed and 3 were skipped.
  - **`scope.contract.test.ts` ran 72 tests,** 18 on each of the four engines. The three skips are the SQLite-only retired-role case.
  - **The four concurrent writes landed on real Postgres 17 and MySQL 8.4,** each seeing the others, with the revision up by 4.
  - **No lock errors:** the log has no serialization failure, deadlock or lock-wait timeout.
  - **Vercel built nothing** for the branch.
  - **Not observed:** the test failing with the bump moved after `fn`. That would need a deliberately broken push, and a new branch would get a Vercel preview against the live database, so the failure case rests on how row locks work.
- **For later tasks:**
  - **Repositories (DL-T10 on)** take a `WorkspaceReader` or `WorkspaceWriter` and use `scope.db`. Inside `fn`, never use the outer `db`: on SQLite and PGlite that waits forever for the connection the transaction holds.
  - **Writers call `scope.require(action, facts)`** before they write.

## DL-T10 Notes and folders: done (2027-01-01)
- **`src/lib/data/types.ts`** is type-only, for client components. `TreeNote` is `{ id, title, folder_id, restricted, updated_at }`, with `updated_at` as ISO text. `TreeFolder` is `{ id, name, parent_id }`.
- **`src/lib/data/names.ts`:**
  - `parseName(value, max)`: trimmed, 1 to `max` characters, no control characters.
  - `parseTitle(value)`: kept as typed, spaces included, since the title saves while the user types. Empty is allowed, because screens show "Untitled". At most 500 characters, no control characters.
  - The limits: `FOLDER_NAME_MAX` is 80, as the sidebar's name field; `NOTE_TITLE_MAX` is 500. Defaults are "Untitled" and "New folder".
- **`src/server/repos/shared.ts`:**
  - `seesRestricted(w)`: whether the actor is an owner or admin.
  - `expectOne(result)`: exactly one matched row, else `NotFound`.
- **`src/server/repos/notes.ts`:**
  - **`listTree(w)`:** the workspace's notes outside the trash, with `restricted = false` unless the actor sees restricted notes. Newest edit first, then id; at most 200 (`TREE_NOTE_LIMIT`, as the layout today).
  - **`create(w, { title?, folderId?, restricted? })`:** checks `note.create` with `{ restricted }`, plus `note.restrict` when restricted. The folder must be live and in this workspace. It returns the new id.
  - **`rename`, `move`, `setRestricted` and `softDelete`** share one `update()`:
    - It names the id, the workspace and `deleted_at IS NULL`, plus `restricted = false` for editors and viewers.
    - It sets `updated_at` and expects one matched row.
    - So an editor gets `NotFound` for a restricted note, as if it weren't there. Viewers get `Forbidden` from `require`.
  - **The note isn't read before a write.** `require('note.edit', { restricted: false })` refuses viewers, and the SQL condition covers restricted notes. One statement, no read-then-write.
- **`src/server/repos/folders.ts`:**
  - **`list(w)`:** live folders, oldest first (`created_at`, then id), for every member.
  - **`requireLiveFolder(w, id)`** returns the parsed id of a live folder in this workspace, else `NotFound`. Notes use it to create and move.
  - **`create(w, { name?, parentId? })` and `rename`** check `folder.write` and pass names through `parseName`.
  - **`setParent(w, id, parentId | null)`:** both folders must be live and in this workspace. It answers `BadRequest` when the folder is the new parent or above it.
    - The walk is `WITH RECURSIVE … UNION`, up from the new parent through this workspace's live folders.
    - `UNION`, not `UNION ALL`, so a loop already stored ends the walk.
  - **`softDelete(w, id)`** marks only the folder.
- **No races:** every write runs after `writeWorkspace` has bumped the revision and holds the workspace's row lock. So the folder checks and the loop check can't race another write to the same workspace.
- **Deviations from the plan:**
  - **Deleting a folder isn't recursive.** The plan says both "marks the folder and its descendants" and "exactly as `deleteFolder` does today (read it first)". Today's `deleteFolder` marks only the folder. Its folders and notes stay, and `buildNoteTree` draws them at the top level. I followed today's behaviour: nothing restores a folder, and a recursive delete would hide notes that stay visible today. **For the user, before the sidebar is wired:** keep this, or put the contents in the trash too.
  - **The loop check walks no further than a folder in the trash.** That isn't in the plan. It matches `wouldNestInItself`, which sees only live folders today, so the server allows the moves the sidebar's menus offer. The first draft walked through the trash; a test now covers this case.
  - **Name limits:** 80 characters for folders. 500 for titles, which have no limit today; this wasn't checked against live titles, because a read-only count needs a go-ahead.
  - **Errors:** a name or title that fails the check is `BadRequest`. A missing, trashed, malformed or other-workspace id is `NotFound`.
- **Tests:**
  - **`notes.contract.test.ts`:** 14 cases per engine.
  - **`folders.contract.test.ts`:** 11 cases per engine.
  - **`names.test.ts`:** 19 cases.
  - **The fixture, `src/server/repos/testing/fixture.ts`:** two shared workspaces. `W` has one member of each role; `OTHER` has only the owner. It provides `write()`, and `addFolder` and `addNote`, which name every column.
  - **Fifteen deliberate breaks; 14 failed the tests.** Caught: no restricted filter on the list or on writes, no workspace filter, the trash not skipped, `updated_at` not set, a move's folder not checked, no limit, a trashed folder accepted, no loop check, the walk joined wrong, the walk going through the trash, folder delete in any workspace, trashed folders listed, viewers renaming. **Missed:** dropping the extra `note.restrict` check on create, because `note.create` with `{ restricted: true }` already refuses editors. The matrix covers both rules.
  - **Totals:** 894 passed and 1 skipped (895) in 46 files. Typecheck has 0 errors, and `next build`, `check:boundaries` (198 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4, where the recursive query and the 205-row test run on the next push [go-ahead].
- **For later tasks:**
  - **DL-T11:** links, tags and search reuse `seesRestricted` and `expectOne`. The graph filters both ends of a link.
  - **Wiring the sidebar:** the layout's `NoteListItem` still has `dm_only`, so switching it to `listTree` maps `restricted`. The routes map `BadRequest`, `NotFound` and `Forbidden`.

## DL-T11 Links, tags and search: done (2027-01-01)
- **Visible means:** in this workspace, outside the trash, and unrestricted unless the actor is an owner or admin. `notes.requireVisibleNote(w, id)` returns `{ id, restricted }` for such a note, else `NotFound`. Links, tags and search all use it or the same conditions.
- **`src/server/repos/links.ts`:**
  - **`forNote(w, noteId)`** returns `{ links, backlinks }` as `{ id, title }`, sorted by title. A link is listed only when its other end is visible. Today a link to a trashed or restricted note showed as "Untitled", and only the source note was checked (spec §7, "slightly tighter").
  - **`graph(w)`:** the 500 most recently edited visible notes (`GRAPH_NOTE_LIMIT`, as today's graph page), as `{ id, title, folder_id, restricted }`. Links join `notes` at both ends, each end filtered, and links to a note past the limit are dropped.
  - **`add(w, source, target)`** uses `insertIgnore` on `(source_id, target_id)`; adding a link that exists changes nothing.
  - **`remove(w, source, target)`:** removing a link that's already gone changes nothing, as today. Another tab may have removed it.
  - **Checks for both:**
    - `link.write` on an unrestricted note first, which refuses viewers before anything is read.
    - Then both ends must be visible.
    - Then `link.write` with `restricted` set when either end is.
    - So an editor gets `NotFound` for a restricted end; owners and admins may link it.
  - **Self-links are allowed,** as today.
- **`src/server/repos/tags.ts`:**
  - **`forNote(w, noteId)`:** the note's names, sorted.
  - **`forNotes(w, noteIds)`:** `{ note_id, name }` for the sidebar and the search palette, at most 200 ids (`TREE_NOTE_LIMIT`). Ids that aren't UUIDs or aren't visible are left out.
  - **`workspaceNames(w)`:** every name on visible notes, once each, for the suggestions as you type.
  - **`change(w, noteId, { add, remove })`** returns the note's tags afterwards.
    - Changes merge, as today's add-or-delete calls do, so a tab that hadn't seen another tab's new tag doesn't remove it.
    - At most 50 names per call (`TAG_CHANGE_MAX`). A name in both lists is removed.
    - The checks follow the same order as links.
- **`src/lib/data/names.ts`:** `parseTag` trims and lower-cases, as `TagsPanel` does today. A tag is 1 to 100 characters (`TAG_NAME_MAX`, the column's `varchar(100)` on MySQL), with no control characters.
- **`src/server/repos/search.ts`:**
  - **`titles(w, text, { exclude? })`:** titles containing the text, ignoring case, through `containsText`. `%`, `_` and `!` match themselves. Newest edit first, at most 20 (`SEARCH_LIMIT`).
    - Empty text, or text longer than a title can be, finds nothing.
    - `exclude` takes at most 200 ids, such as the note itself and the notes it already links to, so the limit still holds after them.
  - **`byTitle(w, title)`**, for wikilinks: the id of the one visible note with exactly that title, ignoring case. Null for none or more than one, as today, where an ambiguous title stays unresolved.
- **`src/server/db/sql.ts`:** new `equalsTextIgnoringCase(column, text)`, which is `lower(col) = lower(?)`. Both sides fold on the database, so each engine agrees with itself. Today's wikilink lookup used `ilike` with the title as the pattern, so a `%` or `_` in a title acted as a wildcard.
- **`src/lib/data/types.ts`** adds `NoteTitle`, `NoteLinks`, `GraphNote`, `GraphLink`, `Graph` and `NoteTag`.
- **Deviations from the plan:**
  - **`byTitle` and `equalsTextIgnoringCase` are new.** The wikilink extension needs an exact-title lookup, and the plan had only the contains search.
  - **Search uses `!` as its escape character,** not a backslash, as changed in DL-T3.
  - **Tags change by adding and removing,** not by replacing the list, so concurrent edits merge as they do today.
  - **The note's graph panel** reads every note today, with no limit of its own. Through `graph(w)` it gets the 500 most recent, the same as the graph page.
  - **Link lists are sorted by title.** Today they came in stored order.
- **Tests:**
  - **`links.contract.test.ts`:** 8 cases per engine, including 503 notes for the graph limit.
  - **`tags.contract.test.ts`:** 9 per engine, including a 100-character `é` name for MySQL's `varchar(100)`.
  - **`search.contract.test.ts`:** 7 per engine.
  - **`helpers.contract.test.ts`:** one case more, for `equalsTextIgnoringCase`. **`names.test.ts`:** 8 `parseTag` cases.
  - **The fixture** gains `noteRow` (for multi-row inserts with every column named), `addLink` and `addTags`.
  - **Twenty deliberate breaks:** 18 failed the tests.
    - **Caught:** the other end's restricted, trash or workspace filter dropped; links past the limit kept; a link's target not checked; viewers allowed to link or tag; restricted notes visible through `requireVisibleNote`; restricted tags in `forNotes`; trashed notes' names and duplicates in `workspaceNames`; names not lower-cased; remove skipped; restricted notes in search; no search limit; `exclude` ignored; the first of two titles taken; `LIKE` instead of equality.
    - The two viewer breaks were missed at first, because the second check also refuses viewers. A case now proves a viewer gets `Forbidden` even for a note they can't see, and both fail.
    - **Missed:** the graph's SQL filters on the target's restricted flag and workspace. The final step keeps only links between the notes shown, and those are visible, so the result is the same. The SQL filters only limit the rows read.
  - **Totals:** 951 passed and 1 skipped (952) in 49 files. Typecheck has 0 errors, and `next build`, `check:boundaries` (204 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4 (DL-T10 and DL-T11), on the next push [go-ahead].
- **Known limit:** on SQLite, `lower()` folds ASCII letters only, so locally "CAFÉ" doesn't find "café". Postgres and MySQL fold them.
- **For later tasks:**
  - **DL-T12:** the board and timeline take a note's restricted from `requireVisibleNote`, with the same check order.
  - **Wiring:** the panels show "Untitled" for an empty title, as today; the repositories return titles as stored.

## DL-T12 Board and timeline: done (2027-01-01)
- **Shared rules for both:**
  - **The server numbers positions** (0, 1000, 2000…, `POSITION_STEP`), as the screens do today. No position comes from a request: a reorder sends ids in order.
  - **Every note write sets `updated_at`,** as the old `notes_set_updated_at` trigger did on every update (spec: "Repositories set `notes.updated_at` on every note write"). So a drag stamps the moved notes as edited, as today.
  - **Ordered lists go through `parseOrder`** (`repos/shared.ts`). An id that isn't a UUID is `NotFound`, an id listed twice is `BadRequest`, and at most 500 ids are taken (`ORDER_MAX`).
  - **`notes.requireVisibleNotes(w, ids)`** loads every listed note in one query. It answers `NotFound` unless all are visible, and says whether any is restricted, for the second check.
  - **Each update is counted,** so a short one is `NotFound` and the transaction rolls back.
- **`src/server/repos/board.ts`:**
  - **`read(w)`:** the columns, ordered by position, then creation, then id. The cards are the visible notes in one of this workspace's columns, as `{ id, title, excerpt, restricted, kanban_column_id, kanban_position, tags }`.
    - `excerpt` comes from today's `excerpt()` in `src/lib/utils.ts`, so the body isn't sent.
    - Cards are sorted in code, with a NULL position counting as 0 as on the board today; engines disagree on where NULLs sort.
    - A note of this workspace left in another workspace's column from before S-R2-1 doesn't show.
  - **Columns:**
    - **`createColumn(w, name)`** adds the column after the last one, or at 0 in an empty workspace.
    - **`renameColumn`** checks names with `parseName`, 1 to 60 characters (`COLUMN_NAME_MAX`, as `ColumnDialogs`).
    - **`deleteColumn(w, id)`** first takes the column's notes in this workspace off the board (column and position cleared, `updated_at` set), restricted ones included, since the column is gone for everyone. Then it deletes the column, counted; `NotFound` rolls the first step back.
    - **`reorderColumns(w, ids)`:** every id must be this workspace's. Columns left out keep their positions, as today.
    - All of these check `board.write`, which has no note.
  - **`placeCards(w, columnId, noteIds)`** is a drag: the listed cards fill the column in order, the moved card included.
    - The column must be this workspace's, and every card a visible note already on the board.
    - So a list from a tab that missed another's change fails whole, where today it would put back a card someone had taken off.
  - **`setCardColumn(w, noteId, columnId | null)`** is the note page's setting. It puts the note after the column's last card, hidden cards included, or takes it off the board. Choosing the column it's already in changes nothing.
- **`src/server/repos/timeline.ts`:**
  - **`read(w)`:** visible notes on the timeline in order, with excerpts and tags.
  - **`add(w, noteId)`** puts the note after every note of the workspace on the timeline, hidden ones included. A note already on it stays where it is; today it moved to the end, but the note page only offers add when it's off.
  - **`remove(w, noteId)`:** removing a note that's already off changes nothing.
  - **`reorder(w, noteIds)`:** each must be a visible note on the timeline, so a stale list fails whole. Notes left out, such as restricted ones an editor can't see, keep their positions.
- **Checks:** the same order as links and tags. The action is checked on an unrestricted note first (viewers are refused before anything is read), then the notes are loaded, then the action is checked with their real `restricted`.
- **Also new:** `COLUMN_NAME_MAX` in `names.ts`; `Board`, `BoardColumn`, `BoardCard` and `TimelineItem` in `types.ts`.
- **Deviations from the plan:**
  - **The screens' own positions aren't taken.** `reorderKanbanNotes` took `{ noteId, columnId, position }`. `placeCards` takes the column and the ids in order, which is all the board sends.
  - **Stale lists fail.** Reorders refuse notes that are no longer on the board or the timeline, rather than putting them back.
  - **Column colours are read, not written.** Nothing on screen sets one.
- **Tests:**
  - **`board.contract.test.ts`:** 16 cases per engine. Among them: NULL positions ordered the same on every engine, a column in an empty workspace, a stale stored column from another workspace, and deleting a column that holds another workspace's note. That note is left unwritten, and the foreign key clears its column.
  - **`timeline.contract.test.ts`:** 7 per engine.
  - **The fixture** gains `addColumn` and note fields for `body`, the column and both positions.
  - **Twenty-six deliberate breaks; 25 failed the tests.**
    - Two more were missed at first: unassigning notes in any workspace, and viewers taking notes off the timeline. Each got a case, and both fail now.
    - One break only stopped the file compiling, so it was redone as a real one.
    - **Missed:** dropping the restricted filter on the board's tag query. Those tags attach only to cards, and restricted cards are already left out, so nothing changes.
  - **Totals:** 997 passed and 1 skipped (998) in 51 files. Typecheck has 0 errors, and `next build`, `check:boundaries` (208 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4 (DL-T10 to DL-T12), on the next push [go-ahead].
- **Tooling note:** `npx prettier` has no project config here and rewrote a file with double quotes and semicolons. That file was rewritten by hand, and prettier isn't used.
- **For later tasks:**
  - **DL-T13:** members, invites and the site follow the same pattern: `require` first, then work counted in matched rows.
  - **Wiring:** the board's `onMoveCard` sends `placeCards(target.id, target.cards.map(id))`. `BoardPanel` uses `setCardColumn` and `timeline.add`/`remove`.

## DL-T13 Members, invites and site: done (2027-01-01)
- **`src/server/repos/members.ts`:**
  - **`list(w)`:** every member sees it, with names and emails, as today. Owner first, then admins, editors and viewers, each by name (or email when there's no name). A role that isn't known sorts last.
  - **`changeRole(w, userId, role)`:**
    - The role is parsed with `parseAssignableRole` (admin, editor or viewer), else `BadRequest`.
    - The target must be a member here, else `NotFound`.
    - Then `member.manage` is checked with the target's stored role and the new one. So it's owner-only, in a shared workspace, never the owner's own row or another owner's.
    - The update names the workspace and is counted.
  - **`remove(w, userId)`:** the same checks, then the membership is deleted.
  - **`leave(w)`:** `member.leave`, so anyone but the owner. This is new: nothing on screen lets a member leave today.
- **`src/server/repos/invites.ts`:**
  - **`listPending(w, now?)`:** `invite.manage` (owner and admins of a shared workspace). Invites not used and not expired (`expires_at > now`, a bound time, not the database's `now()`), newest first, with their tokens for the copy link.
  - **`create(w, role = 'editor', now?)`:**
    - The role is parsed with `parseInviteRole` (editor or viewer), else `BadRequest`. Then `invite.manage` is checked with `{ inviteRole }`.
    - The token is `crypto.randomUUID()`. It's random, unlike `newId()`, which is time-ordered, because the token is the whole secret.
    - It expires after 7 days (`INVITE_DAYS`); the old database policy allowed 8.
  - **`revoke(w, inviteId)`:** deletes this workspace's invite, counted.
  - **Redeeming an invite stays for DL-T14,** since it approves the user and adds the membership together.
- **`src/server/repos/site.ts`:** each function checks `site.admin` again, on top of `openSite`.
  - **`users(s)`:** every profile, newest first.
  - **`setApproved(s, userId, approved)`:** sets `approved` and `updated_at`, in a transaction, counted. The site admin can't take their own access away (`BadRequest`).
  - **`workspaces(s)`:** shared workspaces, newest first, with the owner's name and email, a member count and a note count. Both counts are subqueries, so a big workspace still counts right. The note count includes the trash, as today's page (service role) does.
  - **`invites(s)`:** the latest 200 (`SITE_INVITE_LIMIT`), with the workspace's name and the creator's name and email.
  - **`revokeInvite(s, id)`:** deletes any workspace's invite, in a transaction, counted.
  - **Deleting a workspace stays for DL-T14,** because the images are removed after the commit.
- **`src/lib/data/types.ts`** adds `Member`, `PendingInvite`, `SiteUser`, `SiteWorkspace` and `SiteInvite`. Times are ISO text.
- **Deviations from the plan:**
  - **`leave` is new on the server,** with no control on screen yet.
  - **The invite's role** is chosen when creating it. Today every invite adds a `player`, which the switch turns into an editor.
  - **`setApproved` lives in `site.ts`.** DL-T14's `setUserApproved` can call it.
- **Tests:**
  - **`members.contract.test.ts`:** 10 cases per engine. One of them changes and removes a member who also belongs to another workspace, and checks the other membership is untouched.
  - **`invites.contract.test.ts`:** 8 per engine, with a fixed `now`, and an invite expiring exactly then isn't listed.
  - **`site.contract.test.ts`:** 7 per engine, with 205 invites for the limit.
  - **Thirty deliberate breaks; 28 failed the tests.**
    - **Two were missed at first:** a role change and a removal without the workspace condition. They would have changed or removed that person in every workspace. The case above was added, and both fail now.
    - **Missed, equivalent:** lower-casing names before sorting, since `localeCompare` already ignores case for these names. Also dropping the membership check in `target()`, since the counted update still answers `NotFound`.
  - **Totals:** 1047 passed and 1 skipped (1048) in 54 files. Typecheck has 0 errors, and `next build`, `check:boundaries` (214 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4 (DL-T10 to DL-T13), on the next push [go-ahead].
- **Test note:** the fixture's ids are `testId('<label>-admin')` and the like. A suite adding its own users must pick other labels (`site-admin` clashed on `profiles.email`).
- **For later tasks:**
  - **DL-T14:** `redeem` locks the invite with `forUpdate`, then approves the user, then `insertIgnore`s the membership with `invite.role`, then sets `used_at`. `deleteWorkspace` is the site admin's or the owner's (`workspace.delete`), then removes the images.
  - **Wiring:** the members page's role menu now offers admin, editor and viewer, and the invite form a role.

## DL-T14 Services: done (2027-01-01)
- **`src/server/services/workspaces.ts`:**
  - **`createPersonalWorkspace(db, userId)`:** "My Notes" (`PERSONAL_WORKSPACE_NAME`), type `personal`, with the owner's membership, as `handle_new_user` made it.
    - It finds the workspace on later calls instead of making another, so the sign-up hook and the home page's healing can both call it.
    - It locks the profile row first, so two calls at once make one workspace.
    - `NotFound` when there's no profile. Approval isn't needed, as today: everyone gets a personal workspace at sign-up.
  - **`createSharedWorkspace(db, user, name)`:**
    - The name is parsed with `parseName` against `WORKSPACE_NAME_MAX` (80, the dialog's limit), else `BadRequest`.
    - The user must be approved (`Forbidden` otherwise), as `create_campaign_workspace` checked.
  - **`deleteWorkspace(db, user, workspaceId, storage, adminUserId?)`:**
    - The site admin (through `openSite`) may delete a shared workspace. They lock the row with `forUpdate`, then `workspace.delete` is checked with its type.
    - Anyone else goes through `writeWorkspace`: `workspace.delete` means its owner, and only a shared one. A non-member gets `NotFound`, any other member `Forbidden`.
    - The delete names `type = 'shared'`, so a personal workspace is never deleted, whoever asks.
    - Everything in the workspace goes by cascade: members, folders, the board, notes with their links and tags, and invites. The tests count each table.
    - After the commit it removes `<id>/images` through the StoragePort. A storage failure is logged and reported in `images.error`, and the workspace stays deleted, as today.
- **`src/server/services/invites.ts`:**
  - **`peek(db, token, now?)`:** `'open'`, `'used'` or `'expired'`, or null when the token isn't a link to a shared workspace. Used is reported before expired, as the invite page checks today. An invite expiring at exactly `now` has expired, the same as `redeem` sees it.
  - **`redeem(db, user, token, now?)`:** one transaction.
    1. It finds the invite, then locks its workspace's row, then the invite (`used_at` null and `expires_at > now`).
    2. The workspace must be shared.
    3. The user is approved, if they weren't already.
    4. The membership is added with the invite's role by `insertIgnore`, so an existing member keeps their role, as today.
    5. `used_at` is set, for a member too, as today.
    - It returns the workspace id. Anything unusable is `NotFound`, and the page peeks to say why.
- **`src/server/services/account.ts`:** **`deleteAccount(db, userId, storage)`** deletes the personal workspace, then the profile, in one transaction.
  - The foreign keys do the rest. Memberships, sessions, sign-in accounts and the invites they made go. Shared workspaces they own stay, with no owner, and notes they wrote stay, with no author.
  - After the commit it removes the personal workspace's images.
  - No screen calls it.
- **`src/server/storage/index.ts`** starts the StoragePort.
  - It holds only `removePrefix`, plus `workspaceImagePrefix(id)` and `removeWorkspaceFiles(storage, id)`, which runs after a commit, logs a failure and never throws. A thrown error is reported by its name only.
  - DL-T17 adds the upload and read URLs and the Supabase adapter. `removeWorkspaceImages` moves into that adapter.
- **`repos/scope.ts`** exports `isSiteAdmin(user, adminUserId?)`, and `openSite` uses it.
- **`names.ts`** gains `WORKSPACE_NAME_MAX` (80) and `PERSONAL_WORKSPACE_NAME`. **`types.ts`** gains `InviteState`.
- **Deviations from the plan:**
  - **No `deleteNote`, `deleteFolder` or `setUserApproved` service.** The actions will run `writeWorkspace` with `notes.softDelete` or `folders.softDelete`, and `openSite` with `site.setApproved`. DL-T10 and DL-T13 built and tested those, and a wrapper would add nothing. They were services in the plan only because today's code needs the service role.
  - **`redeem` locks the workspace row before the invite.** The plan locked the invite by token. Every other write locks the workspace row first (`writeWorkspace` bumps it, `deleteWorkspace` locks it), so taking the locks in the same order means a redemption can't deadlock with a delete or a revoke on Postgres or MySQL.
  - **One `deleteWorkspace` for the owner and the site admin,** chosen by `isSiteAdmin`.
  - **The workspace name limit (80)** is new on the server: today's RPC took any length. It isn't checked against live names [go-ahead for a read-only count]. A longer name already there still shows, but it couldn't be saved again.
- **Tests** (`src/server/services/*.contract.test.ts`, with `fakeStorage()` from `src/server/storage/testing.ts`):
  - **`workspaces`:** 13 per engine.
    - It checks two personal workspace calls at once make one.
    - It checks the images are removed after the row has gone, with the storage call looking for the row.
    - It covers a failing and a throwing storage.
    - Without `ADMIN_USER_ID` the site admin is anyone else.
  - **`invites`:** 8 per engine, including two people racing for one link, where exactly one gets in.
  - **`account`:** 4 per engine.
  - **Only Postgres and MySQL can prove the race tests** (two calls at once making one personal workspace; one person winning a link). SQLite and PGlite run one transaction at a time, so the tests pass there whether or not the locks are taken.
  - **Thirty-two deliberate breaks; 29 failed the tests.** The three misses give the same answer either way:
    - dropping `type = 'shared'` from the workspace delete, a second check behind `workspace.delete`, which refuses personal workspaces on both paths first;
    - dropping the profile check in `redeem`, where the approval's counted update still answers `NotFound`;
    - dropping the profile check in `deleteAccount`, where the profile's counted delete still answers `NotFound`. The locked read stays for the lock.
  - **Totals:** 1097 passed and 1 skipped (1098) in 57 files. Typecheck has 0 errors, and `next build`, `check:boundaries` (222 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4 (DL-T10 to DL-T14), on the next push [go-ahead].
- **For later tasks:**
  - **DL-T15:** the sign-up hook calls `createPersonalWorkspace`. DL-T2 had already found that Better Auth runs `user.create.after` once its own transaction commits, so the call can't wait forever on SQLite. DL-T15's tests confirm it.
  - **Wiring:** the invite page calls `peek`, then `redeem`, then redirects to the workspace. The admin page and the owner's settings call `deleteWorkspace` with the StoragePort from DL-T17.

## DL-T15 Better Auth instance and AuthPort: done (2027-01-01)
- **`src/server/auth/betterAuth.ts`:**
  - **`createAuth(config)`** builds the instance from `authOptions(config)`:
    - the database is our Kysely, with `dialectOf(db)` as its type;
    - users are in `profiles` (`name` → `full_name` and the time columns), and sessions, accounts and verifications are in DL-T5's tables with their snake_case columns;
    - `approved` is an extra field, boolean, default `false`, `input: false`;
    - ids come from `newId()` (UUIDv7);
    - the session's cookie copy lasts `SESSION_CACHE_SECONDS` (300);
    - Google is the only sign-in, and email and password sign-up is off;
    - `accountLinking.disableImplicitLinking` and `telemetry.enabled: false` are set;
    - `trustedOrigins` is the base URL, with the `nextCookies()` plugin.
  - **The sign-up hook** calls `createPersonalWorkspace(db, user.id)` after Better Auth's transaction. A failure is logged by name only, and the sign-up stands; the home page makes the workspace later (DL-T16).
  - **`disableOriginCheck: false` is set explicitly.** Better Auth skips its origin and `callbackURL` checks when `NODE_ENV` is `test` or `TEST` is set. Saying it in the config keeps them on in every environment, tests included. A test proves that a sign-in asking to come back to another site gets 403. It got 200 before the line was added.
  - **Logging:** Better Auth's warnings and errors go to `console.error` with `[auth]`. An error object among them goes through `logUnexpected` (name, code and stack only), per the staff rule.
  - **`readAuthConfig(env)`** reads `BETTER_AUTH_SECRET` (at least 32 characters), `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, trimmed. A failure names the missing variables, never a value.
  - **`getAuth()`** makes one instance on first use, kept on `globalThis`, so `next build` needs none of the variables.
- **`src/app/api/auth/[...all]/route.ts`:** `toNextJsHandler` over `getAuth().handler`, with `force-dynamic` and the Node runtime. The build lists it as a dynamic route.
- **The AuthPort:**
  - **`index.ts`** adds `requireUser()`, which throws `Unauthorized`, and `SignedInUser`, which adds `email`, `name` and `approved` to `CurrentUser`. Its `approved` is the session cache's copy, for screens only, since the scopes read it fresh.
  - **`currentUser.betterAuth.ts`:** `userFromHeaders(auth, headers)`, and `getCurrentUser()` over `headers()`.
- **`.env.local.example`** documents the four variables and the Google redirect URI, `<BETTER_AUTH_URL>/api/auth/callback/google`.
- **Deviations from the plan:**
  - **The AuthPort still answers with Supabase.** `index.ts` keeps exporting `currentUser.supabase`, because sign-in still goes through Supabase. If Better Auth answered now, the note document route would turn away every signed-in local user until DL-T16. DL-T16 moves sign-in over and changes that one import, and `requireUser` follows whichever adapter it is.
  - **`CurrentUser` stays `{ id }`.** The architect's `{ id, email, name, approved }` is `SignedInUser`, which Better Auth's adapter returns. The scopes and every test need only the id.
- **Tests:**
  - **`betterAuth.contract.test.ts`:** 8 per engine, so Postgres and MySQL check the field mapping in CI. They use Better Auth's `testUtils` plugin for sessions, not a Google round trip.
    - A sign-up lands in `profiles`, not approved, with a UUIDv7 id and a lowercase email, and gets "My Notes".
    - Sessions land in `session`.
    - `update-user` changes the name but never `approved`, through the HTTP handler and through `auth.api`.
    - Email sign-up is refused.
    - The AuthPort reads approval as the database has it, a blank name as null, and no session or a forged cookie as null.
    - A Google sign-in starts with this site's callback and a state. A foreign `callbackURL` gets 403.
    - The linking, telemetry and cookie cache settings are checked.
  - **`betterAuth.hook.test.ts`:** on SQLite, with `createPersonalWorkspace` mocked to fail, the user is kept and the log has no error message.
  - **`betterAuth.test.ts`:** `readAuthConfig`.
  - **Fifteen deliberate breaks; all failed the tests.** Two got through at first, a hook failure that escapes and a blank name kept; the hook test and the blank name check were added for them.
  - **Totals:** 1117 passed and 1 skipped (1118) in 60 files. Typecheck has 0 errors, and `next build` (with no auth variables set), `check:boundaries` (228 files) and `git diff --check` pass.
  - **Not run yet:** Postgres 17 and MySQL 8.4 (DL-T10 to DL-T15), on the next push [go-ahead].
- **For DL-T16:**
  - **Needs from the user:**
    - the localhost redirect URI in Google Cloud: `http://localhost:3000/api/auth/callback/google`;
    - `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `.env.local`.
  - **Then:** change the AuthPort's import to `./currentUser.betterAuth`, have `/` call `createPersonalWorkspace` when the workspace is missing, and do a real Google round trip.

## DL-T16 Sign-in UI and proxy: done; the real Google round trip waits for the user's Google values (2027-01-01)
- **The AuthPort answers with Better Auth now.** `src/server/auth/index.ts` imports `./currentUser.betterAuth`, and `currentUser.supabase.ts` is gone.
  - `getCurrentUser` reads `headers()` before it makes the instance. While Next prerenders at build time, `headers()` is what marks a page as per-request. The first build of this task failed on `/`, because the instance was made first and wanted `BETTER_AUTH_*`. A test pins the order.
- **`src/server/auth/account.ts`**, for the pages around sign-in, which never get the database:
  - `accountOf(db, id)` and `currentAccount()` read the profile fresh. So a user the site admin has just approved gets in on "Check again", not five minutes later when the cookie copy runs out.
  - `homeWorkspaceOf(user)` is `createPersonalWorkspace`, the healing from spec §5.
- **Sign-in:**
  - `src/lib/auth-client.ts` makes the browser's Better Auth client.
  - `GoogleSignIn` calls `authClient.signIn.social({ provider: 'google', callbackURL: safeNext(next), errorCallbackURL: '/login?error=oauth' })`.
  - The login page sends a signed-in user on to `safeNext(next)`.
- **`src/lib/safeNext.ts`** accepts exactly what Better Auth's `isSafeRelativeURL` accepts: a path starting with a single `/`, with no backslash, no control character, no `%2F` or `%5C` before the query, and no other origin once parsed. So a `next` the page passes never gets a 403 from Better Auth. The old login page let `/\evil.example` through, and the old callback let `//evil.example` through.
- **Sign-out:** the `signOut` action calls `getAuth().api.signOut({ headers })`. The `nextCookies()` plugin clears the cookie, then it redirects to `/login`.
- **The proxy** (`src/proxy.ts`) only looks for Better Auth's session cookie with `getSessionCookie`.
  - Without one, a page redirects to `/login?next=<path>`.
  - `/login`, `/pending` (exactly, or below them, so `/loginx` isn't public) and `/api/*` pass.
  - It no longer refreshes Supabase cookies or checks `ADMIN_USER_ID`. `admin/layout.tsx` already checks the site admin itself.
- **The pages:**
  - **`/`** reads the account fresh and heals the personal workspace, for a waiting user too. An approved user goes to their workspace, a waiting one to `/pending`. If healing fails, it's logged by name and the fault page shows.
  - **`/pending`** reads the account fresh.
  - **`/login`:** the changes above.
- **Removed:** `src/app/auth/callback/route.ts`. Better Auth's callback is `/api/auth/callback/google`.
- **The boundary allowlist** lost 8 Supabase files (42 → 34).
- **Dev sessions:** `npm run seed:local -- --sessions` (`src/server/db/seedSessions.ts`) writes a `session` row for each seeded user.
  - Only users whose email ends in `example.test` get one.
  - It prints `document.cookie = 'better-auth.session_token=…; path=/'` lines for the browser pane: the token and its HMAC with `BETTER_AUTH_SECRET`, through `better-auth/crypto`'s `makeSignature`.
  - On a file that's already seeded, it only adds the sessions. It refuses without a 32-character secret, and the seed's `.local/` guard still applies.
  - It was run once on a scratch file under `.local/`, with the cookie values hidden from the output, then the file was deleted.
- **What this leaves broken on the branch, as planned:** every page and action still on Supabase (the workspace pages, admin, invites, members and the actions) finds no Supabase session. Those pages send the user back to sign-in or home until DL-T19 to DL-T23 move them. The note document route is already on the AuthPort. Nothing is deployed from this branch.
- **Changes from the plan:**
  - **Dev sessions write the `session` rows with Kysely,** not through Better Auth's internal adapter: one insert per user, then the token signed with `makeSignature`. A contract test on every engine proves Better Auth accepts each cookie, and refuses it under another secret.
  - **The admin gate left the proxy,** but it isn't in `openSite` yet: `admin/layout.tsx` still checks `ADMIN_USER_ID`, on Supabase, until the admin pages move.
  - **`safeNext` also refuses encoded separators and every control character,** to match Better Auth exactly. A contract test pins the two checks to each other.
- **Tests:**
  - `safeNext`;
  - the proxy, rewritten for the cookie;
  - `accountOf` on every engine;
  - the `/`, `/pending` and `/login` pages and the sign-out action, with Next's `redirect` mocked;
  - `getCurrentUser` reading the headers first;
  - the dev sessions on every engine.
  - Three new Better Auth contract cases: `//evil.example` and `/\evil.example` as `callbackURL` get 403, and `safeNext` and Better Auth agree on paths both accept or both refuse.
- **Checks:**
  - 1137 passed and 1 skipped (68 files); typecheck 0 errors; boundaries 238 files; `git diff --check` clean.
  - Build exit 0: `/`, `/login`, `/pending` and `/api/auth/[...all]` are all per request, and the proxy is built.
- **Deliberate breaks:** 22 of 24 were caught first. Two paths were added for the backslash and control-character checks.
  - The 2 misses are equivalent, and both checks stay as a second layer:
    - Without the `//` check, the origin check still refuses `//host`.
    - Without the origin check, the single-`/`, backslash and control checks leave no path that parses to another origin.
- **The local app, checked in the browser pane** on `.local/dev.db` (SQLite), with placeholder Google values given on the command line:
  - Signed out, `/` went to `/login?next=/`.
  - As the unapproved seeded user:
    - `/` went to `/pending`, which showed their name.
    - `/login?next=//evil.example` sent them to `/`, then on to `/pending`.
    - Sign-out went to `/login`, removed the cookie and deleted the session row.
  - As the approved owner, `/` went to `/workspace/<their personal workspace>`. That page answers 500, because it is still on Supabase and Supabase isn't set locally. DL-T19 and later fix this.
  - `POST /api/auth/sign-in/social` returned a Google URL with `redirect_uri=http://localhost:3000/api/auth/callback/google`, and 403 for `//evil.example`, `/\evil.example` and `https://evil.example/`.
  - The temporary launch config was deleted afterwards, and the cookies were printed only into a scratch file, then deleted.
- **Local settings:** the worktree has its own `.env.local` (mode 600, git-ignored). It holds `DATABASE_DIALECT=sqlite`, `DATABASE_URL=file:.local/dev.db`, a `BETTER_AUTH_SECRET` generated for this worktree, `BETTER_AUTH_URL=http://localhost:3000`, and empty `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` for the user to fill.
- **Not done: the real Google round trip.** It needs:
  - the user's Google client id and secret in that file;
  - `http://localhost:3000/api/auth/callback/google` as a redirect URI on the OAuth client;
  - the user's own sign-in in the pane.

## DL-T17 StoragePort, upload and image route: done, live round trip passed (2027-01-01)
- **`src/server/storage/index.ts`** is the whole StoragePort now:
  - `createUploadUrl(path, contentType) → { url, headers }`;
  - `createReadUrl(path, seconds) → string | null`, where null means no such file;
  - `removePrefix(prefix)`.
  - `getStorage()` makes the Supabase adapter on first use (memoized on `globalThis.__mindmapStorage`), so a build needs no storage settings.
- **`src/server/adapters/supabase/storage.supabase.ts`** uses the service role. It sits under `adapters/supabase/`, where the boundary rule keeps every `@supabase/*` import.
  - **Uploads:** `createSignedUploadUrl(path)` with no upsert, so the token can only add that one path. The headers are `content-type` and `cache-control: max-age=3600`, as storage-js sends them for a raw body. Signed upload URLs last two hours on Supabase.
  - **Reads:** `createSignedUrl(path, seconds)`. A missing object (status 404, or statusCode `"404"`) answers null, and any other failure throws.
  - **`removePrefix`** is today's `removeWorkspaceImages` loop: list every page, then remove in batches of 100. It refuses an empty prefix, the root, and `.` or `..` segments without calling storage.
  - **Errors** are reported by name and status (`StorageApiError 500`, `TypeError`), never their message.
  - `readSupabaseStorageConfig` names what is missing and never a value. It throws a `StorageConfigError`, so a run without storage settings (local SQLite, for one) logs `[storage] unexpected StorageConfigError` rather than a bare `Error`.
  - The adapter logs nothing; the caller decides.
- **`src/server/services/images.ts`:**
  - **`prepareImageUpload`:** `parseId`; the type lower-cased and checked against JPEG, PNG, GIF and WebP (`BadRequest` "Use a JPEG, PNG, GIF or WebP image."); `openWorkspace`; `require('image.upload')` (owner, admin or editor; a viewer gets `Forbidden`). The file is `<newId>.<ext>`, the path `<ws>/images/<file>`, and it returns `{ url, headers, src: /api/images/<ws>/<file> }`.
  - **`signImageRead`:** `parseId` and `isImageFileName`, then `openWorkspace` (any approved member, viewers included), then a one-hour read URL. It is `NotFound` alike for a bad path, a stranger, a waiting member and a missing file.
  - **`imageUploadForCurrentUser` and `imageReadUrlForCurrentUser`** wrap them for the action and the route, which never get the database. The read wrapper answers `NotFound` for a malformed path before it reads the session, as the old route did.
- **`src/lib/actions/images.ts`:** `createImageUpload(workspaceId, contentType)` through `toActionResult(…, '[storage]')`.
- **`src/lib/imageUpload.ts`** is the browser's half. It calls the action, then `fetch(url, { method: 'PUT', headers, body: file })`, then returns `src`. It throws `ImageUploadError` on a refusal (nothing is PUT) or on a status that isn't ok (nothing goes in the note). `NoteView` calls it and no longer uses storage-js; it keeps the Supabase client for titles and the collab transport.
- **The image route** (`/api/images/[workspaceId]/[file]`) answers:
  - 302 to the signed URL, with `private, max-age=3300`;
  - 401 when signed out;
  - 404 for any refusal;
  - 500 for a storage fault, logged by name only.
  - It no longer imports Supabase or the database.
- **Removed:** `src/server/policy/workspaces.ts` (`canViewWorkspaceFiles`, `loadWorkspaceAccess`) and its test. The seed test now opens the workspace instead.
- **Kept for now:** `storage/workspaceImages.ts` (`removeWorkspaceImages`), as a thin wrapper over the adapter, for the site admin's delete action until DL-T22. Its reports change from the storage message to name and status; the admin-delete test uses realistic storage-js errors now.
- **The boundary allowlist:** Supabase 34 → 32, database 3 → 2.
- **The live check:** `npm run storage:check` (`scripts/check-storage.ts`), which needs `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. All under a new random `<uuid>/images` folder that no workspace has:
  1. a plain PUT of a 1x1 PNG;
  2. a second PUT to the same URL, which must be refused;
  3. an HTML file, which the bucket must refuse;
  4. the PNG read back through a signed URL;
  5. a missing file reading as none;
  6. the folder removed, even when a step fails, and the file gone.
  - It prints statuses only. Without settings it refuses by name.
  - **Live run, 2027-01-01,** with the user's go-ahead ("Run the live check"), using the main checkout's `.env.local`. All 7 steps passed:
    - the plain PUT answered 200;
    - the second PUT to the same URL answered 400, so there is no overwrite;
    - the HTML file answered 400, refused by the bucket's type list;
    - the PNG read back with 200, `image/png` and 70 bytes;
    - a missing file read as null;
    - 1 file was removed, and afterwards the file read as null.
    - So a signed upload URL takes a plain `PUT` with a raw body, the question the senior-engineer plan left open. Nothing else in live storage was touched, and the database wasn't used.
- **Changes from the plan:**
  - **Reads are signed with the service role too.** Today they are signed as the user, so the bucket's read policy was a second guard. With Better Auth there is no Supabase user, so the app's check is the only guard, as it already is for every other read.
  - **A storage fault on read is 500** (logged), no longer the 404 it shared with a missing file.
  - **The adapter's path is `adapters/supabase/`,** not `storage/`.
- **Tests:**
  - the adapter against a storage-js stand-in: no upsert, the headers, null only for a missing file, the prefix guard, the settings;
  - the image service on every engine: the roles, NotFound alike, the type list, new names, lower-cased ids;
  - the route on SQLite with the real adapter: 302 for a member and a viewer, 401, 404 before the session for a bad path, 404 for a missing file, 500 logged by name;
  - the action;
  - the browser upload, with `fetch` stubbed.
- **Checks:**
  - 1154 passed and 1 skipped (71 files); typecheck 0 errors; boundaries 245 files; `git diff --check` clean.
  - Build exit 0, with `/api/images/[workspaceId]/[file]` per request.
  - The first build failed on a `Uint8Array` body type in the check script; it was fixed.
- **Deliberate breaks:** all 29 caught, across the adapter, the service, the route, the action, the browser upload and the wrapper.

## DL-T18 Realtime tokens and transport: done (2027-01-01)
- **`src/server/adapters/supabase/realtimeToken.supabase.ts`:**
  - `signCollabToken({ userId, read, write }, { jwtSecret }, now)` → `{ token, expiresAt }`. HS256 with Node's `crypto` and the secret as plain text, as DL-T1 proved. The claims are `sub`, `role` and `aud` `authenticated`, `iat`, `exp` an hour on, and `collab: { read, write }`; `write` keeps only topics that `read` has.
  - `readRealtimeConfig` requires `SUPABASE_JWT_SECRET`, trimmed and at least 32 characters. It names what is wrong, never the value, in a `RealtimeConfigError`.
- **`locateNote(db, id)`** in `repos/notes.ts`: the note's workspace, or null. It checks nothing; callers open the workspace next.
- **`src/server/services/realtime.ts`:**
  - `parseNoteIds`: 1 to 5 ids, lower case, each once. `BadRequest` for none or more than 5, `NotFound` for one that isn't an id.
  - `collabTopics(db, user, ids)`: for each note, `locateNote`, `openWorkspace`, `requireVisibleNote`; the topic goes in `read` on `collab.receive` and in `write` on `collab.send`. A note the user can't see is left out, so one lost note doesn't cut off the others; `NotFound` when none is left.
  - `realtimeTokenForCurrentUser` checks the list, then the session.
- **`GET /api/realtime/token?notes=…`** through `toRouteResponse(…, '[realtime]')`: 200 `{ token, expiresAt }` with `no-store`, 401 signed out, 404 for notes the user can't see, 400 for a bad list, 500 logged by name. The token is never logged.
- **The doc route gains a GET:** `{ state, version }` with `no-store` for anyone `canViewNote` allows (new in `policy/notes.ts`: `note.view` on a note not in the trash), 404 otherwise, 401 signed out. `getDoc` in `docApi.ts` is the browser's half.
- **`src/lib/collab/realtimeToken.ts`** (browser): `CollabTokenSource` with `add`, `remove`, `invalidate` and `get`.
  - One token for the newest 5 open notes. It is cached until 10 minutes before its end, or until a note opens that it wasn't asked for.
  - Callers at the same moment share one request, and a token asked for before `invalidate()` is never cached.
  - `fetchCollabToken` asks the route with `no-store`.
- **`transport.supabase.ts`** is now `createSupabaseTransport(noteId, deps = sharedRealtime())`:
  - `sharedRealtime()` makes the page's one Realtime-only supabase-js client, whose `realtime.accessToken` callback is the token source. It keeps no session and has its own storage key. It is null without the two public settings, and then the note edits alone.
  - Before each join it awaits `realtime.setAuth()` with no argument, which asks the callback. If that fails it joins anyway, and the refusal starts the retries.
  - `SUBSCRIBED` means connected and resets the waits. `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED` means disconnected: the token is dropped, the channel removed, and it joins again after 1, 2, 5, 10, then 30 s.
  - Events from a dropped channel are ignored. `destroy` clears the retry, lets the note go from the token and leaves the channel.
- **`CollabProvider`** takes `canSend` (default true). False sends nothing at all: no `sync-step-1`, no answers, no updates, no presence.
- **`src/lib/collab/gaps.ts`:** `hasGaps(doc)` (`pendingStructs` or `pendingDs`) and `reloadOnGaps(doc, loadStored)`. It reloads after 3 s, then 6, 12, 24 and 30 s at most, applies the stored state with `STORE`, and starts over once no gap is left. A failed reload is logged by name.
- **`NoteView`:** the transport by note id, `canSend: canEdit`, and `reloadOnGaps` with `getDoc` when it can't edit. Its role model is unchanged until DL-T23 and DL-T27.
- **Changes from the plan:**
  - **Node's `crypto`, not `jose`:** `jose` is only there as a dependency of a dependency, and HS256 is a dozen lines.
  - **A Realtime-only client with an `accessToken` callback, not `setAuth(token)` on the app's client.** supabase-js always gives realtime its own callback (the session token, else the anonymous key). So realtime-js doesn't treat a hand-set token as manual, and replaces it after each join and on every 25-second heartbeat. With its own client the callback is the app's token: `setAuth()` before each join keeps DL-T1's order, and the heartbeat renews the token.
  - **One token for the page,** not one per join: realtime-js holds one token per socket.
  - **A note the user can't see is left out, not refused,** unless no note is left.
  - **Retries on `TIMED_OUT` and `CLOSED` too,** not only `CHANNEL_ERROR`: at a token's end the server closes the channel and nothing rejoins it.
- **Not tried live:** the `collab:` claim policies arrive with `000015` at the cutover, so live Realtime can't take these tokens on collab topics yet. A local run without Supabase settings stays disconnected.
- **Tests:**
  - the signer: HS256 with the secret, the claims, the settings;
  - the service on every engine: each role, restricted notes, notes left out, NotFound alike, `locateNote`;
  - both routes on SQLite, and `canViewNote` beside `canEditNote`;
  - `getDoc`: uncached, the answer's shape, refusals and no network;
  - the token source: the cache, renewal, new and closed notes, the newest 5, one shared request, `invalidate`;
  - the transport against a stand-in client: the order of token and join, the retries and their waits, dropped channels, destroy;
  - viewers: two editors and a late viewer converge after the reload, which comes in as `STORE`; the viewer sends nothing; a deletion alone is a gap too; the waits grow and start over; a failed reload is logged by name; `stop` unhooks.
- **Checks:**
  - 1214 passed and 1 skipped (79 files); typecheck 0 errors; boundaries 258 files; `git diff --check` clean.
  - Build exit 0, with `/api/realtime/token` and `/api/notes/[noteId]/doc` per request.
- **Deliberate breaks:** 62 of 63 caught, across the signer, the settings, `locateNote`, the service, both routes, the policy, the token source, the transport, the provider, the gap reload and `getDoc`.
  - The first run missed 9. Eight were gaps in the tests, now closed: `getDoc` had no test; the log test couldn't see a message (an `Error` is `{}` in JSON); nothing checked a closed note leaving the token, a dropped channel's messages, a gap made by a deletion alone, or `stop` unhooking its listener; and the route alone can't see `canViewNote` let the trash through, because the doc store hides deleted notes too.
  - The one left can't fail: ignoring `restricted` in the service's `can()` changes nothing, because `requireVisibleNote` already leaves restricted notes out for editors and viewers. The check stays as a backstop.

## DL-T19 Actions for notes, folders, tags and links: done (2027-01-01)
- **`src/server/services/writes.ts`,** how an action writes:
  - `writeAsCurrentUser(workspaceId, fn)`: `requireUser`, then `writeWorkspace(getDb(), …)`. Actions can't import `getDb` (the boundary rule).
  - `actionWrite(workspaceId, fn, { refresh })`: that, through `toActionResult`, then `revalidatePath('/workspace/<id>', 'layout')` once the write has landed, with the id as the scope parsed it (lower case). `refresh: false` is for writes made while typing, or that a panel reloads itself.
  - **Argument checks** for what a repository would take on TypeScript's word: `flagArg` (true or false, else `BadRequest` "Expected yes or no."), `optionalIdArg` (null or undefined for none, a string, else `NotFound`) and `tagChangesArg` (`{ add?, remove? }` as lists, else `BadRequest`). The repositories already parse ids, titles, names and tags from any value.
- **`src/lib/actions/notes.ts`,** on the data layer now:
  - `createNote(ws, folderId?, restricted = false)` goes to the new note, or answers `{ error }` (it used to throw);
  - `createLinkedNote(sourceId, ws, title)` makes a note with that title and the link to it from the source in one transaction, both or neither, and answers `{ id }`;
  - `renameNote`, which doesn't refresh the page;
  - `setNoteFolder`, `setNoteRestricted` (was `setNoteDmOnly`) and `deleteNote`.
- **`src/lib/actions/folders.ts`:** `createFolder` and `createSubfolder` answer the new id; `renameFolder`, `setFolderParent` and `deleteFolder`.
- **`src/lib/actions/tags.ts`:** `changeNoteTags(noteId, ws, { add, remove })` answers the note's tags, without a refresh.
- **`src/lib/actions/links.ts`:** `addLink(sourceId, ws, targetId)` and `removeLink`, without a refresh.
- **Argument order** stays today's: the thing changed, the workspace, then the new value. A swapped pair fails as NotFound, because every write checks its rows against the workspace.
- **Callers:**
  - `NoteView`'s restricted switch calls `setNoteRestricted`.
  - The new-note button, the tree and the palette show `createNote`'s error.
  - The tree's other calls needed no change: the results still carry `error`.
  - The panels, the title and the wikilinks move onto the new actions in DL-T26; the board's writes are DL-T20.
- **Changes from the plan:**
  - **`changeNoteTags`, not `addTag` and `removeTag`:** the tags panel saves what it added and removed together, and the repository's `change` does both in one transaction and answers the tags.
  - **`createLinkedNote`,** which the plan didn't list: the wikilink's "create" makes a note and a link, and one transaction keeps a refused link from leaving a note behind.
  - **`notes.rename(w, …)`, not `w.notes.rename`:** the repositories are functions that take the scope (DL-T10).
  - **The title, tags and links don't refresh the page:** `revalidatePath` in an action re-renders the page, which for the title would be every pause in typing. The editor refreshes on blur as today, and the panels reload themselves.
  - **There is no `setDbForTests`:** the tests mock `getDb`, as the route tests do.
  - **Deleting a folder is for writers now** (`folder.write`); today any member could.
- **The boundary allowlist:** Supabase 32 → 30.
- **Tests,** on SQLite with the fixture's four roles, the AuthPort stubbed and `revalidatePath` recorded:
  - every action: what it writes, what it answers, whether it refreshes, and the refusals (viewers, restricted notes for editors, another workspace, bad ids and values, signed out), which change nothing and leave the revision;
  - `createNote`'s redirect, read from Next's own `redirect` error, by the id in lower case;
  - `createLinkedNote` making neither note nor link when the link is refused;
  - the argument checks.
- **Checks:**
  - 1242 passed and 1 skipped (84 files); typecheck 0 errors; boundaries 266 files; `git diff --check` clean.
  - Build exit 0.
- **Deliberate breaks:** all 28 caught, across `actionWrite` (refreshing on a failure, by the raw id, not by layout, or never; no session check), the argument checks, and every action (the redirect, folders and parents ignored, the link left out, made the wrong way or in a second transaction, refreshes while typing, the restricted flag unchecked).

## DL-T20 Actions for the board, timeline and workspaces: done (2027-01-01)
- **`src/lib/actions/board.ts`** (out of `kanban.ts`, now removed), each on `actionWrite`:
  - `createKanbanColumn(ws, name)` answers the new id;
  - `renameKanbanColumn(columnId, ws, name)` was `updateKanbanColumn`, whose patch also took a colour that nothing sets;
  - `deleteKanbanColumn(columnId, ws)` and `reorderKanbanColumns(ws, ids)`;
  - `placeKanbanCards(columnId, ws, noteIds)` was `reorderKanbanNotes`, which took positions from the browser;
  - `setNoteColumn(noteId, ws, columnId | null)`, new, for the note page's board setting; it doesn't refresh the page.
- **`src/lib/actions/timeline.ts`:** `addNoteToTimeline` and `removeNoteFromTimeline` (for the note page, without a refresh), and `reorderTimeline(ws, noteIds)`.
- **`src/lib/actions/workspaces.ts`:**
  - `createSharedWorkspace(name)` was `createCampaignWorkspace`, on the `create_campaign_workspace` function. It goes to the new workspace, or answers `{ error }`.
  - `renameWorkspace(ws, name)`, for the owner, refreshes the layout (it refreshed the page).
- **`services/workspaces.ts`:** `createSharedWorkspaceForCurrentUser(name)`, and `renameWorkspace(w, name)`: `workspace.rename` (owners, personal workspaces too), the name trimmed and 1 to 80 characters.
- **Callers:**
  - `KanbanView`: `placeKanbanCards` with the target column's card ids, `renameKanbanColumn`, and `createKanbanColumn`'s `{ data }`;
  - `TimelineView`: the new import;
  - `NewWorkspaceDialog`: `createSharedWorkspace`, showing its error.
  - The note's board panel still writes through Supabase until DL-T26.
- **Removed:** `lib/actions/kanban.ts` and `kanban.test.ts`, whose tests ran on a Supabase stand-in. What they checked of S-R2-1 is checked on SQLite in `board.test.ts` and `timeline.test.ts`, and on every engine by the repositories' contract tests (DL-T12). `moveNoteToColumn`, which nothing called, is gone too.
- **Changes from today:**
  - **A card drag fails whole** when its list has another workspace's card, a card off the board, or a restricted card the editor can't see. Today's action skipped another workspace's notes without a word. The board reloads on the error, as it already does.
  - **A column keeps no colour:** renaming takes a name only, and `color` stays null, as nothing sets it today.
  - **A card leaves the board through `setNoteColumn(…, null)`:** `placeKanbanCards` needs a column. Today's `reorderKanbanNotes` took a null one, which the board never sent.
  - **Renaming a workspace is for its owner** (`workspace.rename`). Nothing calls it yet.
- **The boundary allowlist:** Supabase 30 → 28.
- **Tests:**
  - every board and timeline action on SQLite with the fixture's roles: the server's numbering, lists that fail whole (another workspace's card or column, a card off the board or the timeline, a restricted one for an editor, a repeated id, no list), viewers, signed out, and which actions refresh;
  - both workspace actions: the redirect, the owner's membership, a bad name, a waiting user, other roles;
  - `renameWorkspace` on every engine: owners only, trimmed, the personal workspace too.
- **Checks:**
  - 1245 passed and 1 skipped (86 files); typecheck 0 errors; boundaries 269 files; `git diff --check` clean.
  - Build exit 0.
- **Deliberate breaks:** all 19 caught, across the board actions (lists reversed, the note always off the board, a fixed name, refreshes added or left out), the timeline actions, the workspace actions (the redirect, throwing) and the service (renaming for anyone, unchecked names, every workspace the owner has, no session).

## DL-T21 Actions for members, invites and the site admin: done (2027-01-01)
- **`src/lib/actions/members.ts`:** `changeMember(ws, previous, form)` keeps the kit's form (`intent=role` with `member` and `role`, or `intent=remove` with `member`) and writes through `members.changeRole` and `members.remove` on `actionWrite`. `member.manage` decides: the owner of a shared workspace, on anyone but themself. The layer's sentence shows under the list.
- **`src/lib/actions/invites.ts`:** `createInvite(ws, role?)` makes an editor's link unless a viewer's is asked; `revokeInvite(inviteId, ws)` takes the house order (the link, then the workspace). Both are for owners and admins (`invite.manage`).
- **`src/lib/actions/admin.ts`:** `setUserApproved(userId, approved)`, `deleteWorkspace(ws)` and `adminRevokeInvite(inviteId)`. Each refreshes its admin page only after a write that landed.
  - They reach the site scope through **`siteAsCurrentUser(fn)`** (`services/writes.ts`: `openSite` as the signed-in user), and the delete through **`deleteWorkspaceForCurrentUser(ws)`** (`services/workspaces.ts`, on `getStorage()`), as actions can't import `getDb`.
- **Sign-out** has been on Better Auth since DL-T16 (`lib/actions/auth.ts`); nothing changed.
- **Callers:**
  - `InvitePanel`: `revokeInvite(id, workspaceId)`.
  - `MembersView`: the role menu sends `admin` and `editor`, the values `changeMember` takes, in place of `dm` and `player`.
  - The invite page still redeems through Supabase until DL-T23. The members page's Viewer option and its copy ("one Admin at a time") wait for DL-T27.
- **Removed:**
  - `server/storage/workspaceImages.ts` (`removeWorkspaceImages`), whose only caller was the old delete.
  - The old `members.test.ts`, `admin.test.ts` and `deleteWorkspace.test.ts`, which ran on Supabase stand-ins. The store's paging and failure cases from `deleteWorkspace.test.ts` moved to `storage.supabase.test.ts`, against a bucket stand-in.
- **Changes from today:**
  - **Anyone but the site admin is told the item doesn't exist** (`openSite`'s `NotFound`), where the old admin actions answered "Forbidden". The admin tables show their own message either way.
  - **The owner may delete their own shared workspace through `deleteWorkspace`,** as the DL-T14 service allows (`workspace.delete`). No screen offers it yet.
  - **Errors are the layer's sentences,** such as "You don't have permission to do that.", in place of "The role could not be changed".
  - **A role change refreshes the whole workspace,** where today only the members page.
  - **A post of `dm` or `player` is refused** ("A member can be an admin, an editor or a viewer.").
  - **No action for leaving a workspace:** `members.leave` exists, but no screen offers it.
- **`src/lib/supabase/admin.ts`** now serves only the admin pages, until DL-T23.
- **The boundary allowlist:** Supabase 28 → 25.
- **Tests:**
  - `changeMember` on SQLite with the fixture's roles: each role given, the owner's, retired and missing roles refused, the owner untouchable, admins, editors and viewers refused, a non-member, a missing member, another workspace, an unknown intent, signed out, and the refresh.
  - `createInvite` and `revokeInvite`: the default and viewer roles, 7 days, one use, refused roles, a personal workspace, editors and viewers, a stranger, another workspace's link, and the arguments swapped.
  - The admin actions with a fake store: approving and taking back, the admin's own access, a bad flag, the delete and its images, a store failure that keeps the delete, a personal or missing workspace with no store call, the owner's delete and another member's, revoking any link, and everyone but the site admin (with `ADMIN_USER_ID` unset or empty too).
  - `removePrefix` against a bucket stand-in: every file and nothing else, paging before removing, a full page, an empty folder, folder entries, a failed list, a part-way failure, files left behind, and a throw.
- **Checks:**
  - 1244 passed and 1 skipped (86 files); typecheck 0 errors; boundaries 268 files; `git diff --check` clean.
  - Build exit 0.
- **Deliberate breaks:** all 20 caught, across the member form (a removal made a role change, no message, a fixed role, an unknown intent that removes, no refresh), the invite actions (the role ignored or fixed, refreshes left out), the admin actions (a refresh after a failure, an unchecked flag, the wrong page), `siteAsCurrentUser` letting anyone in, the delete on another store or as the site admin for everyone, and the store adapter (one page only, folders removed, files left unreported, nothing removed).

## DL-T22 GET routes: done (2027-01-01)
- **Eleven routes under `src/app/api/w/[workspaceId]/`,** each `toRouteResponse(() => readAsCurrentUser(ws, (r) => …))`: JSON with `no-store`, 401 signed out, 404 for a waiting member, a non-member, a bad id or a note the member can't see, 400 for a bad query. Lists come wrapped in an object.
  - `revision` → `{ revision }` (`readRevision`, one query), what each tab will poll.
  - `tree` → `{ folders, notes, tags }`: the sidebar and the palette, as the workspace layout reads them today (the latest `TREE_NOTE_LIMIT` notes and their tags).
  - `board` → `{ columns, cards }`, `timeline` → `{ items }`, `graph` → `{ nodes, links }` (the graph view and a note's graph panel), `tags` → `{ names }` (the tag field's suggestions).
  - `notes/search?q=&exclude=` → `{ notes }` (the link picker and wikilink suggestions), and `notes/by-title?title=` → `{ id }`, the one note a wikilink names, or null.
  - `notes/[noteId]/links` → `{ links, backlinks }`, `notes/[noteId]/tags` → `{ names }`, and `notes/[noteId]/board` → `{ columns, kanban_column_id, on_timeline }` (the note's board panel).
- **`src/server/services/reads.ts`:** `readAsCurrentUser(ws, fn)` (`openWorkspace` as the signed-in user) and `revisionForCurrentUser(ws)`, as routes can't import `getDb`.
- **`repos/board.ts`:** `forNote(w, noteId)`, new, answers `NotePlacement` (`lib/data/types.ts`): the columns in order, the note's column (another workspace's counts as none, as on the board) and whether it is on the timeline. NotFound when the note isn't visible. `read` and `forNote` share `columnsOf`.
- **Changes from the plan:**
  - **`notes/by-title`** is new: DL-T26 resolves wikilinks with it, as `WikilinkExtension` reads by title today.
  - **The note's board route says whether the note is on the timeline,** as its panel shows both.
  - **`tree` carries the notes' tags,** as the layout reads them today.
- **Nothing reads these routes yet:** the views and panels move onto them in DL-T25 and DL-T26.
- **A route's reads aren't one transaction:** `tree`'s three reads can see two moments a write apart, and the next poll catches up.
- **Tests:**
  - `board.forNote` on every engine: the columns, the note's column, the timeline, another workspace's column as none, and NotFound for a restricted note an editor asks for, a trashed note, another workspace's and a bad id.
  - The eleven routes on SQLite: each answers all four roles and no one else (signed out, waiting, not a member, not an id), always with `no-store`; each view's shape, and what an editor sees against an owner or admin; search's `exclude`, restricted notes and missing text; by-title's exact match, restricted, elsewhere, part of a title and none; the note panels' 404s.
- **Checks:**
  - 1272 passed and 1 skipped (87 files); typecheck 0 errors; boundaries 280 files; `git diff --check` clean.
  - Build exit 0, with the eleven routes dynamic. The first build failed on the new test file's types, which typecheck then caught too; fixed.
- **Deliberate breaks:** all 19 caught, across the read helper (a signed-out reader, a revision for anyone), each route (tags or folders dropped from the tree, a bare list, the wrong reader, `exclude` ignored, missing text taken as none, by-title matching part of a title, the workspace's id for a note's, an empty graph) and `board.forNote` (another workspace's column, the timeline inverted, the note unchecked, no columns), and `read` without its columns.

## DL-T23 Pages and the document route on scopes: done (2027-01-01)
- **`src/server/services/pages.ts`, new:** how a page reads, as pages get no database.
  - `pageAccount()`: `currentAccount()`, read fresh; `/login` when signed out or the profile is gone, `/pending` until approved.
  - `pageRead(ws, fn)`: `openWorkspace` as that account; `NotFound` and `Forbidden` become `notFound()`, anything else goes to the error page.
  - `sitePageRead(fn)`: the same on `openSite`, so anyone but `ADMIN_USER_ID` gets a 404.
- **The workspace layout** reads `memberWorkspacesOf` (`services/workspaces.ts`: the user's workspaces with their role, personal first, then by name) and `readTree` (`services/reads.ts`, which the tree route now shares). A non-member still goes home; `isSiteAdmin` and the sidebar cookie are as before.
- **The workspace pages:**
  - home opens the latest note the member may see (`notes.listTree`), so the trash and an editor's restricted notes are passed over, where it used to pick any note;
  - the board, the timeline and the graph read `board.read`, `timeline.read`, and `links.graph` with `folders.list`;
  - members reads `members.list`, and `invites.listPending` only with `invite.manage`, plus `workspaceNameOf`; a personal workspace is still a 404;
  - the note page reads `notes.get` (new: the note's document fields, NotFound unless visible) and `board.forNote`, and works out `canEdit` and `canRestrict` with `can()`. A note of another workspace under this one's address is now a 404.
- **The invite page** uses `currentAccount` (an unapproved user may use a link, ADR-002), then `peekInvite` and `redeemInvite` (page entry points for `peek` and `redeem`). The messages are as before.
- **The admin layout** checks `isSiteAdmin` on the fresh account, and its three pages read `site.users`, `site.workspaces` and `site.invites` through `sitePageRead`, into the same rows as before.
- **The doc route** asks `noteDocStoreFor(user, noteId, 'note.view' | 'note.edit')` (`services/noteDocs.ts`, new): `locateNote`, `openWorkspace`, `requireVisibleNote`, then `require`. A refusal is the same 404 as before. `policy/notes.ts` and its test are gone; the seed's contract test checks the same rule through the scope.
- **Component types move to the stored values:**
  - `lib/types.ts`: `WorkspaceRole` is `Role`, `WorkspaceWithRole` is `MemberWorkspace`, and `NoteListItem` is `{ id, title, restricted, folder_id, updated_at, tags }`;
  - the board and timeline views export their own item types (`BoardNote`, `TimelineNote`), take `excerpt` from the page, and map `dm_only` to `restricted` in their Supabase reads until DL-T25;
  - `NoteView` takes `canEdit` and `canRestrict` in place of the role, and `restricted` and `on_timeline` in place of `dm_only` and `timeline_position`;
  - the tree, the palette and the places check `admin` and `shared` in place of `dm` and `campaign`. `MembersView` rows take a `Role`.
- **Changes from the plan:**
  - **Redeeming stays in the invite page's render, as today,** not an action: a link works in one visit, and the visitor has already chosen to open it.
  - **`pageAccount` reads the account fresh,** in place of `requireUser`, as the session's `approved` can be five minutes old. A missing profile now goes to `/login`, where it went to `/pending` and on from there.
  - **The signed-out invite redirect encodes the token** in `next`.
- **Still on Supabase:** the note's panels, the wikilink extension, `NoteView`'s presence, the board, timeline and graph views' own reads, and `workspaceSync.ts`, until DL-T25 and DL-T26. `lib/supabase/server.ts` and `admin.ts` have no importers now; they go with `@supabase/ssr` in DL-T28.
- **Tests:**
  - `src/app/workspace/[workspaceId]/pages.test.ts`, in place of `layout.test.ts`: the layout and the six pages on SQLite with the real `redirect` and `notFound` and the views mocked (`services/testing/pages.ts` reads what a page rendered). Each page as every role, and the signed-out, the unapproved, a missing profile and a non-member; what an editor sees against an owner or admin; the members page's invites by role; the note page's rights, placement, the stored workspace id for an uppercase address, and its 404s.
  - `src/app/admin/pages.test.ts`: the layout for `ADMIN_USER_ID` alone (none when it's empty), each page's 404, and the rows.
  - `src/app/invite/[token]/page.test.ts`: sign-in and back, an unapproved user let in and approved, one person per link, expired, revoked, a personal workspace's and not a token.
  - The doc route's PUT: an editor saves, the owner saves a restricted note; a viewer, an editor on a restricted note, the trash, a stranger and an unknown note all get the same 404 and save nothing.
  - `notes.get` on every engine: the fields for every role, `restricted` as a boolean, an uppercase id, and NotFound for a restricted note to an editor or viewer, the trash, another workspace's note and a bad id. The note page alone missed an unchecked `notes.get`, as `board.forNote` checks the note too.
  - `memberWorkspaces` and `workspaceNameOf` on every engine. An unknown role can't be stored on Postgres (its check constraint), so that filter is tested nowhere; it stays as a guard.
- **Checks:**
  - 1276 passed and 1 skipped (88 files); typecheck 0 errors; boundaries 284 files, with the db list empty, supabase 25 to 13 and copy 16 to 5; `git diff --check` clean.
  - Build exit 0, every page and the doc route dynamic.
- **Deliberate breaks:** all 35 caught, after two fixes: the graph's fixture gained a note with two incoming links (uncounted targets were missed, as a node is at least 1), and `notes.get` gained its contract test. Across the page helpers (approval skipped, no profile to `/pending`, NotFound to the error page, a site page for anyone), the services (the personal workspace last, everyone's workspaces, every role as owner, any workspace's name, the tree without tags), the layout (no membership check, the cookie inverted, never the site admin, tags dropped), each page (the oldest note, restricted unmarked, the excerpt as a body, uncounted targets, the limit always reached, a personal members page, invites for everyone, an admin as owner, restrict for editors, the address's workspace id), `notes.get` (unchecked, the raw flag), the doc route (view enough to save, visibility skipped, a refusal as 500), the invite page (`next` dropped, used not told, `peek` ignored) and the admin pages (anyone in, the wrong row as yours, used unseen, no owner email).

## DL-T24 Client data kit: done (2027-01-02)
- **`src/lib/data/fetchJson.ts`:** `fetchJson<T>(path, { signal })` GETs one of the app's own paths (a path that isn't same-origin throws before asking) with `cache: 'no-store'`, `credentials: 'same-origin'` and `accept: application/json`.
  - Anything but a 2xx with JSON throws `FetchJsonError { failure, status, message }`. `failure` is `signed-out` (401), `not-found` (403, 404), `bad-request` (400), `conflict` (409), `server` (the rest, and a 200 that isn't JSON) or `offline` (no answer).
  - The message is the route's own `error` when it sent one, or a plain default. An aborted request throws its AbortError, for a view that moved on.
- **`src/lib/data/revision.ts`:** one poller per workspace per tab, in a module-level map, however many views listen.
  - `subscribeWorkspaceRevision(ws, onChange)` returns the function that stops listening. `useWorkspaceRevision(ws, onChange)` does it for a mounted view, with `useEffectEvent`, so the latest callback is called and a new one isn't a new listener.
  - The first poll only learns the number. After that, listeners are told when it moves, and once when the route refuses (401 or 404: signed out or removed), so their own reads can say so; they are told again when access comes back.
  - Every 5 s while visible, at once on `visibilitychange` to visible and on `focus`, nothing while hidden. After failures in a row (an error status, no answer, or no number), 5, 10, 20, 40, then 60 s; back to 5 s after a success.
  - `BroadcastChannel('mindmap:workspace:<id>')`: another tab's message makes this tab ask at once.
  - `notifyWorkspaceChanged(ws)` asks at once in this tab and posts to the others. When nothing in this tab listens, it posts on a short-lived channel and asks nothing.
  - A poll asked for after a write while one is in flight runs again after it, as the one in flight may have been answered first.
  - With nobody listening it asks nothing. A view that listens again within 3 s (`RELEASE_DELAY_MS`: moving between a workspace's pages) is told of what changed meanwhile. After that the poller closes its timer, channel and listeners, and drops an answer that comes late.
  - A listener that throws is logged as `[data-layer]`, and the others are still told.
- **Changes from the plan:**
  - **`notifyWorkspaceChanged` asks for the revision instead of calling the local listeners.** Calling them at once would make this tab's views refetch twice, once now and again at the next poll that sees the number move.
  - **A refusal tells the listeners,** so a view learns it lost access at its next read (the architect's failure table), where otherwise nothing would make it read again.
  - **The 3 s release** is new, as in `workspaceSync.ts`.
- **Added `jsdom` 31.3.0** as a dev dependency, for the browser-side tests (`// @vitest-environment jsdom`). `npm audit` still shows only the two moderate findings it showed before, in `@tailwindcss/typography`.
- **Nothing uses the kit yet:** the views move onto it in DL-T25 and DL-T26, which also remove `workspaceSync.ts` and the broadcast parts of `boardSync.ts`.
- **Known window, as today:** a view takes its page's data as current, so a change that lands between the page's read and the first poll shows at the next change. The page could pass its revision if that matters (DL-T25).
- **Tests:**
  - `fetchJson.test.ts`: what it asks for, each refusal in the route's words, plain words for an answer that isn't JSON, offline, an abort handed back as it is, only same-origin paths, and the status mapping.
  - `revision.test.ts` in jsdom with fake timers, the network stubbed and a BroadcastChannel that delivers at once. It covers the baseline and the 5 s rhythm, one request per workspace, hidden, shown and focus, the backoff steps and the reset, no answer or no number counted as failures, the refusals, another tab's message (and a hidden tab waiting), this tab's own write with a poll in flight, a write with nobody listening, coming back within 3 s, closing after it, a late answer, and a listener that throws. The hook is tested with `react-dom` in jsdom: mounted, the latest callback, switching workspaces, and unmounting.
  - Each test leaves no poller open, and checks that.
- **Checks:**
  - 1296 passed and 1 skipped (90 files); typecheck 0 errors; boundaries 288 files; build exit 0; `git diff --check` clean.
- **Deliberate breaks:** all 40 caught, after five more cases. The first run missed a poll with nobody listening, another tab's message while a poll was in flight, a late answer scheduling a timer after the close, a return within 3 s not cancelling the close, and leaving without clearing the next poll. Across the poller (hidden or nobody listening still asking, the baseline telling, recovery untold, refusals ignored or told every time, failures never reset, no backoff, backoff a step early or uncapped, the number unchecked, a write during a poll lost, focus, showing or other tabs ignored, released at once or never, the first listener not polling), `notifyWorkspaceChanged` (no local poll, not fresh, other tabs untold with or without a poller here), a throwing view stopping the rest, the hook (a stale callback, a new listener every render, never leaving), and `fetchJson` (cached, no session, other origins, 403 as a server error, 401 as not found, the route's words dropped or empty ones kept, an abort as offline, a refusal without JSON as a server error).

## DL-T25 Board, timeline, graph and tree on the routes: done (2027-01-02)
- **`src/lib/data/useWorkspaceData.ts`:** `useWorkspaceData<T>(ws, route, apply, { hold })` returns `{ refetch, edited }`, and `workspaceRoute(ws, route)` builds the path. Every view that reads one of its workspace's GET routes goes through it.
  - It reads the route once on mount, since the page's data may be older than a change that landed since, and again each time `useWorkspaceRevision` says the revision moved.
  - A newer read aborts the one in flight, and only the latest read's answer lands.
  - `edited()` means the view just showed a change of its own. An answer to a read started before it is dropped, because it would undo the change until the next read; the write's own revision brings that next read.
  - On a 401, 403 or 404 it calls `router.refresh()`, so the page's own rules decide (sign-in, not found or home), and asks nothing again.
  - With no answer or another error, it asks again after 5, 10, 20 and 40 s, then every 60 s (`nextPollDelay`), until an answer comes. A revision move asks at once, in place of the wait.
  - `hold(apply)`: the board passes its drag hold, so an answer lands when the drag ends. A held answer is dropped if the view edits or unmounts first.
  - When the view goes, the read in flight is aborted, the retry cleared and a late answer dropped.
- **The board (`KanbanView`)** reads `board` through the hook with `{ hold: whenIdle }`.
  - Gone: the Supabase reads, the second read after 2 s, the `postgres_changes` channel and the refresh broadcast.
  - `BoardNote` is now the route's `BoardCard`, and the page passes the route's cards as they are.
  - Each change it shows before its action answers calls `edited()`: a card moved, columns reordered, a column added, renamed or deleted. After an action that landed it calls `notifyWorkspaceChanged(ws)`. A refused move or delete still reads the board again.
- **The timeline (`TimelineView`)** reads `timeline`. `TimelineNote` is now `TimelineItem`, in the route's order. A reorder calls `edited()`, then `notifyWorkspaceChanged`.
- **The graph (`GraphView`)** reads `graph`.
  - `src/components/graph/graphData.ts` maps the route's answer to what the 3D view draws (`toGraphData`, which the page uses too).
  - An answer that changes nothing is left alone (`sameGraph`), and the dots that stay keep where the library laid them out (`keepLayout`). The old code patched single rows instead.
  - `GraphNode.dmOnly` is now `restricted`, and `GraphView` no longer takes `nodeLimit` (the route applies it).
- **The tree (`NotesTree`)** reads `tree`.
  - `treeItems` (in `noteTree.ts`, which the layout uses too) gives each note its tags.
  - It shows whichever came last: the layout's render or the route's answer. Its own changes render the layout again through the action's `revalidatePath`, so an optimistic move still holds until then.
  - `change()` calls `edited()`, then `notifyWorkspaceChanged`. Refresh notes reads the route instead of calling `router.refresh()`.
  - New folders in an answer start open, as they do from the layout.
- **The note's panels and the palette (DL-T26's)** call `notifyWorkspaceChanged` in place of `broadcastRefresh`, and `NoteGraphPanel` listens with `useWorkspaceRevision`. Their reads and writes stay on Supabase until DL-T26.
- **Removed:** `src/lib/workspaceSync.ts` and its test, and all of `src/lib/boardSync.ts`. Its in-process `notifyBoardUpdate` and `subscribeBoardUpdates` made the tree refresh after a board panel change, which the revision does now; `getRecentUpdate` had no users.
- **Boundaries:** the three views are off the supabase and copy lists, and `workspaceSync.ts` is off the supabase list. Still listed: supabase 9, copy 2, server-only 5.
- **Changes from the plan:**
  - **A shared hook** instead of `fetchJson` and `useWorkspaceRevision` in each view, so its rules are written and tested once: the latest read wins, the view's own changes aren't undone, lost access, retries.
  - **Pages don't pass their revision** (DL-T24's open window). Each view reads its route once on mount instead, which also brings whatever changed since the page rendered. What's left is a change landing between that read and the poller's first answer, both sent on mount; it shows at the next change.
  - **All of `boardSync.ts` goes,** not only its broadcast parts.
- **Known, until DL-T26:** the note's panels, the title and the wikilinks still write through Supabase, which doesn't move the revision.
  - An open board, timeline, graph or tree in another tab shows those changes at the next change made through the app, or on reload. Until now `postgres_changes` showed them at once.
  - DL-T26 moves those writes onto the actions. **Don't merge between DL-T25 and DL-T26.**
- **By design (spec, decision 7):** saving a note's text doesn't move the revision. On an open board or timeline, a card's or row's excerpt follows at the next change or on reload, not while someone types.
- **Tests:**
  - **Shared helper:** `src/lib/data/testing/views.ts`. It puts the routes behind a stubbed fetch (answered, or held in flight), fakes the revision module so a test moves it by hand (`notifyWorkspaceChanged` is a spy), and gives `render` and `settle` under `act`.
  - **`useWorkspaceData.test.ts` (22):** the mount read, revision moves, the latest read winning, `edited()`, 401, 403 and 404, the retry steps and their reset, the hold, unmounting (including a failing read in flight), `refetch()`, new callbacks, and a new route.
  - **`KanbanView.test.ts` (16),** with Board and the dialogs stubbed: the page's board, then the route's; a revision move; the drag hold; each change shown at once, then told, not undone by an older answer, and put back or read again when refused.
  - **`TimelineView.test.ts` (5),** with the kit's `ListView` stubbed.
  - **`GraphView.test.ts` (3),** with `next/dynamic` stubbed: the route's answer, the layout kept, an unchanged answer left alone. **`graphData.test.ts` (16).**
  - **`NotesTree.test.ts` (7),** on the kit's real Tree: the route's answer, revision moves and Refresh notes, a new layout render, a change (told, an older answer dropped, refused), a new note. **`treeItems`** in `noteTree.test.ts`.
  - The page test checks the graph's `restricted`.
- **Checks:** 1360 passed and 1 skipped (95 files); typecheck 0 errors; boundaries 294 files; build exit 0; `git diff --check` clean.
- **Deliberate breaks:** all 68 caught, after two fixes to the first run of 69.
  - It missed a failure after unmounting being retried without the hook's mounted check in its catch. That check was redundant, because unmounting clears the request, so it went.
  - It missed a line whose target alone changed. A new `sameGraph` case covers it.
  - **The hook:** no mount read; the revision unheard; an older answer landing or not aborted; edits ignored; a held answer landing after unmounting; `edited()` doing nothing; a refusal retried or not rendering the page again; 401 or 404 retried; no retry, no backoff, failures never reset; a pending retry kept on a read; a replaced read's failure retried; the hold ignored; unmounting without aborting, keeping the retry or staying mounted; `refetch()` after unmounting; stale callbacks; the workspace id unencoded.
  - **The board:** no hold; columns or cards unread; a move, reorder, add, rename or delete not marked as edited; nobody told; a refused move or delete not read again.
  - **The timeline:** the answer ignored; the reorder not marked as edited; nobody told; a refused reorder kept.
  - **The graph:** the answer ignored; the layout lost; an unchanged answer redrawn; links not updated. In `graphData`: targets uncounted, untitled, restricted, folder and the size floor lost. In `sameGraph`: name, restricted, folder or size ignored; laid-out ends compared as text; sources, targets or either count unchecked. In `keepLayout`: the old values winning or the layout dropped. In `endId`: objects read as text.
  - **The tree:** the answer or a new layout render ignored; a change not marked as edited; nobody told after a change or a new note; Refresh notes dead; new folders closed. In `treeItems`: every tag on every note, or tags reversed.

## DL-T26 The note's panels, wikilinks, title, restricted switch and palette on the routes: done (2027-01-02)
- **The board panel (`BoardPanel`)** reads `notes/[noteId]/board` through `useWorkspaceData`: the columns, the note's column and whether it is on the timeline. It starts from the page's values.
  - Picking a column calls `setNoteColumn` (null takes it off the board; the server puts the card at the end). The timeline switch calls `addNoteToTimeline` or `removeNoteFromTimeline`.
  - Each change shows at once, after `edited()`. A refusal puts it back with a toast; a change that lands calls `notifyWorkspaceChanged`. While one change is being saved, another pick or switch is ignored.
- **The tags panel (`TagsPanel`)** reads `notes/[noteId]/tags`. An editor also reads the workspace's `tags` for suggestions, minus the note's own. Someone who can't edit sees the tags as text, and the workspace's tags aren't read.
  - A change is trimmed, lower-cased, deduplicated and sorted, then saved through `changeNoteTags` as what was added and removed. The action merges and answers with the note's tags after, which are shown. No change means no save. A refusal says so and reads the tags again.
- **The links panel (`NoteLinksPanel`)** reads `notes/[noteId]/links`: the note's links and the notes that mention it, with Untitled for an empty title.
  - The picker searches `notes/search` 200 ms after typing stops. It leaves out this note and those already linked: at most 200 ids go in the address, and the browser filters the rest. It shows the first 8.
  - A newer search aborts the one in flight, and a late answer is dropped. The empty list says Searching, The notes could not be searched, or No note by that name.
  - Adding and removing call `addLink` and `removeLink`. Each shows at once after `edited()`, goes back with a toast when refused, and tells the workspace when it lands.
- **The graph panel (`NoteGraphPanel`)** reads the workspace's `graph` route and draws the note's neighbours up to the chosen depth. A link either way is a line. The route holds at most the 500 latest edited notes (`GRAPH_NOTE_LIMIT`), so a note outside them shows alone.
- **The wikilinks (`WikilinkExtension`):** a new `[[title]]` looks up `notes/by-title`.
  - Found: it links from this note through `addLink`, tells the workspace when that lands, and points at the note.
  - No such note: a button that makes it with its link in one write (`createLinkedNote`), tells the workspace and goes to it. Refused: a toast, and the button comes back.
  - A failed lookup shows plain text, so a click can't make a second note with that name. `WikilinkView` is exported for its tests.
- **The title (`useNoteTitle.ts` on `titleSaver.ts`)** is saved with `renameNote` 500 ms after typing rests, and on leaving the field.
  - Saves run in order. A title already stored isn't saved again, so leaving the field after the last save changes nothing and moves no revision.
  - A refusal, or an action that throws, marks it unsaved, and the saves after it still run.
  - A title the page brings shows unless the field is being edited, and counts as stored. `router.refresh()` after a save is gone: the revision brings the tree and the views along.
- **The restricted switch (`RestrictedControl`)** moves out of `NoteView` and saves through `setNoteRestricted`, which renders the page again. It shows at once and goes back with a toast when refused. Anyone else sees a mark on a restricted note.
- **The palette (`WorkspacePalette`):** while it is open, `LiveNotes` reads the `tree` route on opening and on each revision move, so it finds a note made or renamed elsewhere. Closed, it asks nothing and keeps the last notes it read, until the layout renders again with its own.
- **Boundaries:** the six editor files are off the supabase list. What's left there is `lib/supabase/admin.ts`, `client.ts` and `server.ts`, for DL-T28. Still listed: supabase 3, copy 2, server-only 5.
- **Changes from the plan:**
  - **No wikilink autocomplete list.** The extension never had one: `[[title]]` resolves on the by-title route. A suggestion list would be new work, outside this task.
  - **The note's graph reads the workspace's graph** rather than a route of its own, so it shares the 500-note cap.
  - **The palette reads only while open.** This also closes a staleness DL-T25 brought in when the tree stopped calling `router.refresh()`.
  - **The title saving and the restricted switch get their own modules,** so they can be tested without the editor.
- **Closed: DL-T25's gap.** Every write from the note's screen goes through an action, so it moves the revision, and open views in other tabs follow within a poll. The branch can merge again once CI has run.
- **Tests (77 new):**
  - `BoardPanel` 15, with the kit's Select and Switch stubbed; `TagsPanel` 10, with TagInput stubbed; `NoteLinksPanel` 18, with ComboBox and `next/link` stubbed.
  - `NoteGraphPanel` 2, with `next/dynamic` and ResizeObserver stubbed; `WikilinkExtension` 9 (the node view alone, with the editor element made in the test).
  - `RestrictedControl` 5, `titleSaver` 6, `useNoteTitle` 8, and `WorkspacePalette` 4, with CommandPalette stubbed.
- **Checks:** 1437 passed and 1 skipped (104 files); typecheck 0 errors; boundaries 306 files; build exit 0; `git diff --check` clean.
- **Deliberate breaks:** all 95 caught, after one fix round. The first run caught 90, missed 4, and skipped 1 whose pattern had gone stale after a comment edit.
  - The 4 misses, each now covered by a test: an unencoded search query (no test typed a character that needs encoding); a failed search's label sticking after a search that worked; leaving the title field keeping the typing timer; a title from the page not counted as stored.
  - **The board panel:** the route's columns, column or timeline unread; a pick or the switch not marked as edited; either working while another change is pending; the same column saved again; add and remove swapped; a refusal kept; nobody told; stuck pending; the page's columns ignored.
  - **The tags:** the answer ignored; no lower case, no trim, empty tags kept; a no-op saved; not marked as edited or not shown at once; the server's answer ignored; a refusal not read again; nobody told; the workspace's tags read for viewers, unread, or including the note's own.
  - **The links:** links or backlinks unread; Untitled lost; no delay; this note or the linked ones not excluded; the query unencoded or untrimmed; an older search landing or not aborted; no browser filter; more than 8; a failure shown as none or sticking; the wrong label; adding or removing not marked as edited; the picker kept; a refused add or remove kept; nobody told; the wrong link removed.
  - **The graph panel:** Untitled lost; links one way only; the answer ignored.
  - **The wikilinks:** the title unencoded; a failed lookup shown as missing; not linked; a link untold or told when refused; a found note not pointed at; a resolved link looked up again; the source note not passed, or an empty one passed; a refused make stuck or silent; a made note untold or not opened; an unknown title clickable.
  - **The restricted switch:** a refusal kept; nobody told; not shown at once; the mark or the switch shown to everyone.
  - **The title:** a stored title saved again; a saved title not kept; saves out of order; a failure stopping the rest; a refusal shown as saved; nobody told; the page's title ignored. In the field: no delay; not unsaved while typing; a timer kept by a blur or by typing; a blur not saving; edits overwritten by the page; the page's title not shown or not stored; focus ignored; a stale status callback; nobody told.
  - **The palette:** reading while closed; never reading; the read ignored; a new layout render ignored; opening untracked.

## DL-T27 The viewer's read-only interface, the invite role and the members role menu: done (2027-01-02)
- **`src/lib/data/access.ts`:** `WorkspaceAccess { canWrite, canSeeRestricted, canInvite, canManageMembers }`, and `READ_ONLY` with every flag false. Shared with client components, so it imports nothing.
- **`src/server/services/access.ts`:** `workspaceAccessOf(r)`. Each flag is `r.can()`'s answer, so the rules stay in one place:
  - `canWrite`: `note.create` (the same writers as `folder.write`, `board.write` and `image.upload`);
  - `canSeeRestricted`: `note.view` of a restricted note;
  - `canInvite`: `invite.manage`;
  - `canManageMembers`: `member.manage`, asked about an editor who isn't the actor.
- **`src/components/shell/workspaceAccess.tsx`:** `WorkspaceAccessProvider` and `useWorkspaceAccess()`. Outside a provider, a screen is read-only.
- **The workspace layout** reads the flags with the tree in one `pageRead` and puts the provider around the shell. The sidebar, the tree and the palette no longer take `currentRole`; they read `canSeeRestricted` and `canWrite`.
- **For someone who can't write (a viewer):**
  - **The tree** has no New folder or New note, and no row menus (move, rename, delete, new inside).
  - **The palette** offers no New note (`paletteGroups` takes `canCreate`). Neither does the home page's empty state: the page asks `note.create` itself.
  - **The board** has no Add column, column menus, drags or menu moves. **The timeline's** rows don't move. Neither empty state says how to fill it.
  - **The note:** the editor is read-only (`editable: Boolean(collab) && canEdit`, with `canEdit` in `useEditor`'s deps), and the toolbar (formatting and image upload) is gone. The title was already disabled. The board panel shows the note's column and timeline as text.
  - **The tags and links panels** already had no controls for them (DL-T26's `canEdit`), and the restricted switch follows `canRestrict`.
  - **Wikilinks** in a read-only editor find the note to link to, but save no link, change no text, and offer no button to make a missing note.
- **The invite panel** has a Joins as choice (the kit's SegmentedControl): Editor, chosen first, or Viewer. `createInvite(ws, role)` sends it, and each open link says the role it gives.
- **The members list** offers Admin, Editor and Viewer (`ASSIGNABLE_ROLES`), and several members can be admins.
  - The members page takes `canInvite` and `canManage` from `workspaceAccessOf`. `canManage` replaces `isOwner`, which was a role comparison.
  - The owner's note about one admin at a time is now what each role may do.
- **Boundaries:** the members page and the invite panel no longer use the old role words, so they are off the copy list, which is now empty. Still listed: supabase 3, server-only 5.
- **Changes from the plan:**
  - **No `role` in the context:** the flags are all a screen needs, and without the role no screen can compare role names.
  - **The editor is editable when the member can write.** The plan's `editable: !canWrite` had it the wrong way round.
  - **The note's screen keeps the page's `canEdit`** (`note.edit` with the note's restricted flag) rather than the layout's `canWrite`. The board panel takes it as a prop.
  - **Wikilinks for viewers,** not in the plan: without it, a viewer's tab would try to save links and offer to make notes.
- **Not covered by tests:** `NoteView` has none (TipTap and the collab provider). Its read-only editor and hidden toolbar are checked only by reading the code, and the production viewer check (spec §13) covers them.
- **Tests (25 new):**
  - New files: `InvitePanel` 5, `MembersView` 3, `workspaceAccess` 2.
  - Added cases:
    - the layout's access for the owner, an admin, an editor, a viewer, a personal workspace's owner, and a viewer elsewhere;
    - the home page for a reader, and the members page's `canManage`, invite roles and the owner's note;
    - the tree 3, the palette 1 and `paletteGroups` 1, the board 3, the timeline 2, the board panel 1, the wikilinks 3.
  - The view tests wrap views in `withAccess`, with `EDITOR_ACCESS` and `OWNER_ACCESS` from `testing/views.ts`.
- **Checks:** 1462 passed and 1 skipped (107 files); typecheck 0 errors; boundaries 312 files; build exit 0; `git diff --check` clean.
- **Deliberate breaks:** all 46 caught, after one fix. The first run missed the owner's row getting a role menu: the only test was viewed by the owner, whose row is also theirs. A test viewed by someone else covers it.
  - **The flags:** everyone writing or inviting; writing checked as viewing; restricted notes for all; managing oneself, or managing checked as inviting; `READ_ONLY` writing; the context's default writing; the provider dropping its access; the layout changing it.
  - **The tree and the palette:** row menus or New buttons for everyone; restricted notes marked for everyone; New note for everyone, or `canCreate` ignored.
  - **The board and the timeline:** Add column, card or column moves, the drag hold, column menus or the empty-state help for everyone; a writer losing moves; timeline rows moving for everyone, or its help shown to all.
  - **The board panel:** controls for everyone; the column unnamed; the timeline words swapped.
  - **The wikilinks:** always editable; a read-only editor saving; a found note not shown; the make button for readers.
  - **The invites:** the role not sent; Viewer chosen first; any role kept; a row without its role; the roles reversed; the page losing an invite's role.
  - **The members:** no Viewer; rows or the list editable by everyone; the owner's row editable; managing checked as inviting; the owner's note shown to inviters.
  - **The home page:** New note for everyone.

## DL-T28 The Supabase leftovers: done (2027-01-02)
- **Deleted:** `src/lib/supabase/admin.ts`, `client.ts` and `server.ts`, and `src/lib/database.types.ts`. Nothing had imported them since DL-T27.
- **Packages:** `@supabase/ssr` uninstalled, and with it `cookie`, which only it used. `@supabase/supabase-js` stays, for image storage on the server (`adapters/supabase/storage.supabase.ts`) and Realtime in the browser (`lib/collab/transport.supabase.ts`).
- **`npm run types`** is gone from `package.json`. The Kysely `Database` type is kept by hand, as the CTO file decided.
- **`next.config.mjs`:** the `images.remotePatterns` entry for `*.supabase.co` is gone. Nothing uses `next/image`: images come through `/api/images/…`, which redirects to a signed URL.
- **`server-only`** is now in the five files that were listed for it: `db/values.ts`, and `mergeDocs.ts`, `saveRequest.ts`, `saveWithMerge.ts` and `validateState.ts` in `server/docs/`. The client's test double still uses the Yjs helpers under Vitest, where `server-only` is empty. The scripts that use `values.ts` run with `--conditions=react-server`. The comments that said these files had no `server-only` are updated.
- **The boundary allowlist is empty:** every list. Its note says to fix a file, never to list one. 308 files pass 7 rules.
- **`.env.local.example`:**
  - says what Supabase is still for (Realtime and image storage) and what the app does without it;
  - adds `SUPABASE_JWT_SECRET`, which was missing, with where it is in the dashboard;
  - no longer calls the admin id `auth.uid()`.
- **The build** passes with no Supabase variables at all, and with only the browser's two (CI's placeholders). Both adapters read their variables per request, so no page needs them while building.
- **Not changed:**
  - CI keeps its two placeholders on the build step.
  - `lib/images.ts` still reads `NEXT_PUBLIC_SUPABASE_URL`, to map old public image URLs in notes to the image route.
  - The boundary rule still counts `src/lib/supabase/` as Supabase, so the wrapper can't come back under its old name.
- **Found:** in this worktree, TypeScript resolves packages up into the main checkout's `node_modules` (and Node the same way), which still has `@supabase/ssr`. So a local typecheck passes an import of a removed package. CI's clean `npm ci` would fail it, and the boundary check fails it everywhere.
- **Tests:** none new. The boundary check's own tests already cover the package rule and the wrapper.
- **Checks:** 1462 passed and 1 skipped (107 files); typecheck 0 errors; boundaries 308 files, nothing listed; build exit 0 with no Supabase variables and with the browser's two; `git diff --check` clean.
- **Deliberate breaks:** all 11 caught, after one change of detector. The typecheck didn't catch a page importing `@supabase/ssr` (see Found); the boundary check does.
  - **Supabase back:** a view importing supabase-js; a page importing `@supabase/ssr`; the wrapper file recreated; the generated types imported again.
  - **`server-only` taken out** of each of the five files, one at a time.
  - **The allowlist:** a stale entry.
  - **A client view** importing the server's doc rules.

## DL-T29 The drift check and the backup export: done, both run on live (2027-01-02)
- **`src/server/db/readOnly.ts`:** `inReadOnlySnapshot(db, fn)` runs `fn` in one transaction whose first statement is `set transaction isolation level repeatable read, read only`. It checks both settings before calling `fn`, so every query sees one moment and Postgres refuses any write (SQLSTATE 25006). The statement is sent as SQL rather than through Kysely's builder, so it doesn't depend on the dialect passing it on.
- **`src/server/db/drift.ts`:** `readCatalog(db)` reads 11 sections in one snapshot:
  - tables (kind, RLS on and forced, replica identity) and columns (type, nullability, default, generated, identity);
  - constraints, indexes, and policies in `public`, `storage` and `realtime`;
  - functions: signature, result, language, security definer, volatility, settings, grants, and an md5 of the body;
  - triggers on public's tables and those elsewhere that call a public function (`auth.users`' sign-up trigger), with whether each is enabled;
  - table and column grants, the `supabase_realtime` publication's tables, and the storage buckets.
  - The reads run with `search_path` set to `pg_catalog` alone, so every name comes out schema-qualified the same way on both sides.
  - Lists (grants, privileges, roles, settings, MIME types) come back as `text[]` and `catalogRow` sorts them in JavaScript, by code unit. Live sorts text by its collation, case-insensitively, so an `ORDER BY` in SQL put `PUBLIC` in a different place there (below).
  - Left out, so that different Postgres versions compare equal: newer Postgres's NOT NULL rows in `pg_constraint` (columns cover them), Postgres 17's MAINTAIN privilege, and functions an extension owns (`pg_trgm`).
  - `diffCatalogs(live, migrations)` lists what is only on live, missing on live, or different field by field. `formatDrift` prints it. `runDriftCheck(db, openReplay)` refuses a database without `auth.users`, then reads live's catalog and a fresh replay's, and closes the replay.
- **On the replay,** the catalog counts match the spec and the DL-T4 comparison: 9 tables, 54 columns, 30 constraints, 32 indexes, 39 policies, 13 functions and 6 triggers. There are also 36 table grants, 7 column grants, 3 publication tables and 1 bucket.
- **`src/server/db/liveExport.ts`:**
  - `readExport(db)` reads every table in `public` (each row as `to_jsonb`, so types load back exactly), plus `auth.users` (`id`, `email`, `raw_user_meta_data`) and `auth.identities` (`user_id`, `provider`, `provider_id`, `identity_data`). It reads all of them in one snapshot, with each table's `count(*)`.
  - `encodeExport` and `decodeExport`: gzip JSON with a format name and version. Decoding checks the shape, and its errors never quote a value.
  - `loadExport(db, data)` loads an export into a replay in one transaction. It sets `session_replication_role = replica`, so no trigger runs (the old sign-up trigger would add a profile and a workspace for each user) and foreign keys aren't checked. It refuses a table or a column the target lacks, rather than dropping it.
  - `exportTarget(out)` accepts only a new `*.json.gz` file in a folder that exists and isn't inside any git repository. It follows symbolic links, and checks this worktree, its main checkout and any other repository.
  - `writeExportFile` writes with mode 600 and never over an existing file. It removes the file if anything fails after the file exists.
  - `runExport(db, out, openReplay)` runs the whole sequence. It checks the path before touching the database, refuses a database without `auth.users`, reads the snapshot and writes the file. It then reads the file back and loads it into a fresh replay, comparing both counts with the snapshot's. It throws only while nothing is on disk. After that, a failed check is reported as a problem and the file stays.
- **`src/server/db/scriptOutput.ts`:** `describeTarget` and `describeError`, moved out of `db-migrate.ts`. An error prints as its name and code. A message our own code wrote (`[db]`, `[export]` or `[drift]`) prints in full, with the database error's name and code after it, because our messages name tables, columns and files, never values.
- **Scripts:** `scripts/drift-check.ts` (`npm run drift:check`; exit 0 for no drift, 1 for drift, 2 when it can't run) and `scripts/export-live.ts` (`npm run export:live -- --out <file>`; exit 0 when written and checked, 1 when written but a check failed, 2 when nothing was written). Both print the host and database name, counts and definitions, never a credential or a row. For live, run them with `--env-file=` pointing at the main checkout's `.env.local`.
- **`testing/supabase.ts`:** the stub gains `auth.identities`, with the columns the export and DL-T30's account import read.
- **Changes from the plan:**
  - **Grants come from the ACLs** (`aclexplode`), not `information_schema.role_table_grants`. That view lists only grants involving the current user's roles, so it could read differently on live and on PGlite. Column grants are added.
  - **Functions are compared by their attributes and a hash of the body** (`prosrc`), not `pg_get_functiondef`, whose text can change between Postgres versions.
  - **Added:** RLS flags, replica identity, whether each trigger is enabled, the publication and the buckets. DL-T5 found the publication differs on live.
  - **The export is also loaded into a replay** after it is written (spec §10: "checked by loading it into PGlite"), not just counted.
- **The drift check on live,** 2027-01-02, with the user's go-ahead ("Run the drift check"), using the main checkout's `.env.local` (the pooler). It was read-only and read the catalog only.
  - **First run:** 14 differences. 11 were false: the same 11 functions had the same five EXECUTE grants, in a different order, because live's collation sorts `PUBLIC` among the lowercase names and PGlite sorts it first. The fix above sorts lists in code. A test re-grants in another order, and `catalogRow` is tested on its own.
  - **Second run, after the fix:** 3 differences, all expected from DL-T5. Live's `supabase_realtime` publication holds none of `notes`, `tags` and `note_links`, which `000008` adds.
  - **Everything else matches the migrations:** 9 tables, 54 columns, 30 constraints, 32 indexes, 39 policies, 13 functions (bodies, settings and grants, `get_invite` and `can_access_collab_topic` closed to `anon`), 6 triggers, 36 table grants, 7 column grants, RLS, replica identity and the bucket.
  - **No fix migration for the publication:** the old app already runs on live without it, the new one uses no `postgres_changes`, and neither the switch nor its reverse touches the publication. So the rollback target is live as it is. The check exits 1 on this drift, and will go on doing so.
- **The export on live,** 2027-01-02, with the user's go-ahead ("Run the export"), read-only, using the main checkout's `.env.local`:
  - **Where:** the folder the user chose, `~/Backups/mindmap` (created with mode 700), as `mindmap-live-2027-01-02.json.gz`: 316.8 KiB, mode 600. It is outside every git repository and is never committed.
  - **Counts in the snapshot:** folders 20, invites 9, kanban_columns 6, note_links 236, notes 125, profiles 9, tags 20, workspace_members 17, workspaces 12, auth.users 9, auth.identities 9. The 9 profiles and 9 identities agree with DL-T2's count.
  - **Checked:** the file read back, and loaded into a PGlite replay, gives the same counts (exit 0).
  - **Not checked:** whether the user's Supabase plan keeps backups of its own, and when (spec §10 asks for their time to be noted). That needs the dashboard.
- **Tests (45 new):** drift 15, export 24, script output 6. They use PGlite replays and temporary folders; the export test seeds rows in every table, with Unicode, nested JSON and microsecond times, and checks the round trip value by value.
- **Checks:** 1507 passed and 1 skipped (110 files); typecheck 0 errors; boundaries 317 files, nothing listed; build exit 0; `git diff --check` clean.
- **Deliberate breaks:** all 57 caught, after one test added and one break fixed. Two of them, on the list sorting, came after the live run.
  - **Missed at first:** the snapshot's guard removed. Nothing made the `set transaction` statement fail to take effect, so a test now swaps it for a no-op with a Kysely plugin. The helper must refuse, without running the callback.
  - **A faulty break:** "function grants ignored" added a field instead of hiding the grants. Rewritten to make them a constant, it is caught.
  - **The snapshot:** not read only; read committed; no guard.
  - **The catalog:** no `search_path`; MAINTAIN kept; NOT NULL rows kept; extension functions kept; the `auth.users` trigger lost; storage policies lost; a policy's condition, a function's body or grants, a trigger's enabled state, RLS or defaults ignored; grants without grantee; column grants, the publication or the bucket's `public` flag lost.
  - **The lists:** left unsorted; read as plain text.
  - **The diff and the output:** the kinds or sides swapped; changes ignored; a missing field not counted as none; whitespace kept; none not shown; a non-Supabase database accepted; the replay left open.
  - **The export:** more auth columns; a public table skipped; a column dropped from rows; any version, format, rows or table name accepted; triggers run on load; unknown columns dropped or unknown tables skipped; a missing count side ignored.
  - **The file:** any suffix; inside a repository; links not followed; an existing file allowed; readable by all; overwriting; a failed file kept; someone else's file removed.
  - **The sequence:** the path checked after the database; a non-Supabase database accepted; the load not checked; a load failure thrown instead of reported; the replay left open.
  - **The output helpers:** the user shown in the target; a database message shown; the cause dropped.
  - **Boundaries:** `drift.ts` without `server-only`; the `@/` alias in `liveExport.ts`.

## DL-T30 The account import and the per-user access check: done, on fixtures (2027-01-02)
- **Also in this task:** the SDE record is whole again (`aa42cc7`). DL-T29's record had been written with `open(p, 'w').write(open(p).read() + …)`, which empties the file before reading it, so since `5f8225f` it held only the DL-T29 section. It is now the version before that commit plus DL-T29's section.
- **`src/server/repos/notes.ts`:** one visibility rule, `visibleNotes(w)` (this workspace, outside the trash, restricted ones only for owners and admins), used by `listTree`, `requireVisibleNote` and `requireVisibleNotes`. New `listVisible(w)`: every visible note's id and `restricted`, with no limit, for the after list. Contract tests on all three engines.
- **`src/server/db/accountImport.ts`** (Postgres with Supabase's `auth` schema only):
  - `planAccountImport(db)`, the dry run, in one read-only snapshot. `applyAccountImport(db, now)` reads again inside its own transaction.
  - **Per Google identity:** an `account` row to add (`provider_id` `'google'`, `account_id` the identity's `provider_id`, a UUIDv7 id, both times `now`), already there for the same profile, or one of the problems below.
  - **Blocking, so `--apply` writes nothing:** a Google id already on another profile's account row; an identity whose `identity_data.sub` isn't its `provider_id` (an identity with no `sub` is taken as it is).
  - **Reported, not blocking:** Google identities without a profile (skipped); profiles without a Google identity (they can't sign in after the switch); identities of other providers.
  - **Profiles:** `email_verified` and `image` are filled by the expand and switch steps' rule, counting only rows that change.
  - **Refuses** a database without `auth.users`, and `--apply` before the expand step. It rolls back unless, afterwards, every importable identity has its row and no profile is left to fill.
  - `added` is counted from the rows there afterwards, not the rows sent.
- **`src/server/db/accessCheck.ts`,** the before list and what both sides share:
  - `readAccessBefore(db)`: one read-only snapshot. It refuses a database without `auth.users`, or whose `notes` has no row-level security or no SELECT policy (so after the switch it refuses), or whose `authenticated` role can bypass it.
  - Then `set local role authenticated`, and per profile both claim settings (`request.jwt.claim.sub` and `request.jwt.claims`, local to the transaction). Readable is `select id from public.notes`. Editable adds the USING condition of notes' UPDATE and ALL policies for `authenticated`, read from `pg_policies`: permissive ones joined by `or`, restrictive ones by `and`; none permissive means nothing editable.
  - The list: `mindmap-access-list` version 1, the side, the time, and per profile two id lists, all sorted in code. `encodeAccess` is gzip JSON. `decodeAccess` takes ids only (UUIDs) and refuses anything else.
  - `compareAccess` gives users in both, users in one list only, and per user the readable and editable ids missing and extra. `formatComparison` prints counts, never an id.
- **`src/server/services/accessAfter.ts`:** `readAccessAfter(db)`, in one read-only snapshot. It refuses unless `0003_switch` is recorded. For each profile and each membership: `openWorkspace`, then `listVisible`; editable is what `can('note.edit', { restricted })` allows. NotFound (unapproved, or a role the app doesn't know) gives no notes; any other error stops it.
- **`scripts/appModules.ts`:** `registerAppModules()` installs a `module.registerHooks` resolve hook (Node 22.15 or newer), so a script can `import()` app code under plain Node. `@/x` and extensionless imports from files in `src/` resolve to `x.ts` or `x/index.ts`; `next/navigation` resolves to Next's own server build (`next/dist/client/components/navigation.react-server.js`, as `create-compiler-aliases.js` maps it for the react-server layer), since the browser build needs React's client half. It must be a dynamic `import()` after the call, because Node resolves static imports before any code runs.
- **Scripts:**
  - `npm run accounts:import [-- --apply]`. Exit 0: nothing to look at. 1: read or written, but a problem is reported. 2: refused or failed, nothing written.
  - `npm run access:check -- --before --out <file>`, `--after --out <file>`, `--compare <first> <second>`. The file goes through `exportTarget` and `writeExportFile`: a new `*.json.gz` outside any repository, mode 600. The path is checked before the database is touched. Exit 0: written, or the same. 1: they differ. 2: refused or failed.
  - Both print counts only, and answer an unknown option with the usage line, exit 2.
- **`scriptOutput.ts`:** `[import]` and `[access]` messages print in full, like `[db]`, `[export]` and `[drift]`.
- **`testing/supabase.ts`:** its comment no longer says RLS as the browser roles is out of reach. It runs, as `authenticated`, with the stub's `auth.uid()`.
- **Tests:**
  - `accountImport.test.ts` (8), on a replay:
    - refusals without `auth.users`, and the dry run and the refusal before expand;
    - the import after expand, with three late sign-ups' profiles filled by the rule: confirmed with an avatar, unconfirmed with a `picture`, and one who has their own image;
    - a second run adding nothing; the two refusals, writing nothing;
    - a rollback when a written row isn't there afterwards (a trigger drops it);
    - a run after the switch for a sign-up in between. A Supabase sign-up after the switch, with no profile, is skipped and reported, and another provider's row with the same account id is ignored.
    - Better Auth's own `findAccountOwnerByKey`, which its Google callback calls first, finds each profile from its row.
  - `accessCheck.test.ts` (14), on a replay in the cut-over's order:
    - the before list after expand (owner, DM, player, a non-member with a personal note, an unapproved member; a restricted and a trashed note), with no role or claims left after its snapshot;
    - no update policy for `authenticated` (nothing editable), and a restrictive one (editable narrowed, readable not);
    - the RLS refusal, and the after side refusing before the switch;
    - the after list equal to the before list after the switch;
    - an error other than NotFound stopping the after list;
    - a viewer and an unapproved user both caught as differences;
    - a list written and read back with mode 600;
    - plus the list, comparison and file-format units.
  - `scripts/appModules.test.ts` (4): the resolver, and plain Node loading `accessAfter.ts` with the hook and failing without it.
  - `scripts/liveScripts.test.ts` (4): both scripts run as Node runs them, with no database setting: the usage, the path and setting refusals (nothing written, no database opened), and `--compare`'s three exit codes, with no id printed.
  - `notes.contract.test.ts` (+2), `scriptOutput.test.ts` (+2 assertions).
- **Found, and changed in the plan:**
  1. **A sign-up between the import and the switch would have no account row,** and with implicit linking off, couldn't sign in after the cut-over. DL-T35 ran the import again before the switch, which left a few minutes open, and spec §10's cut-over list didn't run it at all. Both now run the import right after the switch and before the merge: the switch drops the old sign-up trigger, so nobody new gets a profile through Supabase after it. The test shows the import works after the switch.
  2. **The old notes policies need no `auth` schema grant:** they call `auth.uid()` only inside `security definer` helpers with `search_path` pinned. A grant added to the stub made no difference to any test (a break showed it), so it was taken out again.
  3. **The first break run left an `x.db` in the worktree:** two breaks let a script open the SQLite file the test named. The tests now point SQLite at a temporary folder and check that nothing is created there.
- **Checks:** tsc 0 errors; boundaries: 327 files pass 7 rules, nothing listed; Vitest 1541 passed and 1 skipped (114 files); build exit 0; `git diff --check` clean. The notes contract tests ran on SQLite only here; Postgres and MySQL wait for CI.
- **On live (2027-01-02, read-only, each with the user's go-ahead at that moment):**
  - **The import's dry run:** 9 Google identities, 9 account rows to add, none there yet, and no problems (exit 0). The profiles to fill are known only after the expand step.
  - **A trial before list:** live let `postgres` act as `authenticated`, and live's `auth.uid()` read the claims the script sets. 9 users, with 579 readable and 579 editable user-note pairs, in `~/Backups/mindmap/access-before-trial-2027-01-02.json.gz` (2.9 KiB, mode 600). Both ran through the transaction pooler (port 6543), so `set local role` and `set_config(..., true)` hold there for the transaction.
  - **The trial checked against the export:** the old notes rules applied by hand to the morning's export (`crosscheck30.ts`, counts only) give the same 579 pairs. All 9 users' readable sets match exactly, with no note missing or extra, and the editable sets match too. Two users read no notes.
- **Not run yet:** `--apply` waits for DL-T32, after the expand step. The before list for the cut-over is taken in DL-T35, just before the switch; the trial file is only a first look.
- **Deliberate breaks:** 80 of 80 caught (`mutate30.py`), in the notes rule, the import, both lists, the comparison, the file format, the loader, the scripts and the boundaries. The first run caught 67 of 82. The 15 misses were: 2 parts of the code that did nothing (the expand check's column count, and the stub's grant), both removed; and 13 gaps in the tests, all now covered. Those were: a Google identity with no profile, another provider's account row, the profile rule's three cases, a write that didn't land, claims left after the snapshot, no update policy, sort order, a user in one list only, a database error in the after list, and the loader's `src/` boundary.

## DL-T31 The cut-over rehearsal: passed on live's export (2027-01-02)
- **Built:**
  - **`src/server/db/rehearsal.ts`:** `runRehearsal(data, { openReplay, readAfter, now, onStep })` loads the export into a fresh replay of the old Supabase migrations and runs live's sequence. It stops at the first step whose check fails:
    1. **load:** the replay's counts against the export's;
    2. **drift:** no fix migration (DL-T29); the replay's publication is emptied, as live's is, and the step reports how many are left;
    3. **baseline**, then **expand** (`0002` with `000015`), keeping the expanded catalog;
    4. **import:** the dry run's problems stop it, then `applyAccountImport`;
    5. **before list**, with a snapshot of every exported table;
    6. **switch:** row by row, only the pairs in `SWITCH_CHANGES` may change (`dm`→`admin`, `player`→`editor`, `campaign`→`shared`, `restricted` false→true);
    7. **import again:** reported only. A row it could add would already have stopped the switch's check;
    8. **after list:** the same as the before list;
    9. **reverse switch:** the catalog is the expanded one again, only `0001_baseline` and `0002_expand` are recorded, and against the snapshot only `REVERSE_CHANGES` remain (`restricted` stays copied);
    10. **before list again:** the same as the first.
  - **`rowChanges` and `checkChanges`:** rows are matched on each table's primary key (read from `pg_index`), else on the whole row; objects compare with their keys sorted. Reports hold counts and the names of tables and columns, never a value. A step's error goes through `describeError`.
  - **The after list is a parameter** (`readAfter`), so the module keeps the relative `.ts` imports Node needs. The script passes `readAccessAfter` after `registerAppModules()`.
  - **`scripts/rehearse-cutover.ts`** (`npm run rehearse:cutover -- --export <file>`) reads the export and prints each step as it passes. Exit 0 when every step passed, 1 when it stopped, 2 when it refused. It needs no database setting, opens only the replay in memory, and writes nothing.
  - **`src/server/db/testing/exportFixture.ts`:** a fixture export made the way live's is, for the module's and the script's tests.
- **The run on live's export** (`~/Backups/mindmap/mindmap-live-2027-01-02.json.gz`, 05:27 UTC): **passed all 11 steps**, in under 3 seconds:
  - 11 tables and 472 rows loaded, the same as the export; 3 publication tables taken out;
  - 9 account rows written, 0 profiles filled (the expand step fills them itself);
  - 9 users, with 579 readable and 579 editable user-note pairs, before;
  - the switch changed 5 roles, 3 workspace types and 2 `restricted` flags, and nothing else;
  - the second import added nothing; the after list was the same as the before list;
  - the reverse switch brought back the expanded catalog, forgot `0003_switch`, and left only the 2 `restricted` flags changed; the second before list was the same as the first.
  - Recorded in `decisions/qa/data-layer.md`.
- **Tests:**
  - `rehearsal.test.ts` (14):
    - it passes on the fixture, with each step's report and no id printed;
    - it stops at the load (a table the replay lacks; a replay that already holds rows);
    - at the import (a `sub` that isn't the Google id);
    - at the switch (a trigger that stamps another column);
    - at the after list (a lost note);
    - at the reverse switch (a function reworded; a reverse file that leaves `0003_switch` recorded; a role not as before);
    - at the second before list (`auth.uid()` answering for one user, outside what the catalog check reads);
    - units for `rowChanges` and `checkChanges`.
  - `liveScripts.test.ts` (+2): the usage and read refusals; a passing and a stopping run as Node runs the script, with no id or email printed.
- **Found:**
  1. **Nothing in the cut-over sequence needed a fix:** the rehearsal passed on its first run on live's export.
  2. **Four checks no run could reach were taken out,** so every check left has a test that makes it fail:
     - the second import's guards: a sign-up would already stop the switch's check;
     - a recount after the import: the import checks its writes before it commits;
     - a check that the publication was empty after the drop: the drop works or throws, and the report still counts what is left;
     - an `[rehearsal]` tag for `describeError`: no rehearsal message goes through it.
  3. **The rehearsal takes a backup from before the expand,** as spec §10 orders it. The replay is the old migrations, and `loadExport` refuses a table the replay lacks. An export taken after DL-T32 holds `account`, `session` and the new columns, so it can't be rehearsed as the code stands. A fresher backup before the cut-over, so a restore loses fewer writes, would need a mode that expands the replay before the load.
  4. **`export:live` after the cut-over would copy secrets.** It exports every `public` table, so Better Auth's `session.token`, `account`'s `access_token`, `refresh_token`, `id_token` and `password`, and `verification.value` would go into the file. Before the cut-over those tables are empty or hold no tokens: the import writes ids only. For DL-T34: leave those columns or tables out before any export after the cut-over.
  5. **Node's type stripping refuses parameter properties** (`constructor(readonly lines)`): the first run of the script stopped on it. It is a staff rule now.
- **Checks:** tsc 0 errors; boundaries: 331 files pass 7 rules, nothing listed; Vitest 1557 passed and 1 skipped (115 files); build exit 0; `git diff --check` clean.
- **Not run yet:** nothing on live, and none is needed: the rehearsal reads the export file only. CI for DL-T10 to DL-T31 waits for the next push.
- **Deliberate breaks:** 37 of 38 caught (`mutate31.py`). They covered the steps, the row comparison, the run and the script, and what the rehearsal rehearses: the switch (a player made a viewer; `restricted` not copied) and the reverse switch (an editor made a DM; a notes policy that shows the trash; `0003_switch` left recorded). The one missed was the check that the publication was empty after the drop, which nothing could fail. It was taken out, and the break that skips the drop is still caught through the step's report.

## DL-T32 Preparing live: the baseline, the expand and the account import, run on live (2027-01-02)
- **On live, each with the user's go-ahead at that moment,** through the pooler (port 6543), from this branch:
  1. **Read-only checks first:**
     - the drift check: only the `supabase_realtime` publication's 3 tables, as in DL-T29, so no drift fix;
     - the migrate dry run (`--to 0002_expand --mark-applied 0001_baseline --with-supabase`): it would run `0001_baseline` and `0002_expand`;
     - a fresh export, `~/Backups/mindmap/mindmap-live-2027-01-02-pre-expand.json.gz` (08:16 UTC, 316.8 KiB, mode 600). It has the same counts as the morning's and was checked by loading it into PGlite;
     - the rehearsal on that export: all 11 steps passed;
     - a before list (`access-before-2027-01-02-pre-expand.json.gz`): 9 users with 579 readable and 579 editable pairs, the same notes as the 07:22 trial.
  2. **The baseline recorded:** `db-migrate.ts --apply --to 0001_baseline --mark-applied 0001_baseline`.
     - Kysely created `app_migrations.kysely_migration` and `kysely_migration_lock`, and only `0001_baseline` is recorded.
     - `anon` and `authenticated` have no use of the schema, and no Kysely table is in `public`.
     - It ran on its own, not in one command with the expand as DL-T5 wrote it, so the migrator's tables were checked on live before any DDL.
  3. **The expand:** `db-migrate.ts --apply --to 0002_expand --with-supabase`, in one transaction; live refused no statement. Afterwards (read-only):
     - `0002_expand` and `20240101000015` are recorded;
     - `session`, `account` and `verification` have RLS on, no policies, and no `select` for `anon` or `authenticated`;
     - `profiles_email_key` is there, and `profiles_id_fkey` is gone;
     - the 2 claim policies are on `realtime.messages`, beside the 2 old ones;
     - there are 33 `public` policies, 5 `public` triggers and the `auth.users` trigger, the same counts as the old migrations replayed;
     - all 9 profiles are verified and have an image; no note is restricted yet, and no revision has moved;
     - a before list gives the same notes for all 9 users as before the expand.
  4. **The account import:** the dry run first (9 to add; 0 profiles to fill, since the expand had filled them), then `--apply`, which wrote 9 rows and checked them in the same transaction. Afterwards:
     - the dry run finds all 9 there;
     - each row matches its Google identity and profile;
     - none holds a token or a password, and there are no sessions;
     - a before list still gives the same notes for all 9 users.
- **Live now:** `0001_baseline` and `0002_expand` are applied; `0003_switch` and `0004_cleanup` are pending. The old site runs as before.
- **Found:** nothing was refused and nothing needed a fix. Live's `postgres` could run every statement of `000015`, the Realtime policies included (through `supautils`), as DL-T5 expected but PGlite could not check.
- **The checks after each step** were scratch scripts outside the repository, read-only in `inReadOnlySnapshot`, printing counts and names only. The policy and trigger counts to compare came from a replay of the old migrations.
- **The user's part of DL-T32, still to do:**
  - the production redirect URI (`<production origin>/api/auth/callback/google`) on the Google OAuth client;
  - the five Production variables on Vercel: `BETTER_AUTH_SECRET` (new and random), `BETTER_AUTH_URL` (the production origin, with no trailing slash), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `SUPABASE_JWT_SECRET`.

  The running site reads none of them; the cut-over's deploy does.
- **From now on:**
  - Backups of live hold the new tables, so the rehearsal can't load them (DL-T31). The last backup it can load is `mindmap-live-2027-01-02-pre-expand.json.gz`.
  - Someone who signs up before the cut-over gets a profile from the old trigger. The switch fills their profile fields again, and the import after the switch adds their account row.
  - DL-T18's Realtime tokens can now be tried against live: `000015`'s claim policies exist.
- **Not run yet:** CI for DL-T10 to DL-T31. DL-T32 changed no code.
- **Deliberate breaks:** none: DL-T32 changed no code.

## DL-T33's findings fixed: QA-1, QA-2, QA-4, QA-5; QA-3 was the test browser (2027-01-02)
- **QA-1, `updated_at` on doc saves:** `createKyselyDocStore`'s `save` and `seed` set `updated_at: toDbTime()`, as every other note write does. Release 2 relied on `notes_set_updated_at`, which `000016` drops. A contract test on every engine checks that a save and a seed that land set it, and that refused ones leave it alone.
- **QA-2, a viewer and a note with no stored document:** new `src/lib/collab/viewerStart.ts`, used by `NoteView` when the page has no `yjs_state`, the body has text, and the member can't edit.
  - `startForViewer` asks for the stored document first (`getDoc`), in case an editor converted the note after the page was rendered. If there is none, the viewer converts the text itself (`buildSeedUpdate`), read-only and never saved. If the check fails, it still shows the text, which the page already delivered, and logs only the status.
  - Two conversions of one text are different Yjs documents: each is a new client. Merging them would show the text twice. So the viewer's own conversion never meets the stored one: it stays alone in the editor, and the provider gets a separate, empty document.
  - `watchForStoredDoc` waits for the first transaction a peer brings to that empty document. An editor stores the conversion before it joins the channel, so this means a stored document exists. Then, after `GAP_RELOAD_FIRST_MS` (long enough for the editor's first save), it reopens the note (`setLoadAttempt`), this time from the stored document.
  - It watches transactions, not `update` events: an edit that builds on text the empty document doesn't have goes to Yjs's pending queue, and Yjs emits no `update` for it.
  - With its own conversion, a viewer shows no cursors (`CollaborationCursor` is left out: their positions belong to the stored document), but the presence bar still lists editors.
  - **Limits:** a viewer whose connection is down when the first edit arrives stays on its own conversion until the next edit or a reload. After the reopen, edits made before it reconnected wait for a gap or a save, as for any viewer who joins mid-session (ADR-008).
  - **Not done:** there is no conversion of notes on the server, so none is needed at the cut-over.
- **QA-3, a page that never opened:** not the app. React 19.3 reveals a streamed part of the page on the next `requestAnimationFrame` (`$RC`, `$RV`), and while the browser pane is hidden it draws no frames, so nothing is revealed. The page's `visibilityState` still reads "visible".
  - This held for any role: the owner's reload got stuck the same way.
  - A screenshot draws a frame, which is why some stuck pages showed the server's HTML and still never hydrated: React's hydration retry waits for the frame after that.
  - With the pane shown, 6 of 6 reloads as a viewer opened. No code change.
  - **For QA:** judge a full load only with the pane shown, or after a screenshot. The text "Loading the note" is in the React Server Components payload in the page's scripts, so `textContent` finds it even on a page that opened.
- **QA-4, a viewer's board:** `Board.tsx`'s column header computes the column moves only when the board can reorder columns, and shows its menu only when that leaves something in it. Cards show their drag handle only when cards can move: React Aria's `allowsDragging` is true whenever the list has drag hooks, even disabled ones. New `Board.test.ts` (jsdom) renders the real board for someone who can move things, someone who can't, and a column menu with only its own entries.
- **QA-5:** `NoteView` shows the save status only to someone who can edit.
- **Checks:**
  - `npm run typecheck`: clean.
  - `npm run check:boundaries`: 334 files pass 7 rules.
  - Vitest: 117 files, 1568 passed, 1 skipped (11 new).
  - `next build`: passes.
- **Deliberate breaks:** 13 of 13 caught (`mutate33.py`), across `viewerStart` (9), the doc store's seed (1) and the board (3). `NoteView`'s wiring has no unit test. It was checked in the browser (`decisions/qa/data-layer.md`, the recheck).

## DL-T33's CI run, and a follow-up to QA-4 (2027-01-02)
- **Pushed with the user's go-ahead** ("Push for CI"): `60777c9..4888a92`, 31 commits (the DL-T9 record to DL-T33's fixes). `vercel.json` turns deployments off for this branch. Before the push, the commits were scanned for secrets, emails and local paths; the only env file is `.env.local.example`, with placeholders.
- **CI run 53279224409 on `4888a92`: green. 117 files, 1988 passed and 3 skipped (the same 3 as DL-T9's run), on SQLite, PGlite, Postgres 17 and MySQL 8.4; the boundaries, the type check and `next build` passed too.** The first CI run of DL-T10 to DL-T33. The doc store's contract tests ran 32 times, 8 on each engine.
- **QA-4 follow-up, found in CI's log:** React Aria logged "Draggable items in a GridList must contain a <Button slot="drag"> element" for every card on a viewer's board. The warning is not limited to dev builds. Hiding the handle had left the list's drag hooks in place, and React Aria counts a card as draggable whenever the list has them.
  - The card list now gets its drag hooks only when cards can move (`dragAndDropHooks={moveCard ? dragAndDropHooks : undefined}`), so a viewer's cards aren't draggable and show no handle.
  - `Board.test.ts` now checks that nothing is logged, for a viewer and for an editor. It fails on `4888a92`'s board.
  - Checks: types clean, boundaries pass, Vitest 1568 passed with no drag warning in the suite.
  - Not in CI yet, and not rechecked in the browser: the real board renders in the jsdom test.

## DL-T34: the export leaves out Better Auth's secrets (S-DL-1)
- This closes DL-T31's note 4, "`export:live` after the cut-over would copy secrets".
- `src/server/db/liveExport.ts` now has `OMITTED_TABLES` (`public.session`, `public.verification`) and `OMITTED_COLUMNS` (`public.account`: `access_token`, `refresh_token`, `id_token`, `password`). `readExport` leaves those tables out of the data and the counts, so the file, the snapshot and the replay still agree. After a restore everyone signs in again, and the account rows still link each Google account to its profile.
- `liveExport.test.ts` has a new test, "readExport after the cut-over". It runs the real `0002_expand` on a replay, with a session, an account holding tokens and a password, and a verification row. It fails on the old code.
- Checks: types clean, boundaries pass, Vitest 1569 passed and 1 skipped (117 files).
- The rest of the review is in `decisions/security/data-layer.md`.

## DL-T34: a 10-minute collab token, and checked names (S-DL-2, S-DL-3; the user: "Fix them here")
- **S-DL-2:**
  - `COLLAB_TOKEN_SECONDS` is 600 (it was 3600), and the browser's `RENEW_BEFORE_MS` is 3 minutes (it was 10). A token can't be revoked, so its life is how long someone who loses access keeps the live channel. An editor could keep sending there.
  - `realtimeToken.supabase.test.ts` checks the pair together: at most 10 minutes, a margin of at least four heartbeats, and at least 5 minutes between requests.
  - The spec's §6 and the architect's failure table say 10 minutes now. ADR-008 still says an hour, as accepted.
- **S-DL-3:**
  - `checkUserUpdate` (`src/server/auth/betterAuth.ts`) is Better Auth's `user.update.before` hook.
  - A name is `parseName(…, PERSON_NAME_MAX)`: 1 to 80 characters with no control characters, stored trimmed. A picture is an https address of at most 2048 characters, or null. Anything else gets Better Auth's 400.
  - Unit tests are in `betterAuth.test.ts`. A contract test through `/api/auth/update-user` fails without the hook.
