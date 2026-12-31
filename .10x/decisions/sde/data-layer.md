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
