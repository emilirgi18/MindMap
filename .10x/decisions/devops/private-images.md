# DevOps: private-images (2026-12-31)
- **Order (ADR-007 §6):**
  1. Ship the code (branch `private-images`, stacked on `leave-flush-fix` → `editor-deps` → `platform-upgrade`) with the bucket still public.
  2. On production, insert an image in a test note: its `src` must be `/api/images/…`, and it must load.
  3. With the user's go-ahead, apply `20240101000014_private_workspaces_bucket.sql` alone and record it in the migration history, as for 000012 and 000013.
  4. Check: the image's public storage URL is refused, and the route still serves it.
- No new environment variables: the route uses the anon key and session cookies for signing, and `DATABASE_URL` for the membership check.
- **Rollback:** before 000014, revert the code. After it: `update storage.buckets set public = true where id = 'workspaces';` first, then revert, because reverted code has no route for the links stored since the deploy.

## Done (2026-12-31)
- Merged into `main` without a pull request (user: "Dont use PR, just merge"); Vercel deployed `e7134dd` to production.
- **Production check before the migration:**
  - Signed out: a workspace page redirects to `/login?next=…`, the image route answers 401, a bad image path 404, and saving a note 401.
  - Signed in: the new client code is served (the file input offers only the four types).
  - Pasting the test image's public storage URL stored `/api/images/…`; the image loaded through a signed URL, and again after a reload. The note was restored.
  - Kanban, Timeline and Graph render, with no console errors.
- **Migration 000014 applied** with the user's go-ahead ("Yes, apply it"); see `decisions/dba/private-images.md`.
- **After it:**
  - A fresh request for a public storage URL gets "Bucket not found" (400).
  - The route still serves the image through a signed URL (200, `image/png`), and still answers 401 when signed out.
- **Leftover:** the storage CDN still served the two test images' bare public URLs from its cache (`cf-cache-status: HIT`, `public, max-age=3600`); both had been fetched earlier today. Re-check those two URLs after 04:50 UTC (11:50 local); expect 400. If they still answer 200, the CDN holds copies beyond `max-age`; overwriting or deleting the objects purges them, which needs the user's permission.
