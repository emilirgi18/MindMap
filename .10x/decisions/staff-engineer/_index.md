# Staff Engineer: index
- Conventions: `src/server/**` is server-only; vendor code goes in `*.supabase.ts` adapters; one Kysely `Database` type; portable SQL only; Vitest tests sit next to the code. See [yjs-sync](yjs-sync.md).
- Active: [yjs-sync](yjs-sync.md)
- Active: [data-layer](data-layer.md) (ADR-008): boundary check in CI (`@supabase/*` and `getDb` imports); every write in one transaction; success counted in matched rows (`FOUND_ROWS` on MySQL); portable value and SQL helpers in `src/server/db/`; typed errors; migrations that import no app code; contract tests on three engines
- Active: [platform-upgrade](platform-upgrade.md): one version step per commit with tests, `tsc` and build; role tokens only (grep gate); icons from one module; screenshot baseline before release 1
