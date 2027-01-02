# Handoff

**From:** Security (`data-layer` DL-T34, 2027-01-02) → **To:** DevOps and SDE (DL-T35, the cut-over)

- **Verdict: no blockers for the cut-over** (`reviews/2027-01-02-data-layer-security-review.md`; threat model and findings in `decisions/security/data-layer.md`).
- **Fixed here, S-DL-1 (MEDIUM):** `export:live` left nothing out, so an export after the cut-over would have held live session tokens, sign-in state and Google tokens. It now leaves out `session`, `verification`, and `account`'s token and password columns (`src/server/db/liveExport.ts`). The new test, on a replay after the real expand, fails on the old code.
- **Fixed on the user's go-ahead ("Fix them here"):**
  - **S-DL-2 (MEDIUM):** a collab token can't be revoked. It lasted an hour, so an editor who was removed or made a viewer could keep sending edits until it ended, and the others' clients saved them. It now lasts 10 minutes and is renewed 3 minutes before the end. The spec and the architect's failure table say so; ADR-008 still says an hour.
  - **S-DL-3 (LOW):** Better Auth's `/api/auth/update-user` took a name of any length, and any value as a picture. Its update hook now allows names of 1 to 80 characters, stored trimmed, and pictures only as https addresses.
- **For DL-T35:** `BETTER_AUTH_URL` must be the https production origin (secure cookies, the trusted origin).
- **For DL-T36:**
  - S-DL-5: revoke Supabase's default function grants for `anon` and `authenticated` (`000017`).
  - S-DL-6: turn off Realtime's "Allow public access" [settings go-ahead].
- **Follow-ups outside data-layer (LOW):**
  - O-1: a wikilink's stored address isn't checked;
  - O-2: images from any site, and no CSP;
  - O-3: no size limit on the bucket.
- **Gates:** types clean; boundaries pass; Vitest 1576 passed (8 new); `npm audit --omit=dev` 0.
- **Still waiting on the user** (from DL-T32):
  - the production Google redirect URI and the five Vercel variables;
  - DL-T16's local Google values;
  - whether the Supabase plan keeps backups.
- **Still open:** whether deleting a folder trashes what's in it (DL-T10); workspace names over 80 characters (DL-T14) [go-ahead for a count].
- **On GitHub:** everything up to `4888a92`. The board warning fix (`a5e9732`), the upload record (`df148ce`) and DL-T34 are local; the next push runs them in CI.
- **Not run:** nothing on live.

## Earlier: DL-T33 (2027-01-02)

**From:** SDE and QA (`data-layer` DL-T33, passed) → **To:** Security (DL-T34)

- **DL-T33's findings are fixed and rechecked** (`decisions/sde/data-layer.md`, `decisions/qa/data-layer.md`, the report's "After the fixes"):
  - **QA-1:** doc saves and seeds set `updated_at` (`src/server/docs/docStore.ts`), with a contract test on every engine.
  - **QA-2:** a viewer opening a note with no stored document reads its own conversion, never saved and kept apart from the live channel, and reopens from the stored document a gap's wait after the first edit arrives (`src/lib/collab/viewerStart.ts`, used by `NoteView`). No conversion is needed at the cut-over.
  - **QA-3:** withdrawn. In the hidden browser pane React never reveals a streamed page, because the pane draws no frames. With the pane shown, every load opened. Future QA judges full loads with the pane shown.
  - **QA-4:** a viewer's board has no column menus and no drag handles (`src/components/board/Board.tsx`, `Board.test.ts`).
  - **QA-5:** no "Saved" for a viewer.
- **Gates:**
  - types clean;
  - boundaries pass;
  - Vitest 1568 passed (11 new);
  - `next build` passes;
  - 13 of 13 deliberate breaks caught.
