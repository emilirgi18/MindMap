# Architect: private-images (2026-12-31)
ADR-007 (accepted). From the release 1 security review (S-R1-1). Branch `private-images`, stacked on `leave-flush-fix`.

## Design
- **Route `src/app/api/images/[workspaceId]/[file]/route.ts` (GET, Node runtime, dynamic):**
  - Shape check, then `getClaims()` from the server Supabase client.
  - Then `loadWorkspaceAccess` + `canViewWorkspaceFiles` (new `src/server/policy/workspaces.ts`, Kysely, mirrors the storage member-read policy).
  - Then `createSignedUrl(path, 3600)` with the user's client, then a 302 redirect with `Cache-Control: private, max-age=3300`.
  - Every refusal after the shape check is 404, except signed out (401).
- **Image helpers `src/lib/images.ts`:** `imagePath(workspaceId, file)` (the storage path), `imageSrc(workspaceId, file)` (`/api/images/...`), `extensionFor(mime)`, `toAppImageSrc(src)` (maps this bucket's public URLs to the route; leaves anything else alone).
- **One configured image extension `src/components/editor/extensions/NoteImage.ts`:** `ImageExt.extend(...)` that runs `toAppImageSrc` on render and parse. Used by `NoteView.tsx` and `seed.ts`, which today configure `ImageExt` separately.
- **Upload:** `uploadImage` names the file `<uuid>.<extensionFor(file.type)>` and inserts `imageSrc(...)`. The upload itself stays a browser-side storage insert, under the existing insert policy.
- **Migration `000014_private_workspaces_bucket.sql`:** `update storage.buckets set public = false, allowed_mime_types = '{image/jpeg,image/png,image/gif,image/webp}' where id = 'workspaces'`. Applied after the code is live on production, with the user's go-ahead.

## Failure modes
- Bucket flipped too early: new images inserted in between break until the code ships. Hence the order.
- Signing fails (storage down, object missing): 404; the editor shows a broken image, as for any missing image today.
