# Architect: index
- Active: [mindmap-core](mindmap-core.md) ([DISCOVERED] baseline)
- Active: [yjs-sync](yjs-sync.md) (ADR-003): the catch-up exchange over `CollabTransport`, and version-checked `DocStore` saves through a server route
- Principle (spec §11): the database is engine-agnostic. Authorization lives in the app, and the browser does not touch the database in new code.
- Active: [platform-upgrade](platform-upgrade.md) (ADR-004, proposed): release 1 upgrades under unchanged screens; release 2 makes the kit the only UI layer, with a data-free `Board`, one icon module and one labels module
- Active: [leave-flush-fix](leave-flush-fix.md) (ADR-006, accepted): a stale save that already has everything is accepted, and a leaving save is merged on the server instead of refused
- Active: [data-layer](data-layer.md) (ADR-008, accepted): scoped `openWorkspace` and `writeWorkspace` over Kysely, Better Auth on `profiles`, StoragePort and server-signed Realtime tokens on Supabase, revision polling, two migration histories
- Active: [private-images](private-images.md) (ADR-007, accepted): notes link to `/api/images/...`, which checks membership and redirects to a 1-hour signed URL; the bucket goes private after the code ships
