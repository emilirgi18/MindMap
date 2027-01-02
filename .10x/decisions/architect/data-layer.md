# Architect: data-layer (2026-12-31)
ADR: `.10x/adrs/008-portable-data-layer-and-better-auth.md` · Spec: `.10x/specs/2026-12-31-data-layer-design.md`

## Components and boundaries
```
browser ──► pages (server components)        ─┐
        ──► server actions  (writes)          ├─► src/server ──► Kysely ──► Postgres | MySQL | SQLite
        ──► GET /api/w/[id]/… (refetch, poll) │     auth/  (Better Auth on the same Kysely)
        ──► PUT /api/notes/[id]/doc (Yjs)     │     policy/ repos/ services/ events/ docs/
        ──► /api/auth/[...all] (Better Auth)  │     adapters/supabase/ ──► Supabase Storage (service role)
        ──► /api/realtime/token               ─┘                       └─► Realtime token signer
browser ◄──► Supabase Realtime (Yjs only, private collab:<noteId>, server-signed token)
browser ──► Supabase Storage (PUT to a signed upload URL only)
```
- **The browser** talks only to:
  - its own server
  - Supabase Realtime, for Yjs
  - signed Storage URLs.
- **Only `src/server/adapters/supabase/` and `src/lib/collab/transport.supabase.ts`** import `@supabase/*`.
- **Only `repos/`, `services/`, `docs/`, `auth/`, `events/` and the migrator** import `getDb`.

## Interfaces (the shape; planning fixes the details)
- **AuthPort** (`src/server/auth/index.ts`):
  - `getCurrentUser(): Promise<CurrentUser | null>`
  - `requireUser(): Promise<CurrentUser>` (throws `Unauthorized`)
  - `CurrentUser` is `{ id, email, name, approved }`, read from the session and the profile.
  - `auth` is the Better Auth instance. Only `/api/auth/[...all]`, the proxy's cookie check and the sign-in and sign-out UI touch Better Auth directly.
- **Policy** (`src/server/policy/`):
  - `can(actor, action, resource?)` is pure.
  - `Actor` is `{ userId, workspaceId, role, workspaceType }`, or `{ userId, site: true }` for the site admin.
  - The actions, all denied unless matched:
    - `workspace.view`, `workspace.rename`, `workspace.delete`
    - `note.view`, `note.create`, `note.edit`, `note.delete`, `note.restrict`
    - `folder.write`, `tag.write`, `link.write`, `board.write`, `timeline.write`
    - `image.upload`, `image.delete`
    - `invite.manage`, `member.manage`, `member.leave`
    - `collab.receive`, `collab.send`
    - `site.admin`
  - `resource` carries facts such as `{ restricted }` or `{ targetRole, targetIsOwner }`.
- **Scopes** (`src/server/repos/scope.ts`):
  - `openWorkspace(db, user, workspaceId): Promise<WorkspaceReader>` throws `NotFound` unless the user is an approved member.
  - `writeWorkspace(db, user, workspaceId, fn: (w: WorkspaceWriter) => Promise<T>): Promise<T>` runs one transaction: it loads the facts inside it, runs `fn` and bumps the revision.
  - `openSite(db, user): Promise<SiteRepos>` throws `NotFound` unless `user.id === ADMIN_USER_ID`.
- **Repositories** (`src/server/repos/*.ts`), one per area: `notes`, `folders`, `links`, `tags`, `board`, `timeline`, `members`, `invites`, `site`.
  - Readers take the scope and return DTOs from `src/lib/data/types.ts`, which is type-only and shared with client components.
  - Writers call `can()`, then update with `id` and `workspace_id` in the WHERE clause.
- **Services** (`src/server/services/*.ts`):
  - `createPersonalWorkspace`, `createSharedWorkspace`
  - `invites.peek` and `invites.redeem`
  - `deleteNote` and `deleteFolder` (soft deletes, as today; the folder delete uses `WITH RECURSIVE`)
  - `deleteWorkspace` (site admin, or the owner of a shared workspace; then `StoragePort.removePrefix`)
  - `deleteAccount` (no UI)
  - `setUserApproved`.
- **StoragePort** (`src/server/storage/index.ts`, adapter `storage.supabase.ts`):
  - `createUploadUrl(path, contentType) → { url, headers }`
  - `createReadUrl(path, seconds) → string`
  - `removePrefix(prefix) → { removed, error? }`, which moves today's `removeWorkspaceImages` here.
