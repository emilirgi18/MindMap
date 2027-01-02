# Staff Engineer: data-layer (2026-12-31)
ADR: `.10x/adrs/008-portable-data-layer-and-better-auth.md` · Extends the conventions in [yjs-sync](yjs-sync.md)

## Boundaries (enforced in CI by `scripts/check-boundaries.mjs`)
- **`@supabase/*`** may be imported only in `src/server/adapters/supabase/**` and `src/lib/collab/transport.supabase.ts`.
- **`getDb`** and `@/server/db` (other than `import type`) may be imported only by:
  - `src/server/{repos,services,docs,auth,events}/**`
  - `src/server/db/**`
  - scripts.
- **No client component** imports `@/server/**`, except `import type`.
- **Screens never spell a stored role or type.** "campaign", "DM", "dm only" and "player" must not appear in `src/app` or `src/components` copy. Words come only from `src/lib/labels.ts`.
- **Every file under `src/server/`** starts with `import 'server-only'`, except pure type files.
- **Also checked** (DL-T7):
  - **Migrations** import only `kysely`, `kysely/migration` and their own folder, which is why they skip `server-only`.
  - **In `scripts/` and `src/server/db/`,** value imports carry their extension and never use `@/`, because Node runs them.
- **How the check reads these rules** (DL-T7):
  - The Supabase wrapper in `src/lib/supabase/` counts as `@supabase/*`.
  - Relative paths count the same as `@/` ones.
  - Test code (`*.test.*`, `testing.*`, `testing/`) is exempt.
  - Today's offenders are listed in `scripts/boundary-allowlist.json`. The list only shrinks.

