# Data layer (sub-project 3, `data-layer`)

**Date:** 2026-12-31 · **Status:** approved by the user (2026-12-31: "Spec approved"), after approving each section in brainstorming
**Parent spec:** `.10x/specs/2026-12-30-general-notes-direction.md` (§4 model mapping, §8 order, §10 success criteria, §11 database agnosticism)
**Builds on:** ADR-003 (`yjs-sync`: the `db` factory, `DocStore`, the first policy rule), ADR-005 (the proxy), ADR-007 (private images)

## 1. Decisions made in brainstorming (user, 2026-12-31)
1. **One release.** Everything in this spec ships in one merge into `main`. It is built in order on one branch, with tests at each step.
2. **Sign-in moves to Better Auth now**, on the same Kysely database. Storage and Realtime stay on Supabase behind interfaces. No other non-Supabase adapter is built.
3. **Polling, not pushed events.** Open tabs poll a workspace revision number and refetch when it moves.
4. **Scoped repositories.** Every repository is opened for one acting user and one workspace. Reads filter in SQL, and writes check the policy and match `workspace_id`.
5. **The live schema is adopted in place.** Kysely's history starts with a baseline equal to today's schema, and live data isn't rewritten into other types.
6. **Clients read through GET routes.** Writes go through server actions. Pages still render the first data on the server.
7. **Yjs document saves don't bump the revision.** Typing doesn't make every open tab refetch.
8. **`profiles` becomes Better Auth's user table.** Better Auth's user model is pointed at `profiles`, and `approved` is an extra field that no request can set.
9. **Roles:** only owners change roles and remove members. Invites carry a role: editor by default, or viewer.
10. **The cut-over** happens in one sitting after a full rehearsal on PGlite. The backup is a read-only export, since `pg_dump` isn't installed on this machine.

## 2. Where we start
Data is reached four ways today:
- **The browser, through supabase-js with the anon key and RLS.**
  - 10 client components make about 47 table calls (14 of them writes) on `notes`, `note_links`, `tags` and `kanban_columns`.
  - Image uploads go straight to Storage, and Google sign-in starts in the browser.
- **Server pages, through the Supabase server client as the user.**
  - About 15 pages use it.
  - They call the RPCs `workspace_role`, `get_invite` and `redeem_invite`.
- **Server actions,** in 8 files of about 1,500 lines.
  - Most use the RLS client.
  - The service-role client, which bypasses RLS, is used in `reorderKanbanNotes`, `reorderTimeline`, `deleteNote`, `deleteFolder` and the admin actions.
- **Kysely as the table owner,** which also bypasses RLS.
  - Only `DocStore` (`PUT /api/notes/[id]/doc`) and the image route use it.
  - They are guarded by `src/server/policy`.

Inside the database: 39 RLS policies by the migration files (47 `create policy` statements, some later dropped or replaced), including those on `storage.objects` and `realtime.messages`. Also 13 plpgsql functions and 6 triggers. The drift check (§10) confirms the live count.

Live updates:
- Board, Timeline and Graph listen to `postgres_changes`.
- Each workspace has a refresh broadcast on the public channel `workspace-sync-<id>`.
- Yjs runs on the private channel `collab:<noteId>`.

## 3. Architecture
All of it lives under `src/server/` (server-only, `import 'server-only'`).