- **Realtime tokens** (`src/server/adapters/supabase/realtimeToken.supabase.ts`): `signCollabToken({ userId, read, write }) → { token, expiresAt }`, using `jose` HS256.
- **Revision** (`src/server/events/revision.ts`):
  - `bumpRevision(trx, workspaceId)`, called only by `writeWorkspace`
  - `readRevision(db, user, workspaceId)`, one query that also checks membership.
- **Client side** (`src/lib/data/`):
  - `useWorkspaceRevision(workspaceId, onChange)` handles polling and BroadcastChannel.
  - `notifyWorkspaceChanged(workspaceId)` runs after a successful action.
  - `fetchJson(path)` adds error mapping.
  - It replaces `src/lib/workspaceSync.ts` and the broadcast parts of `src/lib/boardSync.ts`.
- **CollabTransport:** the interface is unchanged (ADR-003). The Supabase adapter gets its token from `/api/realtime/token` and sets it with `realtime.setAuth()` before each join and on renewal. DL-T1 settled this.

## Data flow
- **First render:** the page calls `requireUser`, then `openWorkspace`, then a reader. It returns props. `NotFound` leads to `notFound()`, and an unapproved user is redirected to `/pending`.
- **Refetch:** a GET route calls `requireUser`, then `openWorkspace`, then the same reader, and returns JSON with `no-store`. Statuses are 401, 404 and 200.
- **Write:** a server action parses its input, then calls `writeWorkspace` with a writer, which bumps the revision and commits. It returns `{ error? }`. The client then calls `notifyWorkspaceChanged`.
- **Others' changes:** the poll sees a new revision, and each mounted view refetches its route.
- **Yjs:**
  - CollabTransport carries the sync exchange and updates over Realtime.
  - The save loop calls `PUT /api/notes/[id]/doc`. The route resolves `note.edit` through `openWorkspace`, then calls `DocStore.save` without bumping the revision.
- **Images:**
  - Upload: the `createImageUpload` action checks `image.upload`, gets `StoragePort.createUploadUrl`, and the browser PUTs the file. The note stores `/api/images/<ws>/<file>`.
  - Read: `/api/images/...` checks `workspace.view`, gets `StoragePort.createReadUrl`, and answers 302.
- **Sign-in:**
  1. Google, then Better Auth's callback, which creates or finds the session.
  2. For a new user, `user.create.after` runs `createPersonalWorkspace`.
  3. Then `/`, which heals the personal workspace if missing and redirects to `/pending` or to the workspace.

## Failure modes
| Failure | What users see | Handling |
|---|---|---|
| Database unreachable | Pages show `error.tsx`; actions toast an error; polling backs off to 60 s | Logged as `[data-layer]`; no partial writes, since every write is one transaction |
| Realtime refuses or expires the token, or Realtime is down | No live co-editing or presence; edits still save and merge (ADR-003) | The transport fetches a new token and rejoins with backoff |
| Storage down | Upload toast error; images don't load | Logged as `[storage]`; nothing half-written, since the note stores the link only after the upload |
| Google or Better Auth sign-in fails | Can't sign in; existing sessions keep working | Better Auth's error page; logged as `[auth]` |
| Poll fails | Updates from others pause | Backoff up to 60 s; the next success refetches everything |
| Two writes at once in one workspace | Last write wins for simple fields, as today | The revision row serializes commits per workspace; Yjs merges documents |
| Session cookie cache stale (up to 5 min) | A sign-out elsewhere takes up to 5 min to apply | Approval and role are read from the database on every scope |
| Client sends another workspace's ids | Nothing changes; 404 or `{ error }` | Every write matches `workspace_id` (S-R2-1) |
| A user loses access while viewing | The next refetch answers 404; the view shows "not found" | A deliberate, small leak window of one poll. On the live channel, a token they already hold keeps working until it ends: at most 10 minutes (S-DL-2, DL-T34; it was 1 hour) |

## Trade-offs accepted
- **Polling** brings up to about 5 s of delay, and the revision reveals activity. In return there are no sockets and no Supabase dependency for events.
- **App-only authorization,** with no database wall. In return there's one rule set on three engines.
- **One release.** In return there's a single cut-over, with no weeks of RLS and app rules running side by side.
