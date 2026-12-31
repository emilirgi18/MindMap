-- Note images are private (ADR-007).
--
-- Notes link to /api/images/<workspace id>/<file>, which checks the session
-- and workspace membership and redirects to a signed URL. The live bucket was
-- public, unlike the initial migration, so anyone with a storage URL could
-- open an image without a session.
--
-- Apply only after the image route is live in production: once this runs, a
-- public storage URL stops working. SVG is dropped from the allowed types
-- (none are stored); the app never uploads it.

update storage.buckets
set public = false,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/gif', 'image/webp']
where id = 'workspaces';
