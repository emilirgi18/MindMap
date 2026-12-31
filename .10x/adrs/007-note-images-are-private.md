# ADR-007: Note images are private; notes link to an app route that signs short-lived URLs

**Status:** Accepted (user, 2026-12-31: "Yes, implement both", in reply to "Accept ADR-006 and ADR-007, and implement both?")
**Date:** 2026-12-31
**Feature:** private-images
**Author:** 10x-Team (Architect + Security + SDE)

## Context
- The storage bucket `workspaces` holds note images at `<workspace id>/images/<uuid>.<ext>`. The repo's first migration creates it private, with a read policy limited to approved workspace members. On the live project it is public (`storage.buckets.public = true`, read-only check, 2026-12-31). Discovery item 7 suspected this; the release 1 security review confirmed it (S-R1-1).
- `uploadImage` in `NoteView.tsx` stores `getPublicUrl(...)` in the image node. Anyone with that URL can open the image without a session, including images in DM-only notes, and the URL keeps working after someone loses access.
- What exists today (read-only counts, 2026-12-31): 10 objects in 3 workspaces, and **no note references any image**. No stored Yjs document has an image node, and no body contains image syntax. Flipping the bucket breaks nothing that exists; it only has to be done after the new code is live.
- `uploadImage` takes the extension from the file name, so a file without a dot gets its whole name as the extension.
- The bucket allows `image/svg+xml`. An SVG opened directly from the storage domain can run script there. Not the app's origin, but no reason to allow it either. There are no SVG objects.
- Architecture principle (spec §11): authorization lives in the app. The doc route already does this with `loadNoteAccess` and `canEditNote`.

## Decision
1. **Notes link to an app route, never to storage.** New images are stored in the note as `/api/images/<workspace id>/<uuid>.<ext>`, a same-origin path, so the browser sends the session cookie with every image load.
2. **`GET /api/images/[workspaceId]/[file]`:**
   - Checks the path shape (a UUID, then `<uuid>.<ext>`), else 404.
   - Reads the signed-in user with `getClaims()`. This is a local check of the token, as in the proxy, because image paths end in `.png` and the proxy's matcher skips them. Signed out: 401.
   - Checks access in the app: approved and a member of that workspace (new `loadWorkspaceAccess` and `canViewWorkspaceFiles` in `src/server/policy/workspaces.ts`), else 404.
   - Asks storage for a signed URL through the user's own Supabase client, so the bucket's member-read policy is a second lock. It then redirects (302) there with `Cache-Control: private, max-age=3300`.
   - Signed URLs last 1 hour. The browser reuses the redirect for 55 minutes, so a note with many images doesn't call the route on every render.
3. **Images are workspace-wide, like the storage policy.** A member who can't open a DM-only note could still open one of its images if they had the URL. The URL contains a random UUID and appears only inside that note. Tying images to notes would need a table and is out of scope.
4. **Uploads name files by type:** the extension comes from the MIME type (`image/png` → `png`), not the file name. The bucket keeps its 10 MB limit and allows JPEG, PNG, GIF and WebP; SVG is dropped.
5. **Old links keep rendering:** the image extension maps a public storage URL for this bucket to the app route when it renders or parses an image. No note has one today, but tabs left open during the deploy still run the old upload code until they reload.
6. **Rollout order:** deploy the code first, with the bucket still public, and check that new images use the route. Then apply migration `000014_private_workspaces_bucket.sql` (`public = false`, SVG removed from the allowed types), with the user's go-ahead. After that, a public URL is refused and the route keeps working.

The 10 orphaned objects stay. Deleting them is a separate decision.

## Alternatives Considered
| Alternative | Pros | Cons | Why Not |
|---|---|---|---|
| Store the object path and resolve signed URLs in the browser (custom image node view, `createSignedUrls`) | No server route | A custom node view; `body` would hold non-URLs; every render needs a storage call; the browser decides access, against spec §11 | More code in more places, and authorization in the wrong layer |
| Stream image bytes through the app route | URLs never leave the app's origin; full cache control | Every image passes through a Vercel function: bandwidth, cold starts, response size limits | The redirect gives the same access control for less |
| Keep the bucket public with unguessable names | Nothing to build | Links never expire and need no session; contradicts the repo's own storage policy | That is the finding |
| Signed URLs stored directly in notes | Simple render | They expire, so notes break after the TTL | Not durable |

## Consequences

### Positive
- An image link needs a signed-in, approved workspace member, or a signed URL that expires within an hour.
- The live bucket matches the migrations again, and the change is recorded in a migration.
- Upload names no longer depend on file names.

### Negative
- Each image load costs one route call (a session check, one database query, one storage signing call) per 55 minutes per browser.
- Someone who loses access keeps an already-issued signed URL for up to an hour.
- DM-only notes' images are protected at workspace level, not note level (decision 3).

### Risks
- **Flipping the bucket before the code is live** would break new images inserted in between. Mitigated by the rollout order; the migration is applied only after checking production.
- **Caching a private redirect in a shared cache.** The route sends `private`, and the session cookie makes the response per-user. Tested.
- **Route open to probing.** Unknown workspaces, bad paths and non-members all get the same 404.

## Dependencies
- Storage policies from the initial migration (member read). Migration 000014 changes only the bucket row.
- `@supabase/ssr` server client (release 1) for `getClaims()` and signing. `DATABASE_URL` for the policy query, already set on Vercel. No service-role key needed.
- `data-layer` will put storage behind a port; the route is where that adapter plugs in.

## Testing
- Policy: `canViewWorkspaceFiles` matrix (unapproved, non-member, each role, unknown role), against the SQLite fixtures like `notes.test.ts`.
- Route: bad path → 404; signed out → 401; non-member → 404; member → 302 to the signed URL with `private` caching; storage error → 404.
- Helpers: extension from MIME type; public URL → route path; other URLs unchanged.
- Manual, production build, test workspace: upload, view, reload, a second tab. Then fetch the route signed out (401). After migration 000014: the public URL is refused, and the route still serves the image.
