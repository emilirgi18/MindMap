# Security: private-images (2026-12-31)
ADR-007. No blockers. **S-R1-1 closed 2026-12-31:** the code is live and migration 000014 is applied; a fresh public storage request gets "Bucket not found". Leftover: the storage CDN serves already-cached public copies until they expire (`max-age=3600`); the two test images were the only ones seen cached, and they are re-checked after the hour (`decisions/devops/private-images.md`).

- **Who gets an image:** signed in (401 otherwise), approved, and a member with a known role in that workspace. The storage read policy applies again when the route signs as the user. Unknown workspaces, bad paths, non-members and unapproved users all get the same 404 with `no-store`, so the route doesn't say which exist.
- **Paths:** both segments must match a UUID shape (the file with a 1–8 character alphanumeric extension) before anything else runs. The storage path is built from those parts only, so there is no traversal.
- **Redirect target** comes only from storage's `createSignedUrl`, never from the request, so there is no open redirect.
- **Caching:** the 302 is `private, max-age=3300`, never in a shared cache; the session cookie makes it per user. A signed URL lasts 1 hour: someone who loses access keeps an already-issued URL that long (accepted in ADR-007).
- **Sessions:** image paths skip the proxy, so the route refreshes an expired session itself through `getClaims()`. Several images at once could each try a refresh; Supabase accepts a reused refresh token within its reuse interval. In practice the page request, through the proxy, refreshes first. Low.
- **Uploads:** the app uploads only JPEG, PNG, GIF and WebP, named by type. Until 000014, the bucket still accepts SVG from a member calling storage directly; it would be served from the storage domain, not the app's. 000014 removes SVG.
- **DM-only notes:** images are protected per workspace, not per note (ADR-007 decision 3).
- **Rollback:** reverting the code after 000014 breaks every image inserted since the deploy (their links point at the route). Revert the migration first (bucket public again), or keep the route.