| Module | Job |
|---|---|
| `db/` | The Kysely factory for `postgres`, `mysql` (new, `mysql2`) and `sqlite`, chosen by `DATABASE_DIALECT`. One `Database` type for every table. Value helpers (booleans, timestamps, UUIDv7 ids, the upsert helper). `migrations/` and the migrator. |
| `auth/` | The AuthPort: the Better Auth instance on the same Kysely database, plus `getCurrentUser()` and `requireUser()`. |
| `policy/` | `can(actor, action, resource)`. It denies by default, with one file per area (workspaces, notes, folders, board, invites, members, images, site). |
| `repos/` | `openWorkspace(db, user, workspaceId)` loads the user's facts once and returns scoped repositories: `notes`, `folders`, `links`, `tags`, `board`, `timeline`, `members`, `invites`. `openSite(db, user)` serves the site admin pages. |
| `services/` | Multi-step writes, each in one transaction, replacing the triggers and RPCs (§8). |
| `events/revision.ts` | `bumpRevision(trx, workspaceId)` runs inside each write's transaction; `readRevision(workspaceId)`. |
| `adapters/supabase/` | The StoragePort (signed upload and read URLs, removing a workspace's images) and the Realtime token signer. This is the only server code that imports `@supabase/*`. |
| `docs/` | `DocStore`, unchanged. The route's policy check now goes through `openWorkspace`. |

Entry points stay thin. Each one parses its input, opens the repository, calls it and maps errors:
- Pages, for the first render.
- `src/lib/actions/*.ts` (`'use server'`), for writes. They return `{ error?: string }` plus data where needed.
- GET route handlers under `/api/w/[workspaceId]/…`, for client refetches.
- `/api/auth/[...all]`, which is Better Auth's handler.
- `/api/realtime/token`, which serves the Yjs channel token (§6).

Conventions:
- **`@supabase/*` imports** stay in `src/server/adapters/supabase/` and `src/lib/collab/transport.supabase.ts`. The latter is the browser's Realtime client for Yjs, the one browser use left.
- **`getDb()`** is imported only by `repos/`, `services/`, `docs/`, `auth/` and the migrator. Pages, actions and routes never get a raw database handle.
- **Repositories return plain objects:**
  - booleans as `true`/`false`
  - timestamps as ISO strings
  - ids as strings.

## 4. Data flow
- **Reads:**
  - A page or GET route calls `openWorkspace`, then a repository method, and returns props or JSON.
  - Not signed in answers 401, unapproved goes to `/pending`, and anything not visible answers 404.
- **Writes:**
  1. The action checks `can()`.
  2. It runs the repository or service in a transaction.
  3. `bumpRevision` runs in that same transaction.
  4. It returns `{ error? }`.
  5. On success, the client posts on `BroadcastChannel('mindmap:workspace:<id>')`, so the same browser's other tabs refetch at once.
- **Other people's changes:** `useWorkspaceRevision(workspaceId)` polls `GET /api/w/[id]/revision`. That route returns `{ revision }` with `Cache-Control: no-store`.
  - It polls every 5 s while the tab is visible, at once on focus or when the tab becomes visible, and not at all while hidden.
  - On errors it backs off, doubling up to 60 s.
  - When the number moves, each mounted view refetches its own GET route.
  - The board keeps holding refetches during a drag, as it does today.
  - The `postgres_changes` listeners and the public `workspace-sync-<id>` channel are removed.
- **GET routes:** one per view or panel. Expected set: `revision`, `tree`, `board`, `timeline`, `graph`, `tags` (the workspace's tag names, for suggestions), `notes/search?q=` (wikilink autocomplete), `notes/[noteId]/links`, `notes/[noteId]/tags`, `notes/[noteId]/board`. Planning confirms the list against the 10 components.
- **Yjs:** the path is unchanged:
  - `CollabTransport` on Supabase Realtime, now authorized with the server token (§6).
  - Saves go through `PUT /api/notes/[id]/doc` and `DocStore`.
  - Document saves don't bump the revision. Titles, links, tags, folders, the board and the timeline do.
- **Images:**
  - The note's upload calls an action, `createImageUpload(workspaceId, contentType)`. It needs editor or higher, and accepts the same types as ADR-007 (no SVG).
  - The action returns a signed upload URL from the StoragePort. The browser uploads to it and stores `/api/images/<ws>/<file>` as today.
  - The read route checks the Better Auth session and workspace view access, then redirects to a 1-hour signed URL (ADR-007).
- **Site admin:** `openSite` requires `user.id === ADMIN_USER_ID`. It lists users, workspaces and invites, approves and unapproves users, deletes workspaces (and their images) and revokes invites.

## 5. Sign-in on Better Auth
- **Package and scope:**
  - Better Auth 1.7.x, pinned (1.8 is in beta), with its built-in Kysely adapter on the app's Kysely instance. So it runs on all three engines.
  - Google is the only provider: no email and password, and no account linking.
  - The client uses Better Auth's React client: `signIn.social({ provider: 'google' })` and `signOut()`.
- **The user model is `profiles`:**
  - `user.modelName = 'profiles'`.
  - Fields map onto snake_case columns: `name` → `full_name`, `emailVerified` → `email_verified`, `image` → `image`, `createdAt` → `created_at`, `updatedAt` → `updated_at`.
  - `approved` is an extra field: `boolean`, default `false`, `input: false`. No sign-up or update-user request can set it. Only the site admin's `setUserApproved` and the invite redemption service write it.
  - `session`, `account` and `verification` are Better Auth's own tables, with snake_case columns through the same field mapping. Planning takes the exact columns from `npx auth generate` for 1.7.
- **Ids:** new rows get UUIDv7 strings (`advanced.database.generateId`), which fit the existing `uuid` columns on Postgres.
- **Sign-up replaces the `handle_new_user` trigger:**
  - Better Auth's `user.create.after` hook calls `createPersonalWorkspace(userId)`, which creates "My Notes" and the owner membership in one transaction.
  - The home page (`/`, where sign-in lands) also calls it when the user has no personal workspace, so a failed hook heals on the next visit. The call is idempotent.
- **Existing users keep their ids:**
  - Their `profiles` rows already exist. The expand step adds the new columns, setting `email_verified = true` and taking `image` from the Google avatar in `auth.users`' metadata.
  - A one-off import script, `scripts/import-supabase-accounts.ts`, writes one `account` row per Google identity in `auth.identities`: provider `google`, and the Google subject id as the account id. Better Auth 1.7.32 identifies an account by provider and account id; it has no issuer column (found in DL-T2). It can safely run more than once. It reports users without a Google identity (expected: none).
  - Returning users are matched by their Google account id, never by email. Better Auth would otherwise link by a verified email, so its implicit linking is turned off (found in DL-T2).
  - So `ADMIN_USER_ID`, ownership and memberships don't change.
- **Email:** Better Auth needs `profiles.email` to be unique. A read-only duplicate check runs before the expand step adds the unique index, and any duplicates are settled by hand with the user.
- **Sessions:**
  - Cookie sessions, stored in the `session` table, with a 5-minute signed cookie cache. Approval is loaded from `profiles` on every `openWorkspace` call, so the cache never lets an unapproved user in.
  - The proxy (ADR-005) only checks that the session cookie exists (`getSessionCookie`), for the sign-in redirect and the `next` parameter. Pages, actions and routes check the session itself.
  - Everyone is signed out once at the cut-over.
- **Approval gate:** unchanged. Unapproved users see `/pending`, and redeeming an invite approves the user (ADR-002).
- **Google and settings (the user does these, with the values listed in planning):**
  - Add `https://mindmap.irgi.eu/api/auth/callback/google` and `http://localhost:3000/api/auth/callback/google` to the existing OAuth client.
  - Set `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `SUPABASE_JWT_SECRET` on Vercel and in `.env.local`.
- **Supabase Auth** stays switched on, unused, until the clean-up step (§10), so a rollback can still sign people in.

## 6. Realtime tokens for Yjs
- **The token route:**
  - `GET /api/realtime/token?note=<noteId>` checks that the user can view the note (otherwise 404).
  - It signs an HS256 JWT with `SUPABASE_JWT_SECRET`, valid for 10 minutes (1 hour until DL-T34's S-DL-2: nothing can revoke a token, so its life is how long someone who loses access can still use it). The claims are `role: 'authenticated'`, `sub` (the user id), `exp`, and `collab: { read: ['collab:<noteId>'], write: [...] }`. `write` holds the topic only when the user can edit the note.
  - The project's anon key is a legacy JWT, so the project still has a legacy JWT secret.
- **Channel policies:** new `realtime.messages` policies for `authenticated` allow receiving when the channel's topic is in `collab.read`, and sending when it is in `collab.write`. They read no app tables. A viewer receives edits live but can't send any.
- **The browser:**
  - `transport.supabase.ts` calls `supabase.realtime.setAuth(token)` before joining.
  - It renews the token 3 minutes before expiry (10 minutes until DL-T34), and fetches a new one if a join is refused.
- **Spike first (planning's first task):** prove on the live project that Realtime accepts a server-signed token on a private channel, and refuses a token without the topic.
  - If it fails, the build stops and the ADR picks a fallback with the user.
  - The fallbacks: Supabase third-party auth, a Yjs socket host, or keeping Supabase Auth only to mint Realtime tokens.

## 7. Access rules and roles
**Names** (parent spec §4), renamed in the switch migration:
- `workspaces.type`: `campaign` becomes `shared`.
- Role `dm` becomes `admin`, and a workspace can have several; the single-DM trigger goes.
- `player` becomes `editor`.
- `viewer` is new.
- `notes.dm_only` becomes `notes.restricted`.

**Who may do what.** Every rule needs an approved user who is a member of the workspace; the site admin is the exception.

| Action | Owner | Admin | Editor | Viewer |
|---|---|---|---|---|
| See the workspace, members, folders, board columns, unrestricted notes with their tags and links, and images | ✓ | ✓ | ✓ | ✓ |
| See and change restricted notes, and mark a note restricted | ✓ | ✓ | – | – |
| Write notes (create, rename, move, delete), tags, links, folders and board columns; move items on the board and timeline; upload images; send Yjs edits | ✓ | ✓ | ✓ | – |
| Delete images | ✓ | ✓ | – | – |
| Create and revoke invites (8 days at most) | ✓ | ✓ | – | – |
| Change a member's role, or remove a member | ✓ | – | – | – |
| Leave the workspace | – | ✓ | ✓ | ✓ |
| Rename the workspace, or delete a shared one | ✓ | – | – | – |

Restricted notes follow the second row for every action in the third. An editor can neither see nor change them.

Other rules, kept from today unless marked new:
- **New: invites carry a role.** `invites.role` is `editor` (the default) or `viewer`. Admin is given only by a role change.
- **Invite redemption** keeps today's rules:
  - the invite isn't used and hasn't expired
  - the workspace is shared
  - the user is approved if they weren't
  - they join with the invite's role, and the invite is marked used.
- **The owner** can't change their own role or remove themselves. Ownership transfer is out of scope.
- **Personal workspaces** take no invites, can't be deleted, and never change type. No repository method changes a workspace's type.
- **Profiles:** a user sees their own profile and those of co-members (name, email). The site admin sees everyone.
- **New, slightly tighter:** links are returned only when the notes at both ends are visible. Today only the source note is checked.
- **The site admin** isn't a member of other people's workspaces through that role. The site pages list and manage, but don't open notes.
- **Added in phase 1 (PM, 2026-12-31): viewers get a read-only interface.** The editor and title are read-only, and there are no create, rename, move, delete or restricted controls. Tags and links have no add or remove controls, the board and timeline can't be moved, and there's no image upload. Details: `decisions/product-manager/data-layer.md`.

**Enforcement:**
- **Loading the facts:**
  - `openWorkspace` loads `approved` and `role` in one query.
  - A missing or unknown role means not a member. An unapproved user or a non-member gets `NotFound`.
- **Reads** filter in SQL:
  - `workspace_id = ?` and `deleted_at IS NULL`
  - `restricted = false` unless the role is owner or admin
  - tags and links are scoped through visible notes.
- **Writes:**
  1. Check `can()`.
  2. Run `UPDATE … WHERE id = ? AND workspace_id = ?`, adding the restricted condition where it applies. Ids sent from the client that belong to another workspace change nothing (the S-R2-1 class).
  3. Success means exactly the expected number of rows changed; anything else is `NotFound`.

## 8. Triggers and RPCs become services
| Today | Becomes |
|---|---|
| `handle_new_user` (trigger on `auth.users`) | Better Auth's `user.create.after` hook, then `createPersonalWorkspace` (healed on the home page if it failed) |
| `handle_profile_delete` | The `deleteAccount(userId)` service: the personal workspace, its images and the profile. No UI in this release |
| `set_updated_at` | Repositories set `notes.updated_at` on every note write |
| `prevent_workspace_type_change` | No repository method changes the type; a test covers it |
| `enforce_single_dm` | Removed: several admins are allowed |
| `guard_profile_privileged_columns` | `approved` has `input: false`; only two services write it |
| `get_invite`, `redeem_invite` | The invites service: `peek(token)` for the invite page, `redeem(user, token)` in one transaction |
| `create_campaign_workspace` | `createSharedWorkspace(user, name)` |
| `is_approved`, `is_workspace_member`, `workspace_role` | The facts `openWorkspace` loads |
| `can_access_collab_topic` | The token route's check plus the claim-based channel policies (§6) |

Two open findings close with this:
- The owner's workspace delete through the REST API stops working once the browser grants are revoked. The `deleteWorkspace` service removes the images.
- Account deletion becomes a service that also removes the personal workspace's images.

## 9. Schema
**Two histories, each with a clear job:**
- **Kysely** (`src/server/db/migrations/`, `npm run db:migrate`): tables, columns, indexes and constraints. These are portable, and they are the only schema MySQL, SQLite or a fresh Postgres ever get.
- **`supabase/migrations/`:** Supabase-only objects: grants, RLS, `realtime.messages` policies, the bucket, the foreign key to `auth.users`, and dropping the plpgsql functions and triggers.

Migrations never run on deploy. Each one runs by hand with the user's go-ahead at that moment.

**Type mapping in the baseline:**

| Logical | Postgres | MySQL 8.4 | SQLite |
|---|---|---|---|
| id | `uuid` | `char(36)` | `text` |
| timestamp | `timestamptz` | `datetime(3)` (UTC) | `text` (ISO 8601) |
| boolean | `boolean` | `tinyint(1)` | `integer` |
| long text (`body`, `yjs_state`) | `text` | `longtext` | `text` |
| short text | `text` | `varchar(n)` | `text` |

The portable SQL rules from parent spec §11 apply:
- no `RETURNING`
- upserts through the helper
- `WITH RECURSIVE` allowed
- no JSON columns, `ILIKE`, triggers, stored functions or enums. Search uses `lower(title) LIKE lower(?)` with the wildcards escaped
- the type and role `CHECK` constraints exist on Postgres and MySQL. SQLite can't change a constraint in place, so it has none, and the app validates the values on every engine (added in planning, 2026-12-31).

**Steps:**
1. **`0001_baseline`:** today's 9 tables, built with the schema builder using the mapping above.
   - On the live database it isn't run. A read-only comparison of the live catalog with the baseline built on PGlite must match, then a row in `kysely_migration` records it as applied (`npm run db:migrate -- --mark-applied 0001_baseline`, in the expand's transaction; DL-T5).
2. **`0002_expand` (Kysely) and `000015_data_layer_expand` (Supabase).** Additive only: the old code keeps working. They add:
   - `profiles.email_verified` (default `false`), `image` (nullable) and `updated_at` (default now), plus a unique index on `profiles.email`. The defaults keep the old sign-up trigger working until the switch
   - the tables `session`, `account` and `verification`
   - `workspaces.revision integer not null default 0`
   - `invites.role text not null default 'editor'`
   - `notes.restricted boolean not null default false`, copied from `dm_only`. Changed in DL-T5: the copy happens at the switch only. On live the old `notes_set_updated_at` trigger would otherwise stamp every copied note as edited, and nothing reads `restricted` before the switch
   - the claim-based `realtime.messages` policies (permissive, so they add to the old ones)
   - and they drop the foreign key `profiles.id → auth.users`.
   - Added in planning (2026-12-31): in the same transaction, `000015` revokes the browser roles' grants on the new tables, turns RLS on for them, and changes the default privileges. Supabase grants every new `public` table to `anon` and `authenticated` by default, which would expose the `session` table through the REST API.
3. **The switch,** one transaction at the cut-over: `000016_data_layer_switch` and then `0003_switch`.
   - It drops every RLS policy except the claim-based Realtime ones (leaving RLS on with none on the app tables), the 13 functions and the 6 triggers, and revokes every table grant on `public` from `anon` and `authenticated`.
   - It renames the role and type values, copies `restricted` from `dm_only` again, and replaces the `CHECK` constraints with the new values.
   - The claim-based Realtime policies stay. With no other policies, every Storage request from the browser is refused, and only the service role reaches the bucket.
4. **`0004_cleanup`, a few days after the cut-over:** drops `notes.dm_only`. At the same time the user switches off Supabase Auth's Google provider.

## 10. Cut-over and rollback
**Prepared ahead.** Each step needs a go-ahead at the time, and none changes what the live site does:
1. **Drift check, read-only:** the live catalog (tables, columns, policies, functions, triggers, grants) against the Supabase migrations replayed on PGlite. Any drift is fixed in its own migration first.
2. **Backup:** a read-only export (`begin read only`) of every `public` table plus `auth.users` and `auth.identities`. It is written to a file outside the repository and checked by loading it into PGlite. If the user's Supabase plan has its own backups, their time is noted.
3. **Record the baseline.**
4. **Run the expand migrations** and the account import.
5. **The user adds** the Google redirect URIs and the Vercel variables.
6. **Rehearsal** (`scripts/rehearse-cutover.ts`): load the backup into PGlite, with stubs for the `auth` and `realtime` schemas, then run expand, import, switch, the per-user check and the reverse switch. It must pass from start to end.

**The cut-over,** in one sitting at a quiet time, about 10 minutes:
1. Run the per-user "before" listing (§12).
2. Run the switch.
3. Run the account import again (found in DL-T30). It adds a row only for anyone who signed up since the first run. After the switch nobody new gets a profile through Supabase, since the old sign-up trigger is gone.
4. Merge into `main` with `--no-ff` and push at once, with the user's go-ahead. While the deploy runs, about 2 minutes, the old site shows errors. Everyone signs in again with Google.
5. Run the "after" listing and compare.
6. Production checks (§12).

**Rollback:**
- Revert the merge and push, then run the rehearsed `reverse-switch` SQL:
  - the values go back
  - the grants, policies, functions and triggers are recreated from the Supabase migrations
  - `dm_only` is set from `restricted`.

  People sign in once more through Supabase Auth, which is still on.
- Any viewer roles or several admins created after the cut-over are listed by the script before it maps them back, since the old rules have no viewer and allow one DM.
- Last resort: restore the backup. Writes made since the backup are lost.

## 11. Error handling
- **Typed errors from repositories:**
  - `NotFound` covers anything missing or not visible.
  - `Forbidden` covers visible but not allowed. Routes answer it as 404 too, so a note's existence is never revealed.
  - `Conflict` covers version conflicts and duplicate names.
- **Actions** return `{ error }` with a short message the screen shows as a toast. **Routes** answer 401, 404, 400 or 413.
- **Unexpected errors** are logged with a tag (`[data-layer]`, `[auth]`, `[storage]`) and answered with a generic message. Vercel's function logs stay the only server-side signal (SRE index).

## 12. Testing
- **Vitest, on SQLite in-process:**
  - The rule matrix: every action against owner, admin, editor, viewer, a non-member, an unapproved user and the site admin.
  - Repository contract tests: scoping, restricted filtering, both link ends, other workspaces' ids refused, exactly one changed row.
  - Services: sign-up and healing, invite redemption with a role, the deletes, revision bumps.
  - Route and action tests (401, 404, 400, 200), the polling hook, and the token claims.
  - `approved` can't be set through Better Auth's sign-up or update-user endpoints.
  - The import script on fixtures.
- **CI** (`.github/workflows/ci.yml`):
  - Postgres 17 and MySQL 8.4 service containers. The baseline migrates from scratch on each, and the same contract suite runs on each (`TEST_POSTGRES_URL`, `TEST_MYSQL_URL`; the suites skip locally when these are unset).
  - A boundary check script fails the build on:
    - a `@supabase/` import outside the two adapters
    - a `getDb` import outside the allowed modules
    - "campaign", "DM" or "player" in user-facing copy.
- **Per-user access check** (parent spec §10), scripted:
  - **Before:** for every user, the readable notes are listed under today's RLS, in a read-only transaction as `authenticated` with that user's claims. The editable notes come from the update policy's condition, evaluated as a read in the same transaction.
  - **After:** the same lists come from `openWorkspace(…).notes` and `can()`.
  - The two must be equal, because no viewers exist at the switch.
- **Production checks after the cut-over:**
  - sign in with Google, keeping your workspaces
  - `/pending` for an unapproved account
  - two tabs: live typing, and the board and tree following within 5 s
  - a viewer account can read but not write, and can't send Yjs edits
  - an image upload and view
  - invites with both roles
  - the site admin pages.

## 13. Success criteria
- No browser-side database access. `@supabase/*` is imported only in `src/server/adapters/supabase/` and `src/lib/collab/transport.supabase.ts` (CI check).
- The contract tests pass on SQLite, Postgres 17 and MySQL 8.4.
- The per-user before and after lists are equal.
- A viewer can't write any row or send a Yjs edit (rule matrix plus the production check).
- Existing users sign in with Google and keep their ids, workspaces and roles.
- No "campaign", "DM" or "player" in user-facing copy.
- Tests, typecheck and build pass. The production deploy succeeds.

## 14. Out of scope
- The Files page (sub-project 4)
- Pushed events, Server-Sent Events, or a socket host
- An S3, R2 or local-disk storage adapter
- MySQL or SQLite in production: they run only in tests and CI
- Other sign-in methods
- Ownership transfer
- Admins managing members (considered, not chosen)
- Timeline dates, the dark theme, offline

## 15. Risks
1. **Realtime may refuse server-signed tokens,** or Supabase may later retire the legacy JWT secret. The spike comes first, with the fallbacks listed in §6. The ADR records the choice.
2. **One large release** touches most data paths at once. To limit that:
   - the build follows a fixed order on one branch, with tests per task
   - the rehearsal runs on a copy of the live data
   - the per-user check runs before and after
   - the rollback is rehearsed.
3. **Authorization lives only in the app,** and Kysely connects as the table owner. A missed filter leaks data. The mitigations:
   - scoped repositories
   - the rule matrix
   - the boundary check that keeps `getDb` inside the data modules
   - the per-user check.
4. **The cut-over** gives about 2 minutes of errors and signs everyone out once.
5. **The drifted live database** could break the baseline comparison. The drift check runs first, and the fix gets its own migration.
6. **Duplicate emails** would block the unique index. A read-only check runs before the expand step.
7. **Polling cost and leak:**
   - Each visible tab makes 12 small requests a minute. That is small at today's size, and worth watching on Vercel's usage page.
   - The revision shows that something changed, even in a restricted note, but no content. This is accepted.
8. **Better Auth versions:** 1.7's account identity (provider plus account id) shapes the import. Pin 1.7.x, and take the schema from its own generator.

## 16. For the design phase
- ADR-008 records this design: the data layer, scoped repositories, Better Auth on `profiles`, polling, and two migration histories.
- The architect and staff-engineer decision files for `data-layer` follow it.
- Planning settles:
  - the exact GET route list
  - the Better Auth column mapping from `npx auth generate`
  - the claim format for the Realtime policies
  - the order of tasks on the branch, with the spike first.
