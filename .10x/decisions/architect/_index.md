# Architect: index
- Active: [mindmap-core](mindmap-core.md) ([DISCOVERED] baseline)
- Active: [yjs-sync](yjs-sync.md) (ADR-003): the catch-up exchange over `CollabTransport`, and version-checked `DocStore` saves through a server route
- Principle (spec §11): the database is engine-agnostic. Authorization lives in the app, and the browser does not touch the database in new code.
