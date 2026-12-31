# SDE: workspace-image-cleanup (2026-12-31)
Branch `claude/upbeat-lovelace-fa0605`, cut from `main` at `5a4cdb1`. Merged into `main` as `046dcfc` (`--no-ff`) and pushed, 2026-12-31 (user: "Merge and push"). Separate from `platform-redesign`; only the delete action changes, not the UI.

## Why
- The site admin's `deleteWorkspace` deleted the `workspaces` row. Notes, folders, members and the board go by cascade; storage has none, so the objects at `<workspace id>/images/<uuid>.<ext>` (ADR-007) stayed.
- The image route already refuses them, since nobody is a member any more. So this is data kept after a delete, not an access hole.
- Users have no delete action: `src/lib/actions/workspaces.ts` only creates and renames.

## What was built
- `src/server/storage/workspaceImages.ts`: `removeWorkspaceImages(client, workspaceId)` returns `{ removed, error? }` and never throws.
  - Refuses anything but a UUID, so it can't list the bucket root or another folder.
  - Lists `<id>/images` 100 at a time, sorted by name, until a page comes back short. Then it removes in batches of 100. Every page is read first: removing between pages would shift the later ones under the offset and skip files.
  - Skips folder entries (no `id`). `list` returns `.emptyFolderPlaceholder` as a file, so it goes too.
  - Reports a list or remove error, a throw (storage-js rethrows errors that aren't its own, such as network failures), and paths `remove` left in place.
  - Not in a `'use server'` file: every export of one is a Server Action anyone can POST to, and this deletes with the service-role client without checking the caller.
- `deleteWorkspace` in `src/lib/actions/admin.ts`:
  - `assertAdmin()` first, as before (throws `Forbidden`).
  - The delete now has `.select('id')`. A delete error returns `{ error }`; no row deleted returns `{ error: 'Not found' }`. Both leave storage alone. Before, the delete error was ignored.
  - Then `removeWorkspaceImages(admin, id)`. A failure logs `[deleteWorkspace] images left in storage` (id, count removed, message) and comes back as `{ images: { removed, error } }`. The delete stands.
  - Returns `DeleteWorkspaceResult = { error?, images? }`. `DeleteWorkspaceButton` ignores the result, as before.
- Uploads can't race the cleanup: once the row is gone nobody is a member, and the storage insert policy requires membership.
- `scripts/count-orphaned-images.mjs`: counts bucket objects whose top-level folder names no `workspaces` row. One `begin read only` transaction, rolled back; prints counts only. Run with `node --env-file=<main checkout>/.env.local scripts/count-orphaned-images.mjs`.

## Orphan count (2026-12-31, read-only)
- 11 objects in 3 folders, all under `<id>/images/` (one is an `.emptyFolderPlaceholder`). All 3 folders have a `workspaces` row: **0 orphaned objects, 0 orphaned folders**. 12 workspace rows. The connection's role bypasses RLS, so the count sees every object.
- ADR-007's "10 orphaned objects" are another kind: objects no note references. Their workspaces still exist, so this cleanup doesn't touch them. Deleting those stays a separate decision.
- Nothing was deleted.

## Tests
167 (was 153). `src/lib/actions/deleteWorkspace.test.ts` (14) runs against an in-memory table and bucket, in the style of `kanban.test.ts`. The bucket's `list` returns a folder's direct children, sorted, at most `limit`.
- The row goes, then the images; other workspaces are untouched. 250 images: lists at offsets 0, 100 and 200, then removes of 100, 100 and 50, with every page read before the first remove. A full page of 100 asks for one more. No images. Folder entries skipped.
- The row delete fails: images stay, no list. No row deleted: no storage call.
- A list error, a remove error part-way (100 removed, 150 left), skipped paths, a thrown error: each keeps the delete, reports and logs.
- Not the admin (someone else, or signed out): `Forbidden`, nothing changed.
- The helper: non-UUID ids (`''`, `/`, `..`, `<id>/..` and others) never reach storage; a client without storage resolves with an error.
- Mutation checks: `main`'s old action fails 11 of 14. Dropping the not-found check, the delete-error check, paging, the UUID check, the catch or the skipped-count check each fails at least one test.
- `npm run typecheck` and a clean `npx next build` pass.

## Not covered
- A workspace row can go two other ways, both outside app code, and both still leave its images:
  - RLS policy `workspaces: owner delete campaign` lets an approved owner delete their campaign workspace straight through the REST API. No UI calls it.
  - Trigger `handle_profile_delete` deletes a user's personal workspace when their profile goes.
  - The script counts what they leave. Options: drop the owner-delete policy (nothing uses it) or give users a delete action that calls the helper, and sweep the rest with the script's query. A sweep has to go through the Storage API: deleting `storage.objects` rows in SQL leaves the files behind.
- Deleting a note, or an image from a note, still leaves its object. No table links images to notes (ADR-007 decision 3).

## Merging into `platform-redesign`
Done by another session as `5a6f2d0`, along these lines: release 2's site-admin check (`{ error: 'Forbidden' }`, no throw) and its shared-workspaces-only filter, then the cleanup; a personal workspace is refused and keeps its images. Shipped to production with release 2 (`577a57e`, 2026-12-31). The plan, as written before:
- `src/lib/actions/admin.ts` conflicts in `deleteWorkspace`: the redesign rewrote it (`siteAdminId`, `AdminResult`, `.eq('type', 'campaign')`). Take the redesign's version. After its `Not found` check, add the `removeWorkspaceImages` call and the log line, and return `{ images }` typed `AdminResult & { images?: ImageCleanup }`.
- The redesign's `admin.test.ts` expects `deleteWorkspace('shared')` to give `{}`. A non-UUID id now gives `{ images: { removed: 0, error: 'Not a workspace id' } }` and logs. Update that expectation, or use UUID ids and a `storage` stand-in.
- This branch's `deleteWorkspace.test.ts` expects `Forbidden` as a throw; on the redesign it is `{ error: 'Forbidden' }`. Update that test, and add a case: a personal workspace gets `Not found` and keeps its images.
- The redesign's `WorkspacesTable` toasts `result.error` only, so an `images.error` shows nothing there. It is logged; add a toast if the admin should see it.
