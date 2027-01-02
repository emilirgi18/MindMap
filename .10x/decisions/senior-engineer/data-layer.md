# Senior Engineer: data-layer (2026-12-31)
Plan: `decisions/engineering-manager/data-layer.md` · ADR-008 · Standards: `decisions/staff-engineer/data-layer.md`

## A. Proof and foundation
**DL-T1 Realtime spike.** A throwaway script in the session scratchpad, not committed. Results go in `decisions/sde/data-layer.md`.
- **Sign:** `new SignJWT({ role: 'authenticated', aud: 'authenticated', collab: { read, write } })`, with header `HS256`, `setSubject(userId)`, `setIssuedAt()` and `setExpirationTime('1h')`, signed with `new TextEncoder().encode(SUPABASE_JWT_SECRET)`. Supabase uses the secret's text as is, not base64-decoded.
- **(a) Under today's policy,** which reads `auth.uid()` from `sub`:
  - The user's own note in the test workspace `c6c70775…` must join.
  - A token signed with another secret must be refused.
  - An expired token must be refused.
  - Then disconnect and reconnect, and log whether the `accessToken` callback runs again.
- **(b) [go-ahead] Claim-based policy:** create `spike: claim receive` on `realtime.messages` for topics starting with `spike-`. A topic in `collab.read` must join, and one that isn't must be refused. Drop the policy, and confirm with `select … from pg_policies`.
- **Rules:** never print the secret or a token. Clean up even if a step fails.

**DL-T2 Better Auth schema.**
- `npm i better-auth@~1.7`.
- A config with `user.modelName: 'profiles'`, the field map, `approved` as an extra field, and snake_case fields for `session`, `account` and `verification`.
- Generate the schema once per dialect from Better Auth's own planner, with a throwaway Kysely.
- Note the exact columns, and confirm the adapter call.
- **Done:** `database: { db, type }`, and there is no `issuer` column. The columns and the type choices are in `decisions/sde/data-layer.md`.

**DL-T3 db foundation.** Done; what was built and where it departs from this list are in `decisions/sde/data-layer.md`.
- **`src/server/db/index.ts`:**
  - `DatabaseDialect` adds `mysql`.
  - `mysqlDialect` uses `createPool({ uri, flags: ['FOUND_ROWS'], timezone: 'Z', dateStrings: false, connectionLimit: 3 })`. `mysql2` is added to `serverExternalPackages`.
  - `sqliteDialect` runs `PRAGMA foreign_keys = ON` on each connection (`onCreateConnection`).
- **Helpers:**
  - `values.ts` gains `toDbTime`, `fromDbTime` and `newId` (`uuid` v7).
  - `sql.ts`: `insertIgnore`, `upsert`, `escapeLike`, and `lockForUpdate(qb, dialect)`, which is a no-op on SQLite.
  - `errors.ts` holds the typed errors, `toActionResult` and `toRouteResponse`.
- **`schema.ts`:** every table and column, with the Better Auth tables added in T5.
- **Tricky:**
  - `numUpdatedRows` is a bigint; always wrap it in `Number(...)`.
  - mysql2 takes `flags` as an array or a comma string. Prove it with the same-values update test in T4's harness on CI.

**DL-T4 Baseline and harness.** Done; see `decisions/sde/data-layer.md` for what was built and what it found.
- **`migrations/_types.ts`:**
  - `col.id()`, `col.time()`, `col.bool()`, `col.longText()`, `col.shortText(n)`
  - `checkIn(name, column, values)`, which does nothing on SQLite
  - `pgDefault(sqlExpr)`, which applies only on Postgres, to match the live `gen_random_uuid()` and `now()` defaults.
- **`0001_baseline.ts`:** builds the 9 tables exactly as the live database has them: names, nullability, primary keys, foreign keys with their `on delete` actions, unique constraints, indexes and CHECKs.
  - Leave out the foreign key to `auth.users`; it is Supabase-only.
  - Take the truth from `supabase/migrations/*` plus the drift check (T29). If T29 finds drift, fix the baseline or the live database before T32.
- **Migrator:** `migrations/index.ts` is the static list, and `scripts/db-migrate.ts` wraps Kysely's `Migrator`, with `--apply` and printing what's pending.
- **The harness** (`src/server/db/testing/engines.ts`) lists the engines: SQLite in memory, PGlite (through `kysely-pglite-dialect` or similar, chosen here), Postgres and MySQL. Each test file gets a fresh schema from the real migrations: a new database per file on SQLite and PGlite, and a random schema or database name on Postgres and MySQL.
- `docStore.test.ts` moves onto the harness, and `createTestSchema` is deleted.

