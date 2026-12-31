# SDE: index
- Active: [mindmap-core](mindmap-core.md)
- Active: [security-hardening](security-hardening.md)
- Active: [yjs-sync](yjs-sync.md) (built, phase 4)
- Active: [platform-upgrade](platform-upgrade.md) (release 1 live; release 2 on `platform-redesign`, R2-T1 to R2-T16 done; pilot approved)
- Active: [editor-deps](editor-deps.md) (in-range editor library updates for the audit findings; branch `editor-deps`)
- Active: [leave-flush-fix](leave-flush-fix.md) (ADR-006: stale saves that cover the stored document land; leaving saves merge on the server; branch `leave-flush-fix`)
- Active: [private-images](private-images.md) (ADR-007: images through `/api/images/...` and 1-hour signed URLs; migration 000014 written, not applied; branch `private-images`)
- Active: [data-layer](data-layer.md) (ADR-008): DL-T1 Realtime spike passed. Server-signed HS256 tokens join private channels; claim-based policies allow and refuse as designed; use `realtime.setAuth()`, not supabase-js's `accessToken`. DL-T2 done: `better-auth` 1.7.32 installed, adapter `database: { db, type }`, no `issuer` column, implicit email linking to be turned off. DL-T3 done: MySQL dialect (`FOUND_ROWS`, UTC), SQLite foreign keys and Date/boolean binding, `newId`/time helpers, `insertIgnore` without `INSERT IGNORE`, LIKE escape `!`, `src/server/errors.ts`, full schema types. DL-T4 done: `0001_baseline` equals live (catalog diff on PGlite), `npm run db:migrate`, engine harness (SQLite, PGlite; Postgres and MySQL by env), MySQL tables `utf8mb4_bin`
- Active: [workspace-image-cleanup](workspace-image-cleanup.md) (deleting a workspace also removes its stored images; read-only orphan count: 0; merged into `main` as `046dcfc`, 2026-12-31)