- **CI green on `4888a92`** (run 53279224409, pushed with the user's go-ahead): 1988 passed on SQLite, PGlite, Postgres 17 and MySQL 8.4, with boundaries, types and build.
- **After CI:** its log showed React Aria's drag-handle warning for each card on a viewer's board, in production builds too. It's fixed in `Board.tsx` (no drag hooks when cards can't move), with a test that nothing is logged. That commit is local, and the next push runs it in CI.
- **The upload passed** (the user's go-ahead, "Run the upload test"): a PNG uploaded through the toolbar into a local note went to live Storage (200, one object), showed for the owner and for a viewer, and the route refused a signed-out request (401). The image was then deleted from the note and the object removed by name. The live folder is back to empty, and the route answers 404. The viewer's board logged no drag warnings in the browser.
- **DL-T33 passed.** Google sign-in waits for DL-T16's values.

## Earlier: DL-T33's QA run (2027-01-02)

- **DL-T33's QA run: not passed yet** (`reviews/2027-01-02-data-layer-qa-report.md`, `decisions/qa/data-layer.md`). It ran locally on SQLite with live Realtime and the seeded accounts, one host per role.
- **To fix before the cut-over:**
  - **QA-1:** `src/server/docs/docStore.ts` `save` and `seed` don't set `updated_at`. Release 2's trigger did, and `000016` drops it, so editing text doesn't move a note up the tree, search or "Recent notes". Fix it, with a contract test on every engine.
  - **QA-2:** a viewer opening a note with no stored document gets "Note not found": the first conversion (`PUT …/doc` with `seed`) needs `note.edit`. The options are in the report. A read-only count on live of such notes would size it [go-ahead].
  - **QA-3:** a viewer's full page load sometimes stays on "Opening note": 4 of about 15, none for the other roles. The note view never hydrates and logs nothing. Next: a run with the pane shown and React's recoverable errors logged, then the fix.
- **Small:**
  - **QA-4:** the viewer's board column menu opens empty (`Board.tsx`: gate Move left and right on `reorderColumns`).
  - **QA-5:** hide "Saved" for a viewer.
- **Passed:**
  - live typing both ways, in about 100 ms, with presence;
  - the tree in 1.7 s and the board in 4.7 s;
  - the viewer's read-only view and live updates, with no presence;
  - live Realtime refusing a viewer's send;
  - the server refusing a viewer's save;
  - restricted notes;
  - invites with both roles;
  - the site admin pages, with revoke and approve;
  - every screen at 1440 and 390, with contact sheets in the session scratchpad (`shots-dl33/`), out of the repo.

## Earlier: DL-T32 (2027-01-02)

- **DL-T32's live steps done** (`decisions/sde/data-layer.md`), each with the user's go-ahead:
  - **The baseline is recorded,** in `app_migrations`, which is closed to the browser roles.
  - **The expand is applied:** `0002_expand` with `000015`, in one transaction. The new tables are closed to the browser, the claim policies are on Realtime, and all 9 profiles are verified and have an image.
  - **The account import is applied:** 9 rows, each matching its Google identity, with no tokens.
  - **The old site is unchanged:** before lists taken before the expand, after it and after the import give the same 579 notes for all 9 users.
- **Live now:** `0001_baseline` and `0002_expand` are applied. `0003_switch` (DL-T35) and `0004_cleanup` (DL-T36) are pending.
- **Files in `~/Backups/mindmap`** (mode 600):
  - the pre-expand backup `mindmap-live-2027-01-02-pre-expand.json.gz`, the last one the rehearsal can load;
  - the before lists `access-before-2027-01-02-pre-expand`, `-post-expand` and `-post-import` (`.json.gz`).
- **Waiting on the user:**
  - **DL-T32's own part:**
    - in Google Cloud Console, add `<production origin>/api/auth/callback/google` as a redirect URI on the OAuth client;
    - on Vercel, for Production, set `BETTER_AUTH_SECRET` (new and random, for example from `openssl rand -base64 32`), `BETTER_AUTH_URL` (the production origin, with no trailing slash), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `SUPABASE_JWT_SECRET`. The running site reads none of them.
  - **DL-T16's Google round trip** (local): the client id and secret in the worktree's `.env.local`, and `http://localhost:3000/api/auth/callback/google` on the same client.
  - **Optional:** whether the Supabase plan keeps backups of its own, and when (spec §10 notes their time).
- **Now possible:** DL-T18's Realtime tokens can be tried against live, since `000015`'s claim policies exist. DL-T33's QA runs locally with live Realtime.

## Earlier: DL-T31 (2027-01-02)

- **DL-T31 done** (`decisions/sde/data-layer.md`; the run is in `decisions/qa/data-layer.md`):
  - **`npm run rehearse:cutover -- --export <file>`** (`scripts/rehearse-cutover.ts`, `src/server/db/rehearsal.ts`) loads a backup export into a replay in memory and runs live's sequence. The steps are load, drift, baseline, expand, import, before list, switch, import again, after list, reverse switch and before list again, and it stops at the first check that fails.
  - **On live's export of 2027-01-02 it passed all 11 steps:**
    - the access lists were the same through the switch and after the reverse;
    - the switch changed only the role and type names and 2 `restricted` flags;
    - the reverse brought back the expanded catalog.
  - Nothing in the sequence needed a fix.
- **To run it again** (it needs no database setting and writes nothing):

  ```
  node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/rehearse-cutover.ts --export <the user's folder>/mindmap-live-2027-01-02.json.gz
  ```

- **Found, for later tasks:**
  - **It rehearses only a backup from before the expand** (spec §10's order): `loadExport` refuses the new tables on the old-migration replay. To rehearse a fresher backup after DL-T32, so a restore would lose fewer writes, it needs a mode that expands the replay before the load.
  - **`export:live` after the cut-over would copy Better Auth's secrets:** `session.token`, `account`'s `access_token`, `refresh_token`, `id_token` and `password`, and `verification.value`. Before the cut-over those tables are empty or hold no tokens. For DL-T34: leave them out before any export after the cut-over.
- **Waiting on the user:**
  - **Optional:** whether the Supabase plan keeps backups of its own, and when (spec §10 notes their time).
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T30 (2027-01-02)

- **DL-T30 done, on fixtures** (`decisions/sde/data-layer.md`):
  - **`npm run accounts:import [-- --apply]`** (`scripts/import-supabase-accounts.ts`, `src/server/db/accountImport.ts`) writes one `account` row per Google identity (`google`, the Google `sub`). It also fills `email_verified` and `image` by the expand step's rule. A dry run unless `--apply`; a second run adds only what is new. It refuses before the expand step, and when a Google id is on another profile's row or an identity's `sub` disagrees. Better Auth's `findAccountOwnerByKey` finds each profile from its row (tested).
  - **`npm run access:check`** (`scripts/access-check.ts`): `--before --out <file>` under the old RLS as `authenticated` (`src/server/db/accessCheck.ts`), `--after --out <file>` through `openWorkspace`, `notes.listVisible` and `can()` (`src/server/services/accessAfter.ts`), and `--compare <first> <second>`. Lists hold ids only, as `*.json.gz` outside any repository, mode 600. It prints counts only.
  - **`scripts/appModules.ts`** lets a script `import()` app code under plain Node (`@/` and extensionless imports, and Next's server build of `next/navigation`).
  - **The SDE record is whole again** (`aa42cc7`). DL-T29's record write had emptied it before reading it.
- **Found:** a sign-up between the import and the switch would have no account row, and couldn't sign in. The import now also runs right after the switch, before the merge. Spec §10's cut-over, DL-T35 and DL-T31's sequence are changed.
- **For DL-T31:** the rehearsal can call the modules directly, on one replay loaded with `loadExport`: `applyAccountImport`, `readAccessBefore`, the switch through `createMigrator(... withSupabaseSteps(withBaselineMarked(...)))`, `applyAccountImport` again, `readAccessAfter` and `compareAccess`. `accessCheck.test.ts` runs the same order on fixtures. A script that imports `accessAfter.ts` must `registerAppModules()` first.
- **For the live runs,** use the main checkout's `.env.local`:

  ```
  node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --env-file=<the main checkout>/.env.local scripts/import-supabase-accounts.ts
  node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --env-file=<the main checkout>/.env.local scripts/access-check.ts --before --out <the user's folder>/access-before-YYYY-MM-DD.json.gz
  ```

- **On live (2027-01-02, read-only, with the user's go-ahead):**
  - **The import's dry run:** 9 Google identities, 9 account rows to add, no problems.
  - **A trial before list** worked: live lets `postgres` act as `authenticated`. It found 9 users, with 579 readable and 579 editable user-note pairs, in `~/Backups/mindmap/access-before-trial-2027-01-02.json.gz` (mode 600). The old rules applied by hand to the export give the same notes for all 9 users.
- **Waiting on the user:**
  - **Optional:** whether the Supabase plan keeps backups of its own, and when (spec §10 notes their time).
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T29 (2027-01-02)

- **DL-T29 done** (`decisions/sde/data-layer.md`), both run on live:
  - **`npm run drift:check`** (`scripts/drift-check.ts`, `src/server/db/drift.ts`) compares live's catalog with the old Supabase migrations replayed on PGlite: tables, columns, constraints, indexes, policies, functions, triggers, grants, the publication and the buckets. It reads definitions only, in one read-only snapshot.
  - **`npm run export:live -- --out <file>`** (`scripts/export-live.ts`, `src/server/db/liveExport.ts`) writes every public table plus the named `auth.users` and `auth.identities` columns, from one read-only snapshot, to a new `*.json.gz` outside any git repository with mode 600. It then reads the file back and loads it into a replay, and compares the counts.
  - **`inReadOnlySnapshot`** (`readOnly.ts`) is the read-only transaction for every script that reads live, DL-T30's access check included. **`loadExport`** is ready for DL-T31's rehearsal.
- **For the live runs,** use the main checkout's `.env.local` (its `DATABASE_URL` is the pooler):

  ```
  node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --env-file=<the main checkout>/.env.local scripts/drift-check.ts
  node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --env-file=<the main checkout>/.env.local scripts/export-live.ts --out <the user's folder>/mindmap-live-2027-01-02.json.gz
  ```

- **The drift check on live** (2027-01-02, read-only): only the `supabase_realtime` publication's 3 tables differ (`notes`, `tags`, `note_links`, as DL-T5 found), accepted without a fix migration. Everything else matches the migrations. The first run also showed 11 false differences in function grant order, from live's collation; lists are now sorted in code.
- **The export on live** (2027-01-02, read-only): `~/Backups/mindmap/mindmap-live-2027-01-02.json.gz`, 316.8 KiB, mode 600, in the folder the user chose. It holds 125 notes, 9 profiles, 9 users and 9 Google identities. The file read back and loaded into PGlite gave the same counts. DL-T30 and DL-T31 can read it with `readExportFile` and load it with `loadExport`.
- **Waiting on the user:**
  - **Optional:** whether the Supabase plan keeps backups of its own, and when (spec §10 notes their time).
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T28 (2027-01-02)

- **DL-T28 done** (`decisions/sde/data-layer.md`):
  - **Deleted:** `src/lib/supabase/*` and `src/lib/database.types.ts`. `@supabase/ssr` is uninstalled and `npm run types` is gone. So is the unused `*.supabase.co` image pattern in `next.config.mjs`.
  - **`@supabase/supabase-js` stays** for image storage on the server and Realtime in the browser, in the two adapter files only.
  - **`server-only`** is in `db/values.ts` and the four Yjs helpers in `server/docs/`.
  - **The boundary allowlist is empty.** 308 files pass 7 rules.
  - **The build** passes with no Supabase variables, and with only the browser's two.
  - **`.env.local.example`** has `SUPABASE_JWT_SECRET` now, and says what Supabase is still for.
- **Found:** this worktree resolves packages up into the main checkout's `node_modules`, which still has `@supabase/ssr`, so a local typecheck passes an import of it. The boundary check catches it, and CI's clean install would.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T27 (2027-01-02)

- **DL-T27 done** (`decisions/sde/data-layer.md`):
  - **`WorkspaceAccessProvider`** (`components/shell/workspaceAccess.tsx`) sits in the workspace layout, with the flags `workspaceAccessOf(r)` works out with `can()`: `canWrite`, `canSeeRestricted`, `canInvite` and `canManageMembers` (`lib/data/access.ts`). `useWorkspaceAccess()` reads them; without a provider a screen is read-only.
  - **For a viewer:** no New, move, rename or delete controls in the tree; no New note in the palette or on the home page; a board and timeline that don't move and have no column controls; a read-only editor with no toolbar; the board panel as text; wikilinks that save nothing.
  - **Invites** carry the role picked (Editor or Viewer), and each open link shows it. **The members menu** offers Admin, Editor and Viewer.
  - **The copy allowlist is empty.** The supabase list still has `lib/supabase/admin.ts`, `client.ts` and `server.ts`, which nothing imports now.
- **Not covered by tests:** `NoteView`'s read-only editor and hidden toolbar (there are no `NoteView` tests); the production viewer check covers them.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T26 (2027-01-02)

- **DL-T26 done** (`decisions/sde/data-layer.md`):
  - **The note's panels on their routes:** `BoardPanel` reads `notes/[noteId]/board`, `TagsPanel` reads `notes/[noteId]/tags` (and `tags` for suggestions), `NoteLinksPanel` reads `notes/[noteId]/links` and searches `notes/search`, and `NoteGraphPanel` reads `graph`, all through `useWorkspaceData`.
  - **Their writes on the actions:** `setNoteColumn`, `addNoteToTimeline`/`removeNoteFromTimeline`, `changeNoteTags`, `addLink`/`removeLink`. Each change shows at once, goes back with a toast when refused, and calls `notifyWorkspaceChanged` once it has landed.
  - **The wikilinks** look up `notes/by-title`, link through `addLink`, and make a missing note with `createLinkedNote`. A failed lookup shows plain text.
  - **The title** (`useNoteTitle.ts` on `titleSaver.ts`) saves through `renameNote`, in order, and skips a title already stored. **The restricted switch** is `RestrictedControl`, on `setNoteRestricted`.
  - **The palette** reads `tree` only while it is open.
  - **The supabase allowlist** is down to `lib/supabase/admin.ts`, `client.ts` and `server.ts`, for DL-T28.
- **DL-T25's gap is closed:** every write from the note's screen moves the revision, so the branch can merge again once CI has run.
- **Not built:** a wikilink suggestion list. The extension never had one; `[[title]]` resolves as before.
- **Known:** the note's graph panel shares the workspace graph's cap of 500 latest edited notes, so a note outside them shows alone.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.

## Earlier: DL-T25 (2027-01-02)

- **DL-T25 done** (`decisions/sde/data-layer.md`):
  - **`src/lib/data/useWorkspaceData.ts`:** `useWorkspaceData(ws, route, apply, { hold })` → `{ refetch, edited }`. It reads the route on mount and on each revision move; the latest read wins; `edited()` drops an answer from before the view's own change; 401, 403 or 404 renders the page again; failures retry at 5, 10, 20, 40, then 60 s.
  - **The board, timeline, graph and tree** read `board`, `timeline`, `graph` and `tree` through it, and call `notifyWorkspaceChanged` after an action lands. The board holds answers during a drag. `graphData.ts` (`toGraphData`) and `treeItems` are shared with their pages.
  - **Gone:** `postgres_changes`, `workspaceSync.ts` and its test, and all of `boardSync.ts`. The DL-T26 components call `notifyWorkspaceChanged` in place of `broadcastRefresh`; `NoteGraphPanel` listens with `useWorkspaceRevision`.
  - **View tests** use `src/lib/data/testing/views.ts`.
- **Until DL-T26, don't merge:** the note's panels, the title and the wikilinks still write through Supabase, which doesn't move the revision. So an open board, timeline, graph or tree in another tab shows those changes only at the next app write or on reload.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the note's panels (board, tags, links, graph), `NoteView`'s title, the wikilink extension and the palette, until DL-T26.

## Earlier: DL-T24 (2027-01-02)

- **DL-T24 done** (`decisions/sde/data-layer.md`):
  - **`src/lib/data/fetchJson.ts`:** `fetchJson<T>(path, { signal })` for the app's own GET routes; anything but a 2xx with JSON throws `FetchJsonError` (`signed-out`, `not-found`, `bad-request`, `conflict`, `server`, `offline`) in the route's words.
  - **`src/lib/data/revision.ts`:** `useWorkspaceRevision(ws, onChange)` (and `subscribeWorkspaceRevision`) on one poller per workspace per tab; `notifyWorkspaceChanged(ws)` after a write that landed. Every 5 s while visible, at once on show and focus, backoff to 60 s, other tabs through `BroadcastChannel`, listeners told once on a 401 or 404.
  - **`jsdom` 31.3.0** is a new dev dependency, for these tests.
  - **Nothing uses the kit yet.**
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the note's panels, the wikilink extension, the views' own reads and `workspaceSync.ts`, until DL-T25 and DL-T26.

## Earlier: DL-T23 (2027-01-01)

- **DL-T23 done** (`decisions/sde/data-layer.md`):
  - **Every page under `src/app` reads through `services/pages.ts`:** `pageAccount` (the account read fresh: `/login`, `/pending`), `pageRead` and `sitePageRead` (`NotFound` and `Forbidden` to `notFound()`).
  - **The workspace layout** on `memberWorkspacesOf` and `readTree`; **the pages** on the repositories; **the note page** on `notes.get` (new) and `board.forNote`, passing `canEdit` and `canRestrict` to `NoteView`.
  - **The invite page** on `peekInvite` and `redeemInvite`, still redeeming when it renders; **the admin layout and pages** on `sitePageRead` and the site repository.
  - **The doc route** on `noteDocStoreFor` (`services/noteDocs.ts`). `policy/notes.ts` is gone and the db allowlist is empty.
  - **Component types on the stored values:** `Role`, `restricted`, `shared`. The board and timeline views have their own item types and still read through Supabase, mapping `dm_only`, until DL-T25.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the note's panels, the wikilink extension, the views' own reads and `workspaceSync.ts`, until DL-T25 and DL-T26. `lib/supabase/server.ts` and `admin.ts` have no importers; they go in DL-T28.

## Earlier: DL-T22 (2027-01-01)

- **DL-T22 done** (`decisions/sde/data-layer.md`):
  - **Eleven GET routes under `src/app/api/w/[workspaceId]/`:** `revision`, `tree`, `board`, `timeline`, `graph`, `tags`, `notes/search`, `notes/by-title`, and the note's `links`, `tags` and `board`.
  - **`services/reads.ts`:** `readAsCurrentUser` and `revisionForCurrentUser`.
  - **`repos/board.ts`:** `forNote`, the note's board panel (`NotePlacement` in `lib/data/types.ts`).
  - **Nothing reads the routes yet:** the views and panels move onto them in DL-T25 and DL-T26.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** every page under `src/app` (the invite and admin pages among them), the doc route's access check, the note panels and the views, until DL-T23 to DL-T26.

## Earlier: DL-T21 (2027-01-01)

- **DL-T21 done** (`decisions/sde/data-layer.md`):
  - **`lib/actions/members.ts`:** `changeMember`, the members list's form, on `members.changeRole` and `members.remove`.
  - **`lib/actions/invites.ts`:** `createInvite(ws, role?)` and `revokeInvite(inviteId, ws)`.
  - **`lib/actions/admin.ts`:** `setUserApproved`, `deleteWorkspace` and `adminRevokeInvite`, through `siteAsCurrentUser` (`services/writes.ts`) and `deleteWorkspaceForCurrentUser` (`services/workspaces.ts`).
  - **Removed:** `server/storage/workspaceImages.ts` and the Supabase-mocking `members.test.ts`, `admin.test.ts` and `deleteWorkspace.test.ts`. The store's paging cases are in `storage.supabase.test.ts`.
  - **Callers:** the invite panel (argument order) and the members view (the role menu sends `admin` and `editor`). The invite page redeems through Supabase until DL-T23; the Viewer option and the members page's copy wait for DL-T27.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the pages (the invite and admin pages among them), the note panels and the workspace reads, until DL-T22 to DL-T26.

## Earlier: DL-T20 (2027-01-01)

- **DL-T20 done** (`decisions/sde/data-layer.md`):
  - **`lib/actions/board.ts`:** `createKanbanColumn`, `renameKanbanColumn`, `deleteKanbanColumn`, `reorderKanbanColumns`, `placeKanbanCards` and `setNoteColumn`.
  - **`lib/actions/timeline.ts`:** `addNoteToTimeline`, `removeNoteFromTimeline` and `reorderTimeline`.
  - **`lib/actions/workspaces.ts`:** `createSharedWorkspace` and `renameWorkspace`, on `services/workspaces.ts` (`createSharedWorkspaceForCurrentUser`, `renameWorkspace`).
  - **Removed:** `lib/actions/kanban.ts` and `kanban.test.ts`.
  - **Callers:** the board and timeline views and the new-workspace dialog. The note's board panel still writes through Supabase until DL-T26.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the workspace pages, admin, invites, members and the note panels, until DL-T21 to DL-T26.

## Earlier: DL-T19 (2027-01-01)

- **DL-T19 done** (`decisions/sde/data-layer.md`):
  - **`services/writes.ts`:** `actionWrite` (one `writeWorkspace` as the signed-in user, `{ data }` or `{ error }`, a refresh after a write that landed) and the argument checks `flagArg`, `optionalIdArg` and `tagChangesArg`.
  - **`lib/actions/notes.ts`:** `createNote`, `createLinkedNote`, `renameNote`, `setNoteFolder`, `setNoteRestricted` and `deleteNote`.
  - **`lib/actions/folders.ts`:** `createFolder`, `createSubfolder`, `renameFolder`, `setFolderParent` and `deleteFolder`.
  - **`lib/actions/tags.ts`** (`changeNoteTags`) and **`lib/actions/links.ts`** (`addLink`, `removeLink`).
  - **Callers:** the restricted switch, the new-note button, the tree and the palette. The panels, title and wikilinks still write through Supabase until DL-T26.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the workspace pages, admin, invites, members, the board's writes and the other actions, until DL-T20 to DL-T23.

## Earlier: DL-T18 (2027-01-01)

- **DL-T18 done** (`decisions/sde/data-layer.md`):
  - **`adapters/supabase/realtimeToken.supabase.ts`:** `signCollabToken` (HS256 with Node's `crypto`) and `readRealtimeConfig`.
  - **`services/realtime.ts`:** `parseNoteIds`, `collabTopics` and `realtimeTokenForCurrentUser`; `locateNote` in `repos/notes.ts`.
  - **`GET /api/realtime/token?notes=…`:** at most 5 notes, `read` and `write` topics by scope, `no-store`.
  - **The doc route's GET** for anyone who can see the note (`canViewNote`), and `getDoc` in `docApi.ts`.
  - **`lib/collab/realtimeToken.ts`:** the page's one token source.
  - **`transport.supabase.ts`:** its own Realtime-only client whose `accessToken` callback is the token source, `setAuth()` before each join, retries after 1, 2, 5, 10 and 30 s.
  - **`CollabProvider`'s `canSend`** and **`lib/collab/gaps.ts`** (`reloadOnGaps`), wired in `NoteView` for anyone who can't edit.
- **Not tried live:** the `collab:` claim policies come with `000015` at the cutover. Without Supabase settings, a local run stays disconnected and edits alone.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the workspace pages, admin, invites, members and the other actions, until DL-T19 to DL-T23. `NoteView` still uses the Supabase client for titles.

## Earlier: DL-T17 (2027-01-01)

- **DL-T17 done** (`decisions/sde/data-layer.md`):
  - **`storage/index.ts`:** the whole StoragePort and `getStorage()`.
  - **`adapters/supabase/storage.supabase.ts`:** the adapter, with the service role.
  - **`services/images.ts`:** `prepareImageUpload`, `signImageRead` and their wrappers for the signed-in user.
  - **`lib/actions/images.ts`:** `createImageUpload`.
  - **`lib/imageUpload.ts`:** the browser's PUT, used by `NoteView`.
  - **The image route** is on the AuthPort and the service.
  - **The live storage check passed** (2027-01-01, with the user's go-ahead): a plain PUT lands, a second one is refused, the bucket refuses HTML, the PNG reads back, and the test folder is removed.
  - **Removed:** `policy/workspaces.ts`.
- **Waiting on the user:**
  - **DL-T16's Google round trip:** the Google client id and secret in the worktree's `.env.local`, and the localhost redirect URI on the OAuth client.
- **Still on Supabase on this branch:** the workspace pages, admin, invites, members and the other actions, until DL-T19 to DL-T23. The site admin's delete still calls `removeWorkspaceImages` until DL-T22.

## Earlier: DL-T16 (2027-01-01)

- **DL-T16 done** (`decisions/sde/data-layer.md`):
  - **The AuthPort answers with Better Auth** (`auth/index.ts` → `currentUser.betterAuth.ts`). `currentUser.supabase.ts` and `app/auth/callback/route.ts` are gone.
  - **Sign-in:** `lib/auth-client.ts`, `GoogleSignIn` on `authClient.signIn.social`, and `lib/safeNext.ts` for every return address.
  - **Sign-out:** `lib/actions/auth.ts` calls `api.signOut`.
  - **The proxy** only looks for the session cookie; `/login`, `/pending` and `/api/*` pass.
  - **`auth/account.ts`:** `accountOf`, `currentAccount` and `homeWorkspaceOf`, for `/`, `/pending` and `/login`.
  - **Dev sessions:** `npm run seed:local -- --sessions` (`db/seedSessions.ts`) prints a cookie line per seeded user, for the browser pane.
- **Checked in the browser pane** on `.local/dev.db`: the proxy redirect, `/pending` for the unapproved user, `/login` refusing `//`, sign-out deleting the session, and the owner sent to their workspace.
- **The workspace page then answers 500:** it is still on Supabase. So are admin, invites, members and the actions, until DL-T19 to DL-T23.
- **Waiting on the user, for the real Google round trip:**
  - their Google client id and secret in the worktree's `.env.local`, where `GOOGLE_CLIENT_ID=` and `GOOGLE_CLIENT_SECRET=` are empty; the other four values are already set for local SQLite;
  - `http://localhost:3000/api/auth/callback/google` added as a redirect URI on the OAuth client;
  - their own Google sign-in in the pane.
  - Expected result: a new unapproved profile and its personal workspace in `.local/dev.db`, `/pending`, then sign-out. Never against the live database.

## Earlier: DL-T15 (2027-01-01)

- **DL-T15 done** (`decisions/sde/data-layer.md`):
  - **`auth/betterAuth.ts`:** `createAuth`, `authOptions`, `readAuthConfig` and `getAuth`.
  - **`app/api/auth/[...all]/route.ts`:** the route.
  - **`auth/index.ts`:** `requireUser` and `SignedInUser`.
  - **`auth/currentUser.betterAuth.ts`:** `userFromHeaders` and `getCurrentUser`.
- **The AuthPort still exports the Supabase adapter.** DL-T16 changes that one import when sign-in moves.

## Earlier: DL-T14 (2027-01-01)

- **DL-T14 done** (`decisions/sde/data-layer.md`):
  - **`services/workspaces.ts`:** `createPersonalWorkspace`, `createSharedWorkspace` and `deleteWorkspace`.
  - **`services/invites.ts`:** `peek` and `redeem`.
  - **`services/account.ts`:** `deleteAccount`.
  - **`storage/index.ts`:** the StoragePort with `removePrefix` only, plus `removeWorkspaceFiles`. DL-T17 adds the rest and the Supabase adapter.
  - **No wrappers** for the note and folder deletes or for approval: the actions use the repositories.

## Earlier: DL-T13 (2027-01-01)

- **DL-T13 done** (`decisions/sde/data-layer.md`):
  - **`repos/members.ts`:** `list`, `changeRole`, `remove` and `leave`.
  - **`repos/invites.ts`:** `listPending`, `create(role)` and `revoke`.
  - **`repos/site.ts`:** `users`, `setApproved`, `workspaces`, `invites` and `revokeInvite`.

## Earlier: DL-T12 (2027-01-01)

- **DL-T12 done** (`decisions/sde/data-layer.md`):
  - **`repos/board.ts`:** `read`, `createColumn`, `renameColumn`, `deleteColumn`, `reorderColumns`, `placeCards` and `setCardColumn`.
  - **`repos/timeline.ts`:** `read`, `add`, `remove` and `reorder`.
  - **`repos/shared.ts`:** `parseOrder` and `ORDER_MAX`. **`notes.requireVisibleNotes`** loads many notes at once.
  - **The rules:** the server numbers positions, every note write sets `updated_at`, and a stale list fails whole.

## Earlier: DL-T11 (2027-01-01)

- **DL-T11 done** (`decisions/sde/data-layer.md`):
  - **`repos/links.ts`:** `forNote`, `graph`, `add` and `remove`. A link shows only when both ends are visible.
  - **`repos/tags.ts`:** `forNote`, `forNotes`, `workspaceNames` and `change({ add, remove })`.
  - **`repos/search.ts`:** `titles` (escaped `LIKE`, 20 at most) and `byTitle` (for wikilinks).
  - **`notes.requireVisibleNote`**, **`parseTag`**, and **`equalsTextIgnoringCase`** in `sql.ts`.

## Earlier: DL-T10 (2027-01-01)

- **DL-T10 done** (`decisions/sde/data-layer.md`):
  - **`repos/notes.ts`:** `listTree`, `create`, `rename`, `move`, `setRestricted` and `softDelete`.
  - **`repos/folders.ts`:** `list`, `requireLiveFolder`, `create`, `rename`, `setParent` (with the loop check) and `softDelete`.
  - **`repos/shared.ts`:** `seesRestricted` and `expectOne`.
  - **`src/lib/data/names.ts`** and **`types.ts`** (`TreeNote`, `TreeFolder`).
  - **The test fixture:** `src/server/repos/testing/fixture.ts`.
- **Open for the user:** folder delete marks only the folder, as today. The plan said recursive. Decide before the sidebar is wired.
- **Not run yet:** Postgres 17 and MySQL 8.4 (the recursive query among them). That needs the next push [go-ahead].

## Earlier: DL-T9 (2026-12-31)

- **DL-T9 done** (`decisions/sde/data-layer.md`):
  - **`repos/facts.ts`:** the one facts query.
  - **`repos/scope.ts`:**
    - `openWorkspace` → `WorkspaceReader`.
    - `writeWorkspace` → `fn(WorkspaceWriter)` in one transaction that bumps the revision first.
    - `openSite` → `SiteScope`.
  - **`events/revision.ts`:** `bumpRevision`, `readRevision`.
  - **`src/lib/data/ids.ts`:** `parseId`.
  - **What a scope holds:** `{ db, actor, workspaceId, ownerId, can(), require() }`.
- **Pushed** (user: "Push and check CI"): CI run [53007738970](https://github.com/emilirgi18/MindMap/actions/runs/53007738970) passed. Concurrent writes landed on Postgres 17 and MySQL 8.4, and Vercel built nothing.

## Earlier: DL-T8 (2026-12-31)

- **DL-T8 done** (`decisions/sde/data-layer.md`):
  - **`src/lib/data/roles.ts`:** the role and type lists, with a parse function for each.
  - **`src/server/policy/can.ts`:** `can(actor, action, resource)`, pure, over 21 actions.
  - **The actor:** a `MemberActor` is `{ userId, workspaceId, approved, role, workspaceType }`, as stored. A `SiteActor` is `{ userId, site: true }`.
  - **Typed resources:** a note action needs `{ restricted }`.
  - **Tests:** the matrix has 388 rows, and the CHECK contract test proves the migrations' constraints match `roles.ts`.
  - **Wrappers:** `canEditNote` and `canViewWorkspaceFiles` call `can()` until DL-T23.

## Earlier: DL-T7 (2026-12-31)

- **DL-T7 done** (`decisions/sde/data-layer.md`, `decisions/devops/ci.md`):
  - **CI services:** CI starts Postgres 17 and MySQL 8.4 and runs every contract test on them too.
  - **`npm run check:boundaries`:** enforces seven import rules against `scripts/boundary-allowlist.json`, which may only shrink.
  - **`vercel.json`:** turns off Vercel deployments for this branch.
- **Pushed** (user: "Push and check CI"):
  - `cb7c37f` is on `origin/claude/awesome-shtern-af3bba`.
  - Run [52987004856](https://github.com/emilirgi18/MindMap/actions/runs/52987004856) passed, with 436 tests on four engines. MySQL needed no fixes.
  - Vercel built nothing for the branch.
  - This record's commit is local only.
- **Every push of this branch runs CI.** None deploys anything; a merge into `main` still needs a go-ahead.

## Earlier: DL-T6 (2026-12-31)

- **DL-T6 done** (`decisions/sde/data-layer.md`):
  - **The command:**

    ```
    DATABASE_DIALECT=sqlite DATABASE_URL=file:.local/dev.db npm run seed:local [-- --reset]
    ```

  - **What it writes:** every role, two shared workspaces with something of everything in them, and a personal workspace each.
  - **Safety:** it refuses anything but a SQLite file under the git-ignored `.local/`, so a `.env.local` pointing at live is refused.
  - **New rule:** in a multi-row insert, every row names the same columns, because SQLite fills a missing one with NULL.

## Earlier: DL-T5 (2026-12-31)

- **DL-T5 done** (`decisions/sde/data-layer.md`, `decisions/dba/data-layer.md`):
  - Kysely `0002_expand`, `0003_switch` and `0004_cleanup`.
  - Supabase `000015`–`000017`, which run inside them (`--with-supabase`).
  - `supabase/rollback/data_layer_reverse_switch.sql`.
  - A PGlite replay of the old Supabase migrations proves expand → switch → refused reverse → reverse → switch → clean-up. The catalog after the reverse equals the expanded state.
  - Test databases now get the switched schema: roles `owner`, `admin`, `editor` and `viewer`; types `personal` and `shared`; `restricted`, and no `dm_only`. The two Kysely policy modules use those names.
- **Live commands, each with a go-ahead at that moment** (DL-T32, T35, T36):
  - `npm run db:migrate -- --apply --to 0002_expand --mark-applied 0001_baseline --with-supabase`
  - `npm run db:migrate -- --apply --to 0003_switch --with-supabase`
  - `npm run db:migrate -- --apply --with-supabase`
  - To roll back: `npm run db:migrate -- --reverse-switch`
- **For DL-T6:**
  - Seed through `migrateToLatest` and the new names.
  - Profiles need `updated_at`.
  - Invites have a `role`.
- **Drift for DL-T29:** live's `supabase_realtime` publication holds no tables; `000008` adds three.
- **Nothing live changed.** Live was read only, for catalog names and definitions.

## Earlier: DL-T4 (2026-12-31)

- **DL-T4 done** (`decisions/sde/data-layer.md`):
  - `0001_baseline` matches live column for column and index for index; only the `auth.users` foreign key is left out, on purpose.
  - `npm run db:migrate` lists migrations and, with `-- --apply`, runs them.
  - Tests build their schema from the real migrations on SQLite and PGlite, with Postgres and MySQL in CI.
  - MySQL tables are `utf8mb4_bin`.
- **DL-T5 next, carrying three findings from DL-T4:**
  - `000015` must also revoke `anon` and `authenticated` on Kysely's `kysely_migration` and `kysely_migration_lock`, or the migrator must use a private schema.
  - Decide whether `idx_notes_title_trgm` becomes `gin (lower(title) gin_trgm_ops)` or goes.
  - `db:migrate` needs `--mark-applied` for DL-T32.
- **Nothing live changed.** The live database was only read, for its catalog.

## Earlier: DL-T3 (2026-12-31)

- **DL-T3 done** (`decisions/sde/data-layer.md`):
  - `createDb` speaks Postgres, MySQL and SQLite.
  - The helpers are in `src/server/db/{values,sql}.ts` and the errors in `src/server/errors.ts`. `schema.ts` types all nine live tables.
  - Four deviations from the standards, all written into the staff-engineer file: times are bound as `Date`; no `INSERT IGNORE`; the LIKE escape is `!`; `forUpdate(executor, query)`.
- **DL-T4 next:**
  - `0001_baseline` (all nine tables as live has them), the migrator and the engine harness (SQLite, PGlite, plus Postgres and MySQL by env).
  - Move `docStore.test.ts` onto the harness, and run the DL-T3 helper tests on every engine. That includes proving that MySQL counts an update to the same values as 1 row.
  - Scripts that import `src/server/db/index.ts` need `node --conditions=react-server`.

## Earlier: DL-T2 (2026-12-31)

- **DL-T2 done** (`decisions/sde/data-layer.md`):
  - `better-auth` 1.7.32 is installed, using the project's own Kysely. The adapter call is `database: { db, type }`.
  - It has no `issuer` column: an account is identified by `(provider_id, account_id)`, with the Google `sub` as the account id.
  - DL-T15 turns off implicit email linking, to keep the spec's "never by email".
  - The column list and our type choices for `0002_expand` are in the SDE file.
  - Live profiles are clean (counts only): no case or duplicate email problems, one Google identity each.

## Earlier: DL-T1 (2026-12-31)

- **DL-T1 passed** (`decisions/sde/data-layer.md`):
  - Realtime accepts HS256 tokens signed with `SUPABASE_JWT_SECRET`, used as text.
  - Claim-based `realtime.messages` policies allow and refuse joins and sends as designed.
  - The temporary `spike:` policies were dropped and checked gone.
  - Use `realtime.setAuth()` before each join and on renewal, not supabase-js's `accessToken` option.

## Earlier: planning (phase 3, 2026-12-31)

- **Plan:** `decisions/engineering-manager/data-layer.md`. 36 tasks of half a day or less, about 16 days, in seven groups. The critical path and the tasks that can run beside it are listed there.
- **Approach per task:** `decisions/senior-engineer/data-layer.md`. Standards: `decisions/staff-engineer/data-layer.md`. Design: ADR-008 (accepted) and `decisions/architect/data-layer.md`.
- **Start with DL-T1, the Realtime spike:**
  - It needs the user to add `SUPABASE_JWT_SECRET` (Supabase dashboard, API settings) to `.env.local`.
  - Part (b) creates and then drops a temporary policy on the live `realtime.messages`, so it needs a **go-ahead at that moment**.
  - Write the results to `decisions/sde/data-layer.md`.
  - If Realtime refuses a server-signed token, stop and bring the ADR-008 fallbacks to the user.
- **Rules for every task:**
  - Local work runs on SQLite only (DL-T6). The new code never runs against the live database before the switch.
  - Don't push this branch before DL-T7 turns off its Vercel deployments, and ask before every push.
  - Every step marked [go-ahead] in the plan needs the user's yes at that moment.
- **Found in planning** (recorded in the spec and decision files):
  - Supabase's default privileges grant every new `public` table to `anon` and `authenticated`. `000015` revokes them, and turns RLS on for Better Auth's tables, in the same transaction as the expand.
  - Viewers can't send on the Yjs channel, so they don't appear in presence. They reload the stored document when their copy has gaps.
  - SQLite gets no role or type CHECK constraints; `parseRole` validates the values.
  - Today's sign-in callback accepts a `//host` redirect target. DL-T16 fixes it, and DL-T34 records it.
- **Branch:** `claude/awesome-shtern-af3bba`. It carries the release 2 delivery notes (`c609f59`). Not pushed.
- **Nothing has touched the live database or production** in phases 0 to 3.

## Earlier: platform-upgrade delivered (DevOps, R2-T18, 2026-12-31)

- **platform-upgrade is delivered.** Release 2 is merged into `main` as `577a57e` and live on production: CI passed, the Vercel deploy passed, and production was checked signed out and signed in at both widths (`decisions/devops/platform-upgrade.md`). Rollback: `git revert -m 1 577a57e`, no database change.
- **These notes** were committed on `platform-redesign` after the merge and not pushed, so they cause no docs-only deploy (the user's choice for notes: "With the next merge"). Merge `platform-redesign` into `main` with the next change that ships.
- **Still for the user to check by hand on production:** pointer drags on the board (into an empty column too) and on the timeline; two people typing (cursor labels in the new colours) and an image upload; a real Google sign-in round trip; Waiting for approval with an unapproved account; `error.tsx`; a workspace with no notes; member role change and removal with a second account; the site admin pages, signed in as production's site admin (the pane's account isn't). The graph's folder hues are gone (spec).
- **Kit follow-ups for `@emilirgi/ui`, the user's call:** a focus ring in `listItemStyles` (MindMap adds it in `globals.css`), and a `relative` scroll box in `DataTable` (MindMap wraps the actions header).
- **Left for later:** an open linked graph doesn't redraw when this tab adds or removes a link; the inspector's width could be kept in a cookie; the live database has drifted from the migrations; images of workspaces deleted outside the app stay in storage.
- **Clean-up, only with the user's OK:** the local branches `platform-redesign` (after the notes merge), `platform-upgrade`, `editor-deps`, `leave-flush-fix`, `private-images`, and the worktrees of the finished side sessions under `.claude/worktrees/`. The test workspace "Test fixtures (delete later)" can be deleted from the site admin page, which also removes its two test images.
- Preview: `.claude/launch.json` (untracked) has `mindmap-check`, `next start` on port 3001.

## Earlier: R2-T17 verify (QA, 2026-12-31)
- No blockers: `.10x/reviews/2026-12-31-platform-upgrade-r2-qa-report.md` and `-security-review.md`. Screenshots at both widths in two contact sheets in the session scratchpad, kept out of the repository (admin pages show real accounts).

## Earlier: R2-T16 clean-up gates (SDE, 2026-12-31)
- Every screen is on the kit. The board is `src/components/board/` and `src/components/kanban/`, the timeline `src/components/timeline/TimelineView.tsx`, site admin `src/components/admin/`, members `src/components/members/`. Details: `decisions/sde/platform-upgrade.md`.
- Use icons only from `src/components/icons.ts` and role words only from `src/lib/labels.ts`.

## Earlier: release 1 and follow-ups live (2026-12-31)

- **Live on production** (merged into `main` without pull requests, as the user asked; one merge commit per branch so each can be reverted alone):
  - Release 1: Next 16.5.3, React 19.3.1, Tailwind 4.3.5, `@supabase/ssr` 0.12.7; the proxy now runs (ADR-005).
  - Editor library advisories fixed.
  - ADR-006: edits made right before leaving a page are kept.
  - ADR-007: images go through `/api/images/...` and signed URLs.
- **Migration 000014 applied** (bucket private, no SVG), recorded in the migration history.
- **Production check:**
  - Done: signed-out redirect to `/login?next=…`, image route (401 signed out, signed URL signed in, before and after 000014), Kanban, Timeline and Graph.
  - Left to the user: sign out and in, and come back to the page asked for.
- **To re-check after 04:50 UTC (11:50 local):** the two test images' bare public storage URLs, which the storage CDN still served from cache right after 000014. Expect 400. URLs and what to do otherwise: `decisions/devops/private-images.md`.
- **Rollback:**
  - Revert the merge commit of the branch at fault.
  - For `private-images`, first `update storage.buckets set public = true where id = 'workspaces';`.
- Test workspace `c6c70775…` stays for the release 2 comparisons. Two test images stay in storage under it (R1-T6 QA report, and `decisions/qa/private-images.md`); delete them with the workspace, with permission.
- The local branches `platform-upgrade`, `editor-deps`, `leave-flush-fix` and `private-images` are merged and can be deleted.
- Next: release 2 (redesign on `@emilirgi/ui`) on branch `platform-redesign`, starting at R2-T1. Plan: `decisions/engineering-manager/platform-upgrade.md`.

## Earlier: `yjs-sync` delivered (2026-12-30)

`yjs-sync` is live: PR emilirgi18/MindMap#1 merged as `4935abf`, deployed to production, and both migrations (000012, 000013) applied and recorded in the migration history.

- Runbook for saves: `decisions/sre/yjs-sync.md`. Deploy and rollback: `decisions/devops/yjs-sync.md`.
- Still open, optional: set `DATABASE_CA_CERT` in Vercel (security S2).
- Rollback: run `grant update on table public.notes to authenticated;` first, then revert `4935abf` and redeploy, because the old code writes `yjs_state` from the browser.

Next, in order: 2 `platform-upgrade` (includes the redesign) → 3 `data-layer` → 4 `files-page`.

Earlier handoff (security hardening, 2026-11-24): live and waiting on the user's manual checks (`88e078b`).