**DL-T5 Expand, switch and clean-up.**
- **`0002_expand`:**
  - `profiles` gains `email_verified` (default `false`), `image` (nullable) and `updated_at` (with a Postgres default of `now()`), plus a unique index on `email`.
  - The tables `session`, `account` and `verification`, from T2, with a unique `(provider_id, account_id)`. Use the types listed under DL-T2 in `decisions/sde/data-layer.md`: `uuid` ids on Postgres, and `varchar(255)` for the indexed text on MySQL.
  - `workspaces.revision` (default 0), `invites.role` (default `editor`, with a CHECK), and `notes.restricted` (default `false`), with `update notes set restricted = dm_only`.
  - The role and type CHECKs are widened to allow both the old and new values.
- **`000015` (Supabase), run in the same transaction:**
  - `alter table … enable row level security` and `revoke all … from anon, authenticated` on `session`, `account` and `verification`.
  - `alter default privileges in schema public revoke all on tables from anon, authenticated`.
  - Drop the constraint `profiles_id_fkey` (to `auth.users`).
  - Two claim-based policies on `realtime.messages` for `authenticated`. Receive: `extension = 'broadcast' and realtime.topic() in (select jsonb_array_elements_text(auth.jwt() -> 'collab' -> 'read'))`. Send uses `write`.
  - `scripts/db-migrate.ts --with-supabase 000015` runs both inside one Postgres transaction.
