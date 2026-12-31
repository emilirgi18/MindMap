# DevOps: private-images (2026-12-31)
- **Order (ADR-007 §6):**
  1. Ship the code (branch `private-images`, stacked on `leave-flush-fix` → `editor-deps` → `platform-upgrade`) with the bucket still public.
  2. On production, insert an image in a test note: its `src` must be `/api/images/…`, and it must load.
  3. With the user's go-ahead, apply `20240101000014_private_workspaces_bucket.sql` alone and record it in the migration history, as for 000012 and 000013.
  4. Check: the image's public storage URL is refused, and the route still serves it.
- No new environment variables: the route uses the anon key and session cookies for signing, and `DATABASE_URL` for the membership check.
- **Rollback:** before 000014, revert the code. After it: `update storage.buckets set public = true where id = 'workspaces';` first, then revert, because reverted code has no route for the links stored since the deploy.
