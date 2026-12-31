# SDE: private-images (2026-12-31)
ADR-007, accepted. Branch `private-images`, stacked on `leave-flush-fix`.

## What was built
- `src/lib/images.ts`: the bucket name, `extensionFor(mime)` (JPEG, PNG, GIF, WebP; SVG and anything else refused), `isWorkspaceId`, `isImageFileName` (`<uuid>.<1–8 alphanumerics>`, so names from the old upload code still pass), `imagePath`, `imageSrc` (`/api/images/<workspace>/<file>`), `toAppImageSrc` (this project's public bucket URL → the route; other URLs, signed URLs, query strings and other buckets unchanged).
- `src/server/policy/workspaces.ts`: `loadWorkspaceAccess` (one query from `profiles`, so a user without a profile is not approved) and `canViewWorkspaceFiles` (approved and a known role). `MEMBER_ROLES` moved here; `notes.ts` imports it.
- `src/app/api/images/[workspaceId]/[file]/route.ts` (GET, Node, dynamic):
  - Shape check → 404.
  - `getClaims()` with the server client → 401 when signed out.
  - Policy → 404.
  - `createSignedUrl(path, 3600)` as the user → 404 when storage can't sign.
  - Then a 302 with `Cache-Control: private, max-age=3300`. Refusals send `no-store`; an unexpected error is a 500.
- `src/components/editor/extensions/NoteImage.ts`: `ImageExt.extend` with `src` mapped through `toAppImageSrc` on parse and render, configured block-level without base64. `NoteView` and `seed.ts` both use it, so the two schemas can't drift.
- `NoteView`:
  - `uploadImage` names files `<uuid>.<extensionFor(type)>` and returns the route path.
  - One `addImage` for paste, drop and the toolbar, with "Use a JPEG, PNG, GIF or WebP image" for other types.
  - The toolbar's file picker only offers the four types.
- `supabase/migrations/20240101000014_private_workspaces_bucket.sql`: bucket private, SVG dropped. **Not applied.** Apply only after this code is live in production, with the user's go-ahead (ADR-007 §6).

## Tests
134 in all (93 before this work):
- `images.test.ts` (21).
- `workspaces.test.ts` (6).
- The route against the SQLite fixtures with Supabase stubbed (10): member 302 with private caching and the exact path and TTL; signed out 401; outsider, unapproved and profile-less 404; bad paths 404 before the session is read; signing error 404.
- `NoteImage.test.ts` (4): render and parse mapping on the real schema, without a DOM.
- Mutation checks: dropping the membership check fails 3 route tests; a `public` cache header fails 1.
