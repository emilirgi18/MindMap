# EM: yjs-sync plan (2026-12-30)
ADR-003. Every task is half a day or less, in dependency order.

| # | Task | Depends on | Size | Done when |
|---|---|---|---|---|
| T1 | Tooling: deps (`kysely`, `pg`, `y-prosemirror`, `y-protocols`; dev: `vitest`, `better-sqlite3`, `@types/pg`, `@types/better-sqlite3`), `vitest.config.ts`, `npm test`, `engines.node >= 22`, `serverComponentsExternalPackages`, `.env.local.example` | none | S | `npm test` runs (no tests yet) |
| T2 | Migration `000012` (`yjs_version` and `notes` column grants). Add `yjs_version` to `database.types.ts` | none | S | SQL reviewed. **Not applied** until the user says go |
| T3 | `src/server/db` (schema types, dialect factory) | T1 | S | Builds; the factory makes postgres and sqlite instances |
| T4 | `KyselyDocStore` plus SQLite contract tests | T3 | M | Save, conflict, seed race and deleted-note tests pass |
| T5 | `canEditNote`, `loadNoteAccess`, `currentUser.supabase.ts`, plus rule tests | T3 | S | Rule matrix tests pass |
| T6 | `PUT /api/notes/[noteId]/doc` | T4, T5 | S | Type-checks; validation and status codes as in ADR-003 |
| T7 | `CollabTransport`, `transport.supabase.ts`, `CollabProvider` (catch-up), encoding, origins, plus hub tests | T1 | M | Two-provider and three-provider catch-up tests pass; the exchange ends |
| T8 | `saveDoc` loop plus tests against an in-memory version-checked store | T7 (origins) | M | The two-client concurrent-edit test keeps every edit |
| T9 | `seed.ts` (headless TipTap → Yjs update) | T1 | S | Builds; covered by T10 manual checks |
| T10 | `NoteView` integration: page selects `yjs_version`; provider, save loop, seed flow, the editor waits for the document, flush on unmount and pagehide; remove `SupabaseProvider` and the `setContent` fallback | T6–T9 | M | `tsc`, lint and build pass |
| T11 | Verify: `tsc`, `next lint`, `vitest`, `next build`. Two-tab manual test once the user has applied the migration and set `DATABASE_URL` | T10, and the user | S | QA report written |

## Risks and unknowns
- The user needs to: approve `supabase db push` (prod), and add `DATABASE_URL` (plus `DATABASE_CA_CERT` if TLS verification is wanted) locally and on Vercel.
- Native `better-sqlite3` on Node 22: prebuilt binaries are expected. If the install fails, SQLite tests fall back to `node:sqlite` (Node 22.5+) with a small Kysely dialect.
- Supabase Realtime's broadcast payload limit for big `sync-step-2` messages (ADR-003 risks).