## Writes and transactions
- **Every write** runs through `writeWorkspace(db, user, workspaceId, fn)` or a service, and so inside `db.transaction().execute(...)`. Nothing writes outside a transaction.
- **Repositories** take an `Executor`, which is `Kysely<Database> | Transaction<Database>`, and never open their own transactions.
- **Inside `writeWorkspace`'s `fn`,** use only `w.db`, the transaction. SQLite and PGlite have one connection, which the transaction holds, so a query on the outer `db` waits forever (DL-T9).
- **Ids from outside** (URL, form, body) go through `parseId` (`src/lib/data/ids.ts`) before a query. The scopes and the facts query do this already (DL-T9).
- **Restricted notes:** every note read and write adds `restricted = false` unless `seesRestricted(w)` (`repos/shared.ts`). So for an editor a restricted note is `NotFound`, as if it weren't there, and no read happens before the write (DL-T10).
- **Names and titles** from outside go through `parseName` or `parseTitle` (`src/lib/data/names.ts`), and tags through `parseTag`. A failure is `BadRequest` (DL-T10, DL-T11).
- **Links and tags** are read and written only through visible notes (`requireVisibleNote`, or the same conditions in a join). A link needs both ends visible (DL-T11).
- **Positions** (board, timeline) are numbered by the server from ids in order: 0, 1000, 2000 (`POSITION_STEP`). A request never sends a position. Ordered lists go through `parseOrder` (`repos/shared.ts`) (DL-T12). The actions pass the browser's list on as it came (DL-T20), and a list that names anything stale fails whole; the screen reloads on the error.
- **Every note write sets `notes.updated_at`,** board and timeline moves included, as the old trigger did (DL-T12).
- **Writes that depend on a note** first check the action on an unrestricted note, which refuses viewers before anything is read. They then load the note and check again with its real `restricted` (DL-T11).
- **Lock order** (DL-T14): a write locks the workspace's row before any row in it. `writeWorkspace` does it by bumping the revision; a service that can't use it takes the row with `forUpdate` first (`redeem`, the site admin's `deleteWorkspace`). So two writes to one workspace wait for each other instead of deadlocking.
- **Services** (`src/server/services/`) take `db` and the `CurrentUser`, or a user id for the server-only ones, and open their own transaction. A thin wrapper around `writeWorkspace` and a repository isn't a service (DL-T14).
- **Storage after the commit** (DL-T14): a delete removes files through the StoragePort only once its transaction has committed, with `removeWorkspaceFiles`, which logs a failure and never throws. A rollback then keeps the files, and a storage failure doesn't bring the rows back.
- **Time checks** bind `now`, taken as a parameter that defaults to `new Date()` so tests can fix it, never the database's `now()` (DL-T13, DL-T14).
- **Success** is counted in matched rows, `Number(result.numUpdatedRows)` or `numDeletedRows`, never changed rows.
  - The `mysql2` pool sets the `FOUND_ROWS` client flag.
  - A contract test updates a row to its own values and expects 1 on all three engines.
- **No `RETURNING`.** Ids are generated in the app (`newId()`, UUIDv7), so after an insert the code already knows the id.

## Portable SQL helpers (`src/server/db/values.ts`, `sql.ts`)
- **Booleans:** `toDbBool` and `fromDbBool` (exist).
- **Times:**
  - `toDbTime(value)` returns a `Date` to bind, and `fromDbTime(value)` returns ISO 8601 in UTC. Repositories return ISO strings.
  - `mysql2` uses `timezone: 'Z'`, and each connection sets `time_zone = '+00:00'`. On SQLite the connection wrapper stores a `Date` as ISO text ending in `Z` (Better Auth's format), so text order is time order. Changed in DL-T3: times were to be bound as text.
- **Ids:** `newId()` from `uuid` v7. Existing v4 ids stay.
- **Unique pairs** (tags, links): `insertIgnore(executor, table, values, conflictColumns)` uses `onConflict(...).doNothing()` on Postgres and SQLite. On MySQL it uses a no-op `ON DUPLICATE KEY UPDATE`, not `INSERT IGNORE`, which would also hide foreign-key errors (changed in DL-T3). It returns nothing. `upsert(...)` writes one row, with `onConflict(...).doUpdateSet` or `onDuplicateKeyUpdate`.
- **Search:** `containsText(column, term)`, which is `lower(col) LIKE ? ESCAPE '!'` with the term lowercased and passed through `escapeLike()`. `!` replaced a backslash in DL-T3, because MySQL writes a backslash in `ESCAPE` differently. An exact match ignoring case uses `equalsTextIgnoringCase(column, text)`, which is `lower(col) = lower(?)`, never `LIKE` (DL-T11).
- **Trees:** `WITH RECURSIVE` through Kysely's `withRecursive`.
- **Dialect branches** live only in `src/server/db/`, through `dialectOf(executor)`. Repositories and services stay dialect-free. Row locks use `forUpdate(executor, query)`.
- **Column types:**
  - Indexed or unique text uses `varchar(n)` on MySQL (tag names 100, tokens 64, emails 320).
  - `body` and `yjs_state` use `longtext` on MySQL.
  - MySQL tables use `utf8mb4_bin`, so text compares exactly (case and accents count), as on Postgres and SQLite. The default `utf8mb4_0900_ai_ci` would make "Lore" and "lore" clash in a unique key (found in DL-T4).
  - MySQL 8.0.19 or later: TEXT columns take defaults only as expressions (8.0.13), and a CHECK is replaced with `ALTER TABLE … DROP CONSTRAINT` (8.0.19; DL-T5).
  - A multi-row insert names the same columns in every row. Kysely fills a missing one with `DEFAULT` on Postgres and MySQL, but with `NULL` on SQLite, which breaks a NOT NULL column with a default (found in DL-T6).
  - On Postgres, Kysely's `kysely_migration` and `kysely_migration_lock` live in the schema `app_migrations` (`migrationTableSchema` in `createMigrator`), which Supabase's browser roles can't use. Elsewhere they sit beside the app tables (DL-T5).
- **Names:** snake_case columns everywhere, Better Auth's tables included (through its field mapping).
- **Policy** (DL-T8):
  - `can(actor, action, resource)` takes the actor with its role, type and approval as stored, and parses them itself.
  - A note action's `{ restricted }` is a required argument; a missing one counts as restricted.
  - A new action needs a case in the `switch` (`never` check) and a row in the matrix.
- **Enum values** (roles, workspace types, invite roles) are listed once in `src/lib/data/roles.ts`. Migrations copy them into `CHECK` constraints on Postgres and MySQL. SQLite gets none, because it can't change a constraint in place. `parseRole` validates on every engine.
- **New tables on Supabase:** every Kysely migration that creates a table runs with a Supabase SQL step in the same transaction. That step revokes `anon` and `authenticated` and turns RLS on, because Supabase's default privileges grant new `public` tables to both.

## Errors and responses (`src/server/errors.ts`)
- **Typed errors:** `Unauthorized`, `NotFound`, `Forbidden`, `Conflict`, `BadRequest`.
- **Mappings:**
  - `toActionResult(fn)` turns them into `{ error }` with a short user-facing message.
  - `toRouteResponse(fn)` turns them into 401, 404 (`Forbidden` too), 409 or 400.
- **Unexpected errors** are logged with a tag (`[data-layer]`, `[auth]`, `[storage]`, `[realtime]`) and answered generically.
- **Never send** a database error message, a token or note content to the client or into the logs. Today's actions return `err.message`, and that stops.

## Server actions and routes
- **Server actions** are public endpoints.
  - Each one validates every argument by hand: `parseId` (UUID shape), `parseName(value, max)`, `parseRole`, `parsePosition`. There's no schema library.
  - Each one returns `{ error?: string }`, plus data where needed.
  - Keep `revalidatePath` where the acting tab shows server-rendered data, as today.
- **GET routes** answer JSON with `Cache-Control: no-store` and `{ error }` on failure. They never accept writes. Paths are `/api/w/[workspaceId]/<view>`.
  - Each reads through `readAsCurrentUser` (DL-T22, `services/reads.ts`), one line per route, and a list comes wrapped in an object (`{ items }`, `{ names }`, `{ notes }`), never bare, so a route can add a field later.
- **Client data access** lives in `src/lib/data/`: `fetchJson`, `useWorkspaceRevision` and `notifyWorkspaceChanged`. Components never build fetch calls by hand, and never import supabase-js.

## Better Auth
- **Pin `better-auth`** to `~1.7.x`. Take its schema from its own generator and copy it into a Kysely migration, rather than running Better Auth's own migrate on the live database.
- **One instance** in `src/server/auth/betterAuth.ts`, with:
  - Google only
  - `user.modelName: 'profiles'` and the field map
  - `approved` with `input: false`
  - UUIDv7 `generateId`
  - a 5-minute cookie cache
  - `trustedOrigins` set to `BETTER_AUTH_URL`.
- **Tests** prove that sign-up and `update-user` ignore `approved`.
- **Say every security default out loud** (DL-T15): `advanced.disableOriginCheck: false`, `telemetry.enabled: false` and `emailAndPassword.enabled: false` are in the config. Better Auth picks some defaults from the environment, and skips its origin and callback checks when `NODE_ENV` is `test`.
- **Made on first use** (DL-T15): `getAuth()` builds the instance on the first request, so `next build` runs without `BETTER_AUTH_*` or `GOOGLE_*`. A missing variable is named in the error; its value never is.
- **Better Auth's log** goes through its `logger.log` option: its own message with `[auth]`, and any error object through `logUnexpected`.
- **Every return address goes through `safeNext`** (DL-T16, `src/lib/safeNext.ts`): `next`, `callbackURL`, and any later redirect taken from a query. It accepts exactly what Better Auth's `isSafeRelativeURL` accepts, and a contract test keeps the two in step when Better Auth is upgraded.
- **The pages around sign-in read the account through `src/server/auth/account.ts`** (DL-T16): a fresh profile read, never the session's five-minute copy of `approved`.
- **`getCurrentUser` reads `headers()` before it makes the instance** (DL-T16): that is what keeps `next build` from prerendering a page that asks who is signed in.
- **The proxy decides nothing** (DL-T16): it sends a visitor without Better Auth's cookie to `/login`. Every page, action and route checks the session and the role itself.
- **Files go through `getStorage()` and the StoragePort only** (DL-T17). The store signs URLs; it never decides who may upload or read. Check the scope first (`image.upload`, or opening the workspace), then ask for the URL.
- **The server names every uploaded file** (DL-T17): `<newId>.<ext>`, with the extension taken from the checked type, never from the file's name. The browser only PUTs to the URL it is given.
- **Storage errors are reported by name and status** (DL-T17), like database errors: `StorageApiError 500`, never the message. The adapter logs nothing itself.
- **Realtime tokens are signed only in `services/realtime.ts`** (DL-T18). The token lists the exact topics and Realtime's policies only compare against it, so `collab.receive` and `collab.send` are checked there and nowhere else. A token is never logged.
- **The browser joins collab channels only through `createSupabaseTransport`** and the page's one token source (DL-T18). Never call `setAuth(token)` by hand on a supabase-js client: its own `accessToken` callback puts the anonymous key back after the join and on every heartbeat.
- **A viewer sends nothing on a channel** (DL-T18): `canSend: false`, and `reloadOnGaps` with the doc route's GET for what it misses.
- **Actions write through `actionWrite`** (DL-T19, `services/writes.ts`): one `writeWorkspace` transaction as the signed-in user, `{ data }` or `{ error }`, and the workspace's pages refreshed only after the write has landed. Check the type of anything a repository would take on TypeScript's word (`flagArg`, `optionalIdArg`, `tagChangesArg`); ids, titles, names and tags are parsed by the repositories.
- **The site admin's actions go through `siteAsCurrentUser`** (DL-T21, `services/writes.ts`): `openSite` as the signed-in user, so anyone else gets `NotFound` and nothing runs. They refresh their admin page only after the write has landed.
- **Action arguments come in one order** (DL-T19): the thing changed, the workspace, then the new value.
- **A write made while typing, or one a panel reloads itself, doesn't refresh the page** (DL-T19, `refresh: false`): `revalidatePath` in an action re-renders the page.
- **Pages read through `services/pages.ts`** (DL-T23): `pageRead(ws, fn)` for a workspace's page and `sitePageRead(fn)` for the site admin's, both as the account read fresh. Signed out or no profile goes to `/login`, unapproved to `/pending`, and `NotFound` or `Forbidden` to `notFound()`, so a page never shows that a workspace or note exists. A layout doesn't guard its pages: they render alongside it, so each page reads through `pageRead` itself.
- **A page works out what the member may do with `can()` and passes it to the view as flags** (DL-T23: `NoteView`'s `canEdit` and `canRestrict`). Views don't compare role names.
- **Browser-side tests run in jsdom** (DL-T24): `// @vitest-environment jsdom` as the file's first line, fake timers, the network stubbed, and no module state left behind (a test stops what it started and checks that). A hook is tested by rendering a small component with `react-dom` inside `act`.
- **A view listens for changes with `useWorkspaceRevision` and refetches its own route; after a write that landed it calls `notifyWorkspaceChanged`** (DL-T24). It never polls, opens a channel or subscribes to Supabase itself.
- **A view reads its route with `useWorkspaceData(ws, route, apply, { hold })`** (DL-T25), not with `fetchJson` and `useWorkspaceRevision` by hand.
  - It shows its page's data first; the hook reads on mount and on each revision move.
  - It calls `edited()` as it shows a change of its own before the action answers, and `notifyWorkspaceChanged` once the action lands.
  - Its tests use `src/lib/data/testing/views.ts`: stub what draws (Board, ListView, the 3D graph) and drive its props, or use the kit's real parts where they render in jsdom (the Tree).
- **A change shown before its action answers goes back when refused** (DL-T26): put it back, or read the route again, with a toast in plain words. `notifyWorkspaceChanged` runs only once the action has landed.
- **A field that saves while someone types queues its saves and skips a value already stored** (DL-T26, `titleSaver.ts`). A later value then never lands first, leaving the field moves no revision, and an action that throws counts as refused without stopping the saves after it.
- **A part that only needs fresh data while it is open reads only while open** (DL-T26: the palette's `LiveNotes`). Mount the reader with it, so a closed one asks nothing.
- **Screens hide what the member can't do through `useWorkspaceAccess()`** (DL-T27). The workspace layout works out the flags with `can()` (`workspaceAccessOf`); screens never see a role name, and without a provider a screen is read-only. Where a page has a narrower flag of its own, such as the note page's `canEdit` for one note, the page's flag wins. The server checks every write anyway.
- **A script that reads live does it in `inReadOnlySnapshot`** (DL-T29, `src/server/db/readOnly.ts`), the Supabase check included, and keeps its logic in a module that tests run on a PGlite replay. It prints through `scriptOutput.ts`: the target without credentials, and errors as name and code, with only our own `[db]`, `[export]`, `[drift]`, `[import]` or `[access]` messages in full.
- **Anything compared across two databases is ordered in code, not by `ORDER BY` on text** (DL-T29). Live's collation sorts case-insensitively and PGlite's by byte, so the same grants listed in SQL order differed.
- **A file holding member data goes through `exportTarget` and `writeExportFile`** (DL-T29): a new file outside any git repository, mode 600, removed if writing fails, and never printed.
- **A script that needs app code outside `src/server/db`** calls `registerAppModules()` (`scripts/appModules.ts`, DL-T30) and then loads it with a dynamic `import()`. App code keeps its `@/` imports; a static import would be resolved before the hook exists. Its tests include one that loads the module under plain Node.
- **Code that Node runs by type stripping** (`scripts/`, `src/server/db/`) uses only TypeScript that can be erased: no parameter properties (`constructor(readonly x)`), enums or namespaces. Found in DL-T31, where a parameter property stopped the script before it ran.
- **A module under `src/server/db/` that needs app code takes it as a parameter** (the rehearsal's `readAfter`, DL-T31), so it keeps its relative imports. Its script loads the app code through `registerAppModules()`.
- **The boundary allowlist stays empty** (DL-T28). A file that breaks a rule is fixed in the same change; it is never listed.
- **In a worktree, a local typecheck or build doesn't prove a package is installed** (DL-T28): TypeScript and Node resolve up into the main checkout's `node_modules`. The boundary check and CI's clean install catch a removed or undeclared package.
- **A control the member can't use isn't drawn** (DL-T27), rather than drawn disabled, and a value they can't change shows as text. View tests wrap the view in `withAccess` from `testing/views.ts`.
- **Page tests call the page as an async function** (DL-T23), on SQLite with the real `redirect()` and `notFound()` and the view components mocked, and read the result with `services/testing/pages.ts` (`outcome`, `propsOf`).

## Migrations and scripts
- **Kysely migrations:**
  - Files are named `src/server/db/migrations/NNNN_snake_case.ts` and export `up`, plus `down` where reversing is safe.
  - They import only `kysely`, `kysely/migration` and `./_types.ts` (the per-dialect column types), never app code, so they never change after they ship. Relative imports carry the `.ts` extension (`allowImportingTsExtensions`), as Node's type stripping needs.
  - A static `index.ts` lists them in order.
- **Supabase-only SQL** stays in `supabase/migrations/` with the existing numbering (`000015_…`). The switch's reverse is a reviewed file, `supabase/rollback/data_layer_reverse_switch.sql`, rehearsed on PGlite.
- **Scripts:**
  - They live in `scripts/*.ts` and run with Node's type stripping (`node scripts/x.ts`, Node ≥ 22.18). They use relative imports only, with the `.ts` extension. A script that imports a file with `import 'server-only'` runs with `--conditions=react-server`.
  - A script that touches the live database is read-only or a dry run by default. It changes data only with `--apply`, and prints what it will do first.
- **`npm run db:migrate`** prints pending migrations. `npm run db:migrate -- --apply` runs them. It is never part of a build or deploy.

## Tests
- **Unit and contract tests** sit next to the code (`*.test.ts`). Contract suites are named `*.contract.test.ts` and run once per engine. The engines:
  - SQLite in memory always.
  - Postgres when `TEST_POSTGRES_URL` is set.
  - MySQL when `TEST_MYSQL_URL` is set.
- **Repository contract suites** use `src/server/repos/testing/fixture.ts`: two shared workspaces, one member of each role, and row helpers that name every column (DL-T10).
- **Contract suites build their schema** by running the real migrations, so migrations are tested on every engine. `createTestSchema` (ADR-003) is retired.
- **The rule matrix** (`src/server/policy/matrix.test.ts`) is table-driven. Each row is an action, a role, a resource and an expected verdict. It covers owner, admin, editor, viewer, a non-member, an unapproved user and the site admin.
- **CI** (`.github/workflows/ci.yml`) adds Postgres 17 and MySQL 8.4 service containers and the boundary check. It doesn't gate Vercel (`decisions/devops/ci.md`).

## Configuration and dependencies
- **New server-only variables**, documented in `.env.local.example`: `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `SUPABASE_JWT_SECRET`. `DATABASE_DIALECT` gains `mysql`.
- **Browser variables:** `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` stay, for the Realtime client only.
- **Added:** `better-auth`, `jose`, `uuid` and `mysql2`, plus `@electric-sql/pglite` and `jsdom` (DL-T24) for development. `mysql2` joins `serverExternalPackages`.
- **Removed after the switch** (all gone by DL-T28): `@supabase/ssr`, `src/lib/supabase/*`, `src/lib/database.types.ts`, `npm run types`, `src/lib/workspaceSync.ts`, and the broadcast parts of `src/lib/boardSync.ts`.
- **After the clean-up migration,** `labels.ts` drops the `dm`, `player` and `campaign` aliases.
