# ADR-008: A portable data layer with scoped repositories, Better Auth on `profiles`, and revision polling

**Status:** Accepted (by the user in chat, 2026-12-31: "Accept ADR-008")
**Date:** 2026-12-31
**Feature:** data-layer (sub-project 3 of `general-notes`)
**Author:** 10x-Team (Architect + Staff Engineer)
**Spec:** `.10x/specs/2026-12-31-data-layer-design.md` (approved by the user, 2026-12-31)

## Context
MindMap must run on Postgres, MySQL 8+ or SQLite (parent spec §11). Today every path into the data is tied to Supabase:
- **The browser** makes about 47 supabase-js table calls (14 of them writes) from 10 client components, under RLS. It also uploads straight to Storage and signs in through Supabase Auth.
- **About 15 pages** and **8 action files** use the Supabase server client as the user. Five actions use the service role, which bypasses RLS.
- **Kysely** (ADR-003) serves only `DocStore` and the image route, connected as the table owner.
- **Authorization** is 39 RLS policies, 13 plpgsql functions and 6 triggers. Each serious finding so far came from that spread: self-approval, readable invite tokens, public channels, and S-R2-1.
- **Live updates:** the board, the timeline and the graph listen to `postgres_changes`, which obeys RLS.

Constraints:
- Dev is production, with one live database and nine members.
- Vercel can't hold sockets.
- No Docker, `pg_dump` or `psql` on the development machine.

The user decided on 2026-12-30 and 2026-12-31:
- Kysely is the only query layer.
- Authorization lives only in the app.
- Everything ships in one release.
- Sign-in moves to Better Auth now.
- Polling replaces pushed events.
- Repositories are scoped.
- The schema is adopted in place.
- Clients read through GET routes.

## Decision
1. **One data path.** Every read and write, from pages, server actions, GET route handlers and the document route, goes through `src/server`:
   - `db` (the Kysely factory for `postgres`, `mysql` and `sqlite`)
   - `policy` (`can(actor, action, resource)`, which denies by default)
   - `repos` (scoped repositories)
   - `services` (multi-step writes).

   The browser keeps only the Supabase Realtime client for Yjs.
2. **Scoped repositories.**
   - `openWorkspace(db, user, workspaceId)` loads the user's approval, role and the workspace type in one query. It returns read repositories whose SQL always filters on `workspace_id`, on `deleted_at IS NULL`, and on restricted notes for owners and admins only. Links need both ends visible.
   - `writeWorkspace(db, user, workspaceId, fn)` opens one transaction and loads the same facts inside it. It runs `fn` with write repositories bound to that transaction, and bumps `workspaces.revision` before the commit.
   - Write methods call `can()`, then update by `id` and `workspace_id`. Success means the expected number of matched rows; anything else is `NotFound`.
   - `openSite(db, user)` serves the site admin (`ADMIN_USER_ID`).
   - Pages, actions and routes never import `getDb`. A CI check enforces it.
3. **Triggers and RPCs become services,** each in one transaction (spec §8). The stored `dm`, `player` and `campaign` values, `dm_only` and the single-DM rule give way to `admin`, `editor`, `viewer`, `shared` and `restricted` (spec §7). Invites carry a role.
4. **Better Auth 1.7.x on the same Kysely instance,** through its Kysely adapter, with Google only.
   - Its user model is `profiles`, with fields mapped to snake_case columns. `approved` is an extra field with `input: false`.
   - `session`, `account` and `verification` are Better Auth tables.
   - Ids are UUIDv7.
   - Existing users keep their ids. Their `account` rows are imported from `auth.identities` by Google subject id, never by email.
   - The personal workspace is created in the `user.create.after` hook, and healed on `/` if missing.
   - The proxy checks only that the session cookie exists. Everything else calls `auth.api.getSession`.
5. **Yjs keeps Supabase Realtime, authorized by a token the server signs.**
   - `GET /api/realtime/token?notes=<id>[,<id>]` checks view access for each note.
   - It signs an HS256 JWT with `SUPABASE_JWT_SECRET` using `jose`, valid for 1 hour: `role: 'authenticated'`, `sub`, and `collab.read` and `collab.write` topic lists. Write is listed only where the user can edit.
   - `realtime.messages` policies compare `realtime.topic()` with those claims and read no app tables.
   - The browser's supabase-js client gets the token through its `accessToken` option, falling back to `realtime.setAuth()` if Realtime doesn't re-read it.
   - The first planning task is a spike that proves this on the live project.
6. **Storage stays on Supabase behind a StoragePort,** implemented with the service role:
   - `createUploadUrl` (a signed upload URL the browser PUTs to with plain `fetch`)
   - `createReadUrl` (1 hour, ADR-007)
   - `removePrefix`

   An action checks `image.upload` before issuing an upload URL.
7. **Revision polling replaces `postgres_changes` and `workspace-sync-<id>`.**
   - Every `writeWorkspace` adds 1 to `workspaces.revision`. Yjs document saves don't.
   - `GET /api/w/[id]/revision` answers `{ revision }` with `no-store`, in one query that also checks membership.
   - `useWorkspaceRevision` polls every 5 s while the tab is visible, at once on focus or visibility, and not at all while hidden. It backs off up to 60 s on errors.
   - After its own writes, a tab posts on `BroadcastChannel('mindmap:workspace:<id>')`.
   - Each view refetches its own GET route under `/api/w/[id]/…` when the revision moves.