- **`000016` (switch, Supabase part):**
  - Drop every policy on the app tables (by name, from the drift check's list), plus the storage policies and the old collab policies.
  - Drop the 13 functions and 6 triggers. Revoke all on every `public` table from `anon` and `authenticated`.
- **`0003_switch` (Kysely part):**
  - Rename values: `dm` → `admin`, `player` → `editor`, `campaign` → `shared`.
  - `update notes set restricted = dm_only`.
  - Replace the CHECKs with only the new values.
  - It runs after `000016` in the same transaction.
- **`0004_cleanup` and `000017`:** drop `notes.dm_only`.
- **Reverse switch SQL:** values back; recreate the functions, triggers, policies and grants by replaying the relevant parts of `000000`–`000014`; and `dm_only` from `restricted`. It refuses to run if a workspace has two admins or a viewer exists, and lists them first.
- **Tricky:**
  - The drift check's names have to match `000016` exactly.
  - `drop policy if exists` keeps the switch safe to run again.

- **Done in DL-T5 (2026-12-31).** Deviations and the live commands for DL-T32, DL-T35 and DL-T36 are in `decisions/sde/data-layer.md`. In short:
  - `restricted` is copied at the switch only.
  - The migrator's tables are in `app_migrations` on Postgres.
  - MySQL 8.0.19 or later.
  - `000017` resets the replica identity.
  - The two Kysely policy modules use the new names.

**DL-T6 Seed.**
- `scripts/seed-local.ts` refuses unless `DATABASE_DIALECT=sqlite` and the file path is under `.local/`. `.local/` is added to `.gitignore`.
- It runs the migrations (through `0003`), then inserts fixtures with `newId()`. The site admin's id is taken from `ADMIN_USER_ID`, so the admin pages work locally.
- Dev sessions arrive in T16.
- **Done in DL-T6 (2026-12-31):** `npm run seed:local`, with the fixtures in `src/server/db/seedLocal.ts`. It runs every migration. Details are in `decisions/sde/data-layer.md`.

**DL-T7 CI and safety.**
- **`ci.yml`:** add `services: postgres:17` and `mysql:8.4` with health checks, and `TEST_POSTGRES_URL` and `TEST_MYSQL_URL` on the test step.
- **Boundary check:** `scripts/check-boundaries.mjs` with `scripts/boundary-allowlist.json`, listing today's offenders. It fails on an offender that isn't listed, and on a listed file that is now clean but still listed, so the list only shrinks.
- **`vercel.json`:** `{ "git": { "deploymentEnabled": { "claude/awesome-shtern-af3bba": false } } }`. Check that Vercel honours it on the first push. [go-ahead] to push.
- **Done in DL-T7 (2026-12-31):** everything above, plus two more rules (`migrations`, `node-imports`). The first GitHub run passed on all four engines, and Vercel built nothing for the branch. Details are in `decisions/sde/data-layer.md`.

## B. Rules and data
**DL-T8 Policy.**
- `src/lib/data/roles.ts`: `ROLES`, `WORKSPACE_TYPES`, `INVITE_ROLES` and `parseRole`.
- `src/server/policy/can.ts`: one `switch` over the action, with one helper per rule family.
- `matrix.test.ts`: about 120 rows, generated from a compact table of actions against roles plus the special cases: restricted notes, the owner's own role, a personal workspace, an unknown role, unapproved users and the site admin.
- **Done in DL-T8 (2026-12-31):** `roles.ts`, `can()` and a matrix of 388 generated rows. The actor carries the stored role, type and approval, and `can()` parses them. Details are in `decisions/sde/data-layer.md`.

**DL-T9 Scopes.**
- **The facts query:** `profiles.approved`, `workspace_members.role`, and `workspaces.type` and `owner_id`, in one statement.
- **`writeWorkspace` order:**
  1. In the transaction, `update workspaces set revision = revision + 1 where id = ?`. Zero matched rows means `NotFound`.
  2. Load the facts.
  3. Run `fn`.

  Bumping first takes the row lock on Postgres and MySQL, which serializes the position re-indexing per workspace. SQLite serializes writes anyway.
- **Tests:** an error inside `fn` rolls back the revision too, and two concurrent writes on PGlite both land.
- **Done in DL-T9 (2026-12-31):** `repos/facts.ts` (the one facts query), `repos/scope.ts`, `events/revision.ts` and `parseId`. Concurrent writes land on all four engines, Postgres 17 and MySQL 8.4 in CI included. Details are in `decisions/sde/data-layer.md`.

**DL-T10 Notes and folders.**
- **Notes:**
  - The tree list: `id`, `title`, `folder_id`, `restricted`, `updated_at`, ordered as today.
  - `create` checks `note.create`, plus `note.restrict` when restricted.
  - `rename` and `move`: the folder must be in the same workspace and not deleted. `move` and `restrict` follow the same pattern.
  - `softDelete` sets `deleted_at`.
  - Every write sets `updated_at`.
- **Folders:**
  - `setParent` refuses cycles: walk up from the new parent with `WITH RECURSIVE`, and refuse if the folder itself is reached.
  - `softDelete` marks the folder and its descendants, exactly as `deleteFolder` does today (read it first).
- **Done in DL-T10 (2027-01-01):** `repos/notes.ts`, `repos/folders.ts`, `repos/shared.ts`, `src/lib/data/names.ts` and `types.ts`. Two changes from this plan:
  - **Folder delete marks only the folder,** as today's `deleteFolder` does. The two halves of the line above disagree, so today's behaviour was kept until the user decides.
  - **The loop check stops at a folder in the trash,** as today's `wouldNestInItself` does.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T11 Links, tags, search.**
- **Links:** join `notes` twice, both ends filtered. The graph returns visible notes plus the links between them.
- **Tags:** names are normalized as today (read `TagsPanel`), and added with `insertIgnore` on `(note_id, name)`.
- **Search:** `lower(title) like lower(?) escape '\'` with a limit of 20.
- **Done in DL-T11 (2027-01-01):** `repos/links.ts`, `repos/tags.ts` and `repos/search.ts`. Changes from this plan:
  - **Search escapes with `!`,** as changed in DL-T3.
  - **Tags change by adding and removing,** so edits merge.
  - **`byTitle`** was added for wikilinks, with the helper `equalsTextIgnoringCase`.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T12 Board and timeline.**
- **Port** the S-R2-1 fixes from `kanban.ts`: columns are checked against the workspace, and every update matches `workspace_id`.
- **Reorders:** update each id, and count the matched rows. If one is short, throw `NotFound`, so the transaction rolls back.
- **Deleting a column** unassigns its notes within the workspace only.
- **Done in DL-T12 (2027-01-01):** `repos/board.ts` and `repos/timeline.ts`. Changes from this plan:
  - **Positions are numbered by the server** from ids in order.
  - **Stale lists fail whole** instead of putting a note back.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T13 Members, invites, site.**
- **Members:**
  - The list joins `profiles` for name and email.
  - Role changes are owner-only. The target can't be the owner, and the new role is `admin`, `editor` or `viewer`.
  - Removal is owner-only and never the owner. Leaving is for non-owners only.
- **Invites:**
  - The token is `crypto.randomUUID()`, keeping the `uuid` column.
  - Expiry is 7 days (the copy says 7; the old policy allowed 8).
  - The role is `editor` or `viewer`.
- **Site:** the users list, approval, the workspaces list with counts, and the invites list and revoke.
- **Done in DL-T13 (2027-01-01):** `repos/members.ts`, `repos/invites.ts` and `repos/site.ts`. `leave` is new on the server, and `setApproved` lives in `site.ts` for DL-T14 to use. Details are in `decisions/sde/data-layer.md`.

**DL-T14 Services.**
- **`redeem`** runs in one transaction:
  1. `lockForUpdate` the invite by token, where `used_at is null` and `expires_at > now` (a time compared with `toDbTime(new Date())`, not `now()`).
  2. Check the workspace is shared.
  3. Approve the user.
  4. `insertIgnore` the membership with `invite.role`.
  5. Set `used_at`.
- **`deleteWorkspace`** deletes the row and relies on cascades. SQLite needs the pragma from T3. After the commit, it calls `StoragePort.removePrefix(id + '/images')`.
- **`deleteAccount`:** the personal workspace, then the profile. Memberships and ownership follow the baseline's foreign-key actions.
- **Done in DL-T14 (2027-01-01):** `services/workspaces.ts`, `services/invites.ts`, `services/account.ts` and `src/server/storage/index.ts` (`removePrefix` only). Changes from this plan:
  - **`redeem` locks the workspace row, then the invite,** the order every write takes.
  - **No `deleteNote`, `deleteFolder` or `setUserApproved` service:** the repositories inside `writeWorkspace` and `openSite` already do it.
  - Details are in `decisions/sde/data-layer.md`.

## C. Sign-in, storage and Realtime
**DL-T15 Better Auth.**
- **`src/server/auth/betterAuth.ts`:**
  - `betterAuth({ database: { db: getDb(), type: dialect }, account: { accountLinking: { disableImplicitLinking: true } }, telemetry: { enabled: false }, user: { modelName: 'profiles', fields, additionalFields: { approved: { type: 'boolean', defaultValue: false, input: false } } }, … })`
  - `session.cookieCache` set to `{ enabled: true, maxAge: 300 }`
  - `socialProviders.google`
  - `advanced.database.generateId: () => newId()`
  - `databaseHooks.user.create.after: ({ id }) => createPersonalWorkspace(getDb(), id)`
  - `trustedOrigins: [BETTER_AUTH_URL]`
  - the `nextCookies()` plugin.
- **The handler:** `src/app/api/auth/[...all]/route.ts`, which exports `toNextJsHandler(auth)`.
- **The AuthPort:** `getCurrentUser` calls `auth.api.getSession({ headers: await headers() })`, then reads `approved` from the session's user.
- **Tests, on SQLite:**
  - `auth.api.updateUser` with `approved: true` leaves it `false`.
  - The sign-up hook creates "My Notes".
- **Done in DL-T15 (2027-01-01):** `betterAuth.ts`, the route, `requireUser` and `currentUser.betterAuth.ts`. Changes from this plan:
  - **`disableOriginCheck: false` is set,** because Better Auth turns its origin and callback checks off under `NODE_ENV=test`.
  - **The AuthPort's import changes in DL-T16,** together with sign-in.
  - **The tests run on every engine,** not only SQLite.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T16 Sign-in UI and proxy.**
- **The client:** `src/lib/auth-client.ts` calls `createAuthClient()`. `GoogleSignIn` calls `authClient.signIn.social({ provider: 'google', callbackURL: safeNext(next) })`.
- **`safeNext`** accepts only a path starting with a single `/`. It refuses `//`, `/\`, and anything that parses to another origin. Today's callback accepts `//host`, which T34 records.
- **The proxy:** `getSessionCookie(request)` decides the redirect to `/login?next=…`. The admin gate moves wholly into `openSite`.
- **Removed:** `src/app/auth/callback/route.ts`.
- **Dev sessions:** `scripts/seed-local.ts --sessions` creates a session per seeded user through Better Auth's internal adapter. It prints signed cookie values for the browser pane, and only for SQLite.
- **Check:** a real Google round trip on localhost.
- **Done in DL-T16 (2027-01-01):** the client, `safeNext`, the proxy, sign-out, the pages, the dev sessions and their tests. Changes from this plan:
  - **Dev sessions write the rows with Kysely** and sign the token with `makeSignature`, not through the internal adapter.
  - **The admin gate is still in `admin/layout.tsx`** until the admin pages move onto `openSite`.
  - **`src/server/auth/account.ts` was added** (`currentAccount`, `homeWorkspaceOf`), because pages never get the database.
  - **The real Google round trip is still to run,** and needs the user's Google values.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T17 Storage.**
- **`storage.supabase.ts`:** `createSignedUploadUrl(path)` and `createSignedUrl(path, 3600)` with the service role. `removePrefix` is today's `removeWorkspaceImages`.
- **The upload:**
  1. The `createImageUpload` action checks `image.upload` and the type allow-list (ADR-007), makes the path `<ws>/images/<newId>.<ext>`, and returns the signed URL.
  2. The browser runs `fetch(url, { method: 'PUT', headers: { 'content-type': file.type }, body: file })`.
  3. The note stores `/api/images/<ws>/<file>`.
- **Tricky:** confirm the signed upload URL accepts a plain `PUT` with a raw body, which is what storage-js does under the hood. That is the one live test: [go-ahead], then remove the object.
- **Done in DL-T17 (2027-01-01):** the port, the adapter, `services/images.ts`, the action, the browser upload and the route. Changes from this plan:
  - **The adapter is `src/server/adapters/supabase/storage.supabase.ts`,** where the boundary rule keeps Supabase.
  - **Reads are signed with the service role too,** so the app's check is the only guard. A storage fault on read answers 500, no longer 404.
  - **`removeWorkspaceImages` stays** as a wrapper for the admin action until DL-T22.
  - **The live test is `npm run storage:check`,** under a random folder no workspace has. It passed on 2027-01-01 with the user's go-ahead: a plain `PUT` with a raw body lands.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T18 Realtime.**
- **The route:** `GET /api/realtime/token?notes=a,b` (at most 5 ids):
  - It finds each note's workspace with `locateNote(db, id)`, then `openWorkspace` and a visibility check.
  - `read` lists every visible topic, and `write` those the user can edit.
  - It answers `{ token, expiresAt }` with `no-store`.
- **The transport:** `transport.supabase.ts` calls `await supabase.realtime.setAuth(await tokenSource.get(noteIds))` before each join and on renewal. DL-T1 showed that supabase-js's `accessToken` option sends the first join before the token is set (`decisions/sde/data-layer.md`).
  - The token is cached until 10 minutes before expiry.
  - On `CHANNEL_ERROR` it invalidates the token and rejoins with backoff.
- **Viewers:**
  - `CollabProvider` gets `canSend: false`: it never broadcasts updates, awareness or `sync-step-1`.
  - When `doc.store.pendingStructs` or `pendingDs` is set, a viewer GETs the stored document (`/api/notes/[id]/doc`, which gains a GET) after 3 s. It applies it with the `STORE` origin, and repeats while gaps remain.
  - Test: two editors and one viewer on the in-memory hub; the viewer joins late and converges after the reload.
  - Viewers don't appear in presence.
- **Done in DL-T18 (2027-01-01):** the signer, the service and the token route, the doc route's GET, the browser's token source, the transport, `canSend` and the gap reload. Changes from this plan:
  - **Node's `crypto` signs the token,** not `jose`.
  - **The transport has its own Realtime-only client,** whose `accessToken` callback is the token source, and calls `setAuth()` with no argument before each join. A hand-set `setAuth(token)` on the app's client would be replaced by supabase-js's own callback after the join and on every heartbeat.
  - **One token covers the page's open notes.** A note the user can't see is left out unless none is left.
  - **It retries on `TIMED_OUT` and `CLOSED` too,** with waits of 1, 2, 5, 10 and 30 s.
  - Details are in `decisions/sde/data-layer.md`.

## D. Server entry points
**DL-T19 to T21 Actions.**
- **Each action:**
  - `'use server'` and parse every argument
  - `return toActionResult(() => writeWorkspace(getDb(), await requireUser(), ws, (w) => w.notes.rename(id, title)))`
  - keep `revalidatePath` where it exists today.
- **New actions** replace each browser write. Map them from the 14 `.insert`, `.update` and `.delete` calls in `src/components` before writing them.
- **Tests:**
  - `vi.mock('@/server/auth')` to set the acting user.
  - `setDbForTests(sqliteDb)` comes from the harness.
  - The old supabase-mocking tests are deleted with the code they cover.
- **Done in DL-T19 (2027-01-01):** the note, folder, tag and link actions. Changes from this plan:
  - **Each action is `actionWrite(ws, (w) => notes.rename(w, id, title))`** (`services/writes.ts`): the repositories are functions that take the scope, and actions can't import `getDb`.
  - **`changeNoteTags`** replaces `addTag` and `removeTag`, and **`createLinkedNote`** makes a wikilink's note and link in one transaction.
  - **The title, tags and links don't refresh the page;** the rest keep today's `revalidatePath`.
  - **The tests mock `getDb`;** there is no `setDbForTests`.
  - Details are in `decisions/sde/data-layer.md`.
- **Done in DL-T20 (2027-01-01):** the board, timeline and workspace actions, in `lib/actions/board.ts`, `timeline.ts` and `workspaces.ts`; `kanban.ts` and `kanban.test.ts` are gone. Changes from this plan:
  - **`placeKanbanCards(columnId, ws, noteIds)`** replaces `reorderKanbanNotes`: the board sends ids in order, and the server numbers them.
  - **`renameWorkspace`** needed a service function (`workspace.rename`, owners only), which no task had planned.
  - Details are in `decisions/sde/data-layer.md`.
- **Done in DL-T21 (2027-01-01):** the member, invite and site-admin actions. Changes from this plan:
  - **The admin actions go through `siteAsCurrentUser` and `deleteWorkspaceForCurrentUser`,** in the services, as actions can't import `getDb` or start the store.
  - **Sign-out** was already done in DL-T16.
  - **The store's paging tests** moved from `deleteWorkspace.test.ts` to `storage.supabase.test.ts`.
  - **No leave action:** no screen offers leaving yet.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T22 GET routes.**
- `src/app/api/w/[workspaceId]/<view>/route.ts`. Each one calls `toRouteResponse(async () => { const r = await openWorkspace(getDb(), await requireUser(), id); return r.board.load() })` with `Cache-Control: no-store`.
- `revision` uses `readRevision`, a single query.
- **Done in DL-T22 (2027-01-01):** eleven routes. Changes from this plan:
  - **Each is `toRouteResponse(() => readAsCurrentUser(ws, (r) => board.read(r)))`** (`services/reads.ts`): routes can't import `getDb`.
  - **`notes/by-title`** is new, for wikilinks, and **`board.forNote`** is new, for the note's board panel (its column and whether it is on the timeline).
  - Details are in `decisions/sde/data-layer.md`.

**DL-T23 Pages.**
- **Replace the Supabase server client in every page:**
  - `requireUser`, then `openWorkspace` or `openSite`
  - `NotFound` leads to `notFound()`, and an unapproved user is redirected to `/pending`.
- **The invite page** uses `invites.peek` and the `redeem` action.
- **The doc route** resolves `note.edit` through the scope. Its GET returns the stored document to users with `note.view`.
- **Delete** `currentUser.supabase.ts` and the policy wrappers.
- **Done in DL-T23 (2027-01-01):** every page under `src/app` and the doc route. Changes from this plan:
  - **Pages read through `services/pages.ts`** (`pageAccount`, `pageRead`, `sitePageRead`), as they can't import `getDb`. The account is read fresh (`currentAccount`), not from `requireUser`, and a missing profile goes to `/login`.
  - **The invite page redeems when it renders, as today,** through `redeemInvite`, not an action.
  - **The doc route asks `noteDocStoreFor`** (`services/noteDocs.ts`). `policy/notes.ts` is gone; `currentUser.supabase.ts` had already gone in DL-T16.
  - **The component types moved to the stored values** (`Role`, `restricted`, `shared`), and `NoteView` takes `canEdit` and `canRestrict` from the page.
  - Details are in `decisions/sde/data-layer.md`.

## E. Client
**DL-T24 Client kit.**
- **`src/lib/data/revision.ts`:**
  - A module-level registry per workspace, holding listeners, a timer, the last revision and a `BroadcastChannel`.
  - It polls every 5 s only while `document.visibilityState === 'visible'`. `visibilitychange` and `focus` trigger an immediate poll.
  - It backs off on errors (5, 10, 20, 40, then 60 s) and resets on success.
  - `notifyWorkspaceChanged` posts on the channel and calls the local listeners.
- **Tests** run in jsdom with fake timers.
- **Done in DL-T24 (2027-01-02):** `fetchJson.ts` and `revision.ts`. Changes from this plan:
  - **`notifyWorkspaceChanged` asks for the revision at once** instead of calling the local listeners, so this tab's views refetch once, not twice.
  - **A 401 or 404 from the revision route tells the listeners once,** so a view finds out it lost access at its own next read.
  - **A poller with nobody listening asks nothing and closes after 3 s;** a view that listens again before then is told of what changed meanwhile.
  - **`jsdom` 31.3.0 added** as a dev dependency.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T25 and T26 Views and panels.**
- In each component, replace the Supabase query with `fetchJson` of its route, and the change listener with `useWorkspaceRevision`.
- Writes call the T19–T21 actions, then `notifyWorkspaceChanged`.
- The board keeps queuing refetches during a drag (`decisions/senior-engineer/platform-upgrade.md`).
- **Done in DL-T25 (2027-01-02):** the board, timeline, graph and tree. Changes from this plan:
  - **One hook, `useWorkspaceData`,** reads a view's route on mount and on each revision move. The latest read wins, an answer from before the view's own change is dropped (`edited()`), lost access renders the page again, and failures retry with the poller's backoff. The board passes its drag hold.
  - **Pages don't pass their revision:** the read on mount brings what changed since the page rendered.
  - **All of `boardSync.ts` goes;** the revision covers the in-process board notices too.
  - **Until DL-T26,** the panels' Supabase writes don't move the revision, so other tabs' views show them at the next app write or on reload. Don't merge between the two.
  - Details are in `decisions/sde/data-layer.md`.
- **Done in DL-T26 (2027-01-02):** the note's panels, the wikilinks, the title, the restricted switch and the palette. DL-T25's gap is closed. Changes from this plan:
  - **No wikilink autocomplete list:** the extension never had one, and `[[title]]` resolves on `notes/by-title`.
  - **The note's graph panel reads the workspace's `graph` route,** so it shares its cap of 500 latest edited notes.
  - **The palette reads `tree` only while open,** through `useWorkspaceData`.
  - **The title saves through `titleSaver.ts`:** in order, skipped once stored, with no `router.refresh()`. The restricted switch is `RestrictedControl`.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T27 Viewer interface.**
- `WorkspaceAccessProvider` sits in the workspace layout, with `{ role, canWrite, canSeeRestricted, canInvite, canManageMembers }` computed by `can()` on the server.
- Components read it to hide write controls.
- The TipTap editor sets `editable: !canWrite`.
- The board and timeline turn off drag and drop and the keyboard moves.
- **Done in DL-T27 (2027-01-02):** the viewer's read-only interface, the invite role choice and the members role menu. Changes from this plan:
  - **The context holds the four flags, not the role,** so no screen compares role names. Without a provider, a screen is read-only.
  - **The editor is `editable: Boolean(collab) && canEdit`:** the note page's per-note flag, not `!canWrite`, which was the wrong way round.
  - **Wikilinks in a read-only editor** find their note but save nothing and offer no Make button.
  - **`NoteView` has no tests,** so the read-only editor and the hidden toolbar are checked only by reading the code; the production viewer check covers them.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T28 Leftovers.** Delete the files and the package, and run the boundary check with an empty allowlist. The build must pass with no Supabase environment variables except the two the browser's Realtime client needs.
- **Done in DL-T28 (2027-01-02):** the files, the package and the script removed; the allowlist is empty. Changes from this plan:
  - **Also removed:** the `*.supabase.co` image pattern in `next.config.mjs`, which nothing used, and `cookie`, which only `@supabase/ssr` needed.
  - **`server-only` added** to `values.ts` and the four Yjs helpers, the last files on the list.
  - **`.env.local.example`** gains the missing `SUPABASE_JWT_SECRET`.
  - **A local typecheck can't prove a package is gone:** the worktree resolves the main checkout's `node_modules`. The boundary check catches the import.
  - Details are in `decisions/sde/data-layer.md`.

## F. Scripts and rehearsal
**DL-T29 Drift and export.**
- **`scripts/drift-check.ts`:**
  - On live: one `begin read only` transaction reading `information_schema.columns`, `pg_constraint`, `pg_indexes`, `pg_policies`, `pg_proc` (name and a hash of the body), `pg_trigger` and `information_schema.role_table_grants`.
  - On PGlite: replay `supabase/migrations/000000`–`000014`, with stub `auth`, `storage` and `realtime` schemas, and the roles `anon`, `authenticated` and `service_role`.
  - It prints the differences.
- **`scripts/export-live.ts`:**
  - Read-only.
  - Exports every `public` table, plus `auth.users` (`id`, `email`, `raw_user_meta_data`) and `auth.identities` (`user_id`, `provider`, `provider_id`, `identity_data`).
  - Writes gzip JSON to a path the user picks outside the repository, with file mode 600. Its row counts are checked against the live counts.

- **Built in DL-T29 (2027-01-02):** the drift check and the export, both on `inReadOnlySnapshot` (`readOnly.ts`). Both ran on live: the drift check shows only the publication's 3 tables, accepted without a fix; the export is in the user's `~/Backups/mindmap`, checked by loading it into PGlite. Changes from this plan:
  - **Lists are sorted in code,** not in SQL: live's collation put `PUBLIC` elsewhere, which showed as 11 false differences on the first live run.
  - **Grants from the ACLs** (`aclexplode`) rather than `information_schema.role_table_grants`, which depends on the current user's roles; column grants too.
  - **Functions by attributes, grants and an md5 of `prosrc`** rather than the full definition text, which can change between Postgres versions.
  - **Also compared:** RLS flags, replica identity, whether triggers are enabled, the publication and the buckets. Left out so versions compare equal: NOT NULL rows in `pg_constraint`, MAINTAIN, and extension-owned functions.
  - **The export is loaded into a PGlite replay** after it is written, with triggers off, as well as counted. DL-T31 can use `loadExport` as it is.
  - **The sequences live in the modules** (`runDriftCheck`, `runExport`), so tests run them on replays; the scripts only parse arguments and print.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T30 Import and access check.**
- **`scripts/import-supabase-accounts.ts`:**
  - Reads Google identities read-only.
  - With `--apply`, it inserts `account` rows with `insertIgnore` on `(provider_id, account_id)`, and fills `profiles.image` and `email_verified`, all in one transaction.
- **`scripts/access-check.ts`:**
  - `--before`, on live, read-only: for each approved user, `set local role authenticated` and `set_config('request.jwt.claims', …, true)`, then `select id from notes`. The editable set is `select id from notes where <the update policy's USING expression>`.
  - `--after`: the same lists through `openWorkspace` and `can()`.
  - `--compare a b` compares two runs.
  - The output files hold ids only, written outside the repository.

- **Done in DL-T30 (2027-01-02), on fixtures; nothing run on live yet.** Changes from this plan:
  - **The before list covers every profile,** not only approved ones. An unapproved user must come out empty on both sides.
  - **Editable** takes UPDATE and ALL policies, permissive ones joined by `or` and restrictive ones by `and`, as Postgres combines them. Both claim settings are set, `request.jwt.claim.sub` and `request.jwt.claims`, because Supabase's `auth.uid()` has read each in turn.
  - **The before list refuses** a `notes` without RLS or SELECT policies, so it can't run after the switch by mistake. The after list refuses unless `0003_switch` is recorded.
  - **The after list uses `notes.listVisible`,** new, on the same `visibleNotes` rule as the tree, with no limit.
  - **The import also refuses** an identity whose `identity_data.sub` isn't its `provider_id`. It checks, before it commits, that every importable identity has its row.
  - **The import runs again right after the switch** (spec §10, DL-T35), not only before it. A sign-up in between would otherwise have no account row, and couldn't sign in.
  - **Scripts load app code through `scripts/appModules.ts`** (a `module.registerHooks` resolve hook), because `openWorkspace` and the notes repository use `@/` imports.
  - **The lists are gzip JSON** through `exportTarget` and `writeExportFile`, like the export.
  - Details are in `decisions/sde/data-layer.md`.

**DL-T31 Rehearsal.** `scripts/rehearse-cutover.ts` runs the whole sequence on PGlite from the export, and stops at the first difference. Run it until it passes from start to end, and record the run in `decisions/qa/data-layer.md`.

- **Done in DL-T31 (2027-01-02):** the rehearsal passed all 11 steps on live's export on its first run; nothing needed a fix. Changes from this plan:
  - **The sequence lives in `src/server/db/rehearsal.ts`** (`runRehearsal`), as DL-T29's do, and the script only parses and prints. The after list comes in as a parameter, so the module needs no app code.
  - **The drift step fixes the replay, not live:** DL-T29 planned no fix migration, so the replay's publication is emptied to match live's.
  - **Beyond the access lists,** the switch and the reverse are checked row by row against a snapshot (only named value pairs may change), and the reverse against the expanded catalog and the migration records.
  - **The second import stops nothing:** a row it could add would already stop the switch's check.
  - **It takes a backup from before the expand only** (spec §10's order). Rehearsing a backup taken after DL-T32 needs a mode that expands the replay before the load.
  - Details are in `decisions/sde/data-layer.md`; the run is in `decisions/qa/data-layer.md`.

## G. Prepare, verify, ship
**DL-T32 to T36** follow the EM table. Notes:
- **Expand** runs with `scripts/db-migrate.ts --apply --with-supabase 000015`, one transaction.
- **The cut-over's after list** runs from this branch on the local machine against live, once the switch has run. The new code and the new values then match.
- **Production checks:**
  - sign in with your existing account and see your workspaces
  - an unapproved account sees `/pending`
  - two tabs: typing, and the board within 5 s
  - a viewer: read-only, sees edits live, no presence
  - image upload and view
  - an invite as a viewer
  - the admin pages.

- **Done in DL-T32 (2027-01-02), on live, each step with a go-ahead:** the baseline recorded, the expand applied and the account import applied. Changes from this plan:
  - **The baseline and the expand ran as two commands** (`--to 0001_baseline --mark-applied 0001_baseline`, then `--to 0002_expand --with-supabase`), not DL-T5's one, so the migrator's own tables were checked on live before any DDL.
  - **Read-only checks came before and after:**
    - the drift check;
    - a fresh pre-expand export and the rehearsal on it;
    - before lists before the expand, after it and after the import, all the same.
  - The Google redirect URI and the Vercel variables are still the user's to add.
  - Details are in `decisions/sde/data-layer.md`.
