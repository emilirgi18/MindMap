# Staff Engineer: yjs-sync (2026-12-30)

## Conventions this slice starts (the `data-layer` sub-project extends them)
- `src/server/**` is server-only, and each module starts with `import 'server-only'`. The browser imports nothing from it.
- **Adapter naming:** a file that imports a vendor SDK is named `*.supabase.ts` (or `*.<vendor>.ts`). The interface lives in the plain file next to it. `src/lib/supabase/*` keeps the existing clients until `data-layer`. Later this can be enforced by an ESLint `no-restricted-imports` rule.
- **Kysely:** one `Database` type in `src/server/db/schema.ts`, holding only the columns the code uses; it grows table by table. `getDb()` creates one lazy instance per server process. Portable SQL only (spec §11): no `RETURNING`, Postgres functions or `ILIKE`.
- **Route handlers:** JSON in and out. Errors are `{ error: string }` with a fitting status code. Validation is written by hand, with no new schema library for a single route. They require `Content-Type: application/json`, which together with SameSite=Lax session cookies keeps cross-site posts out.
- **Yjs origins:** `REMOTE` (a peer's update) and `STORE` (the stored state merged on a conflict, or the seed). Both are exported from `src/lib/collab/origins.ts`. Never re-broadcast `REMOTE`, never mark the document dirty for `REMOTE` or `STORE`, and do broadcast `STORE` so peers converge.
- **Base64 helpers** move to `src/lib/collab/encoding.ts`. `getUserColor` stays in `src/lib/yjs/utils.ts` until the UI rebuild.
- **Tests:** Vitest. Files sit next to their code as `*.test.ts`, in a node environment. A test that needs a DOM declares `// @vitest-environment jsdom`.
- **Dependencies:** declare what's imported directly. `y-prosemirror` and `y-protocols` were only arriving through other packages (review item 8).

## Cross-cutting
- The new secrets (`DATABASE_URL`, optional `DATABASE_CA_CERT`) are server-only, never prefixed `NEXT_PUBLIC_`, and documented in `.env.local.example`.
- `next.config.mjs`: `experimental.serverComponentsExternalPackages: ['pg', 'better-sqlite3']`.
- `package.json` `engines.node >= 22`, which Kysely 0.29 requires. Vercel picks its Node version from this.