8. **Two migration histories.**
   - Kysely (`src/server/db/migrations/`, run by hand with `npm run db:migrate`) holds the portable tables, columns, indexes and constraints. `0001_baseline` equals today's schema, with per-dialect types, and is recorded as applied on the live database.
   - `supabase/migrations/` holds grants, RLS, Realtime policies, the bucket, the `auth.users` foreign key, and dropping the functions and triggers.
   - The order: expand ahead → switch in one transaction at the cut-over → merge and push → clean-up days later (spec §9, §10).
9. **Rehearsal and checks.**
   - The drift check, the backup check and a full rehearsal (expand, import, switch, per-user check, reverse switch) run on PGlite with the live data exported read-only.
   - The per-user note lists under RLS before the switch must equal those from the repositories after it.
   - Contract tests run on SQLite in Vitest, and on Postgres 17 and MySQL 8.4 in CI.

## Alternatives considered
| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| Four releases on one spec (Claude's recommendation) | Smaller merges; each step checked on production | Four cut-overs; RLS and app rules coexist for weeks | The user chose one release |
| Keep Supabase Auth behind AuthPort (Claude's recommendation) | No sign-in change; Realtime tokens come for free | `profiles.id` stays tied to `auth.users`; not portable | The user chose to move sign-in now |
| Server broadcast on Supabase Realtime for workspace events (Claude's recommendation) | Updates within about 1 s; no steady requests | Another Supabase dependency; needs the token for every view | The user chose polling |
| Server-Sent Events from a route handler | Portable; immediate | Vercel's function time limit drops streams; one running function per tab | Cost and reliability on Vercel |
| Check-then-act with plain repositories | Simpler SQL | Every list query must remember the restricted filter and the workspace match by hand (the S-R2-1 class) | Too easy to leak |
| Keep RLS as a second wall on Postgres (a non-owner role with per-transaction claims) | Defense in depth on Postgres | Two rule sets to keep in step; nothing on MySQL or SQLite | Parent spec §11 rule 2 accepted app-only rules |
| `profiles` as a separate table next to Better Auth's `user` | App and auth schemas apart | One more table and a 1:1 join; `user` is a reserved word on Postgres | The user chose to merge |
| Rewrite the live types (text ids, integer booleans) | Identical types everywhere | Rewrites primary and foreign keys on the live database | Risk with no benefit to users |
| A fresh database and a data copy | Old database untouched as the rollback | A new host, a copy window, and Realtime policies that can't see the new data | More infrastructure |
| Server functions for client reads | Smallest code change | Next 16 runs them one at a time from the client; the docs advise against it | Panels would queue behind saves |
| `router.refresh()` on a revision change, with no read routes | One read path | Every client view's state is reworked to follow props, drags included | Too much UI change in this release |
| Node `crypto` for the HS256 token instead of `jose` | No new dependency | Hand-built JWT encoding and claim checks | `jose` is small and widely used, and handles encoding and claim checks |

## Consequences

### Positive
- **Authorization is one module, with one test matrix.** No browser path reaches the database, and the S-R2-1 class of bug is closed by construction.
- **The app runs on Postgres, MySQL or SQLite.** Contract tests prove it on each.
- **Sign-in no longer needs Supabase,** and existing users keep their ids.
- **Viewers and several admins** become possible, and invites carry a role.
- **Two open LOW findings close:** owner workspace deletes through the REST API, and orphaned images after account deletion.
- **A move to S3, R2 or a socket host later** is one adapter each.

### Negative
- Other people's changes take up to about 5 s to show, instead of about 1 s. Each visible tab makes 12 small requests a minute.
- Everyone signs in again once. The cut-over gives about 2 minutes of errors.
- There's no database-level second wall. A missed filter in a repository leaks.
- There are two migration histories to keep apart. The `Database` type is kept by hand instead of generated.
- The table owner's connection and the service role key both stay server secrets.
- There's a new secret, `SUPABASE_JWT_SECRET`, plus the Better Auth and Google secrets.

### Risks
- **Realtime refuses server-signed tokens,** or the legacy JWT secret is retired later.
  - Mitigation: the spike comes first.
  - Fallbacks, chosen with the user: Supabase third-party auth, a Yjs socket host, or Supabase Auth kept only to mint Realtime tokens.
- **One large release on a live app.** Mitigations:
  - a fixed build order with tests per task
  - a rehearsal on a copy of the live data
  - the per-user check
  - a rehearsed reverse switch.
- **MySQL's affected-rows count** reports changed rows by default.
  - Mitigation: the `mysql2` pool sets the `FOUND_ROWS` flag.
  - A contract test updates a row to its own values and expects 1 on every engine.
- **Better Auth version churn:** 1.7 changed account identity.
  - Mitigation: pin 1.7.x, generate the schema with its own CLI, and test the import on fixtures.
- **The revision reveals activity,** even in restricted notes, but no content. Accepted.
- **Drift in the live database** could break the baseline comparison. Mitigation: the drift check comes first, and any fix gets its own migration.

## Dependencies
- Depends on ADR-003 (`db` factory, `DocStore`, `CollabTransport`), ADR-005 (the proxy, narrowed to a cookie check), and ADR-007 (the image route and signed URLs, now behind the StoragePort).
- Supersedes the parts of ADR-001 that rely on RLS and plpgsql: the profile column guard, the invite policies and the collab topic function. ADR-001's rules carry over into the policy module.
- Constrains the Files page (sub-project 4), which reads and writes only through `openWorkspace` and `writeWorkspace`.
