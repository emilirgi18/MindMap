# SDE: yjs-sync, what was built (2026-12-30)
ADR-003. Branch `yjs-sync`.

## Built
| Task | Files |
|---|---|
| T1 tooling | `package.json` (kysely, pg, y-prosemirror, y-protocols, @tiptap/core, server-only; dev: vitest, better-sqlite3, types; `@types/node` 20→22; `test` scripts; `engines.node >= 22`), `vitest.config.mts`, `next.config.mjs` (`serverComponentsExternalPackages`), `.env.local.example` |
| T2 migration | `supabase/migrations/20240101000012_notes_yjs_version.sql` (column), `…000013_notes_doc_column_grants.sql` (grants), `src/lib/database.types.ts` |
| T3 db | `src/server/db/{index,schema,values,testing}.ts` |
| T4 DocStore | `src/server/docs/docStore.ts` + `docStore.test.ts` |
| T5 policy, auth | `src/server/policy/notes.ts` + test, `src/server/auth/{index,currentUser.supabase}.ts` |
| T6 route | `src/app/api/notes/[noteId]/doc/route.ts`, `src/server/docs/saveRequest.ts` + test |
| T7 transport, provider | `src/lib/collab/{transport,transport.supabase,CollabProvider,encoding,origins}.ts` + `CollabProvider.test.ts` |
| T8 save loop | `src/lib/collab/{saveDoc,docApi}.ts` + `saveDoc.test.ts`, test doubles in `src/lib/collab/testing.ts` |
| T9 seed | `src/lib/collab/seed.ts` (TipTap side); the race handling, `seedDoc`, is in `saveDoc.ts` so Node tests cover it |
| T10 NoteView | `NoteView.tsx` (provider, save loop, seed, the editor waits for the document, flush on unmount/pagehide/hidden, retry on load error), `PresenceBar.tsx` type, note page selects `yjs_version`. Removed `src/lib/yjs/SupabaseProvider.ts` and the `setContent(body)` fallback; base64 helpers moved out of `src/lib/yjs/utils.ts` |

## Deviations from the plan
- **The migration is split in two (expand, then contract).** 000012 only adds `yjs_version`; it is safe for the code that is live now and must land before the new code (the note page selects it). 000013 revokes the browser's table-level UPDATE; it goes after the new code is live, because the old code writes `yjs_state` from the browser. ADR-003 §7 described one migration.
- **Portable booleans:** SQLite can't bind JS booleans, so writes use `toDbBool` (0/1) and reads use `fromDbBool` (`src/server/db/values.ts`). It was found by the first contract test run.
- **Peer ids:** the provider addresses peers with a random `peerId` (UUID), not `doc.clientID`, because Yjs can regenerate a clientID mid-session.
- **The awareness removal is now actually sent on destroy.** The old provider set its "destroyed" flag first, so peers only dropped a closed tab's cursor after the 30 s timeout.
- **Flush on `visibilitychange` → hidden as well as `pagehide`:** mobile browsers often skip `pagehide`.
- **The route checks `Content-Length`** before reading the body.
- `@tiptap/core` was imported directly but not declared; it is now a dependency (2.27.2 → 2.27.3 patch, one deduplicated copy).

## Tech debt created
- `body` can lag behind `yjs_state` in one case: an unmount flush hits a conflict after the editor is gone, so the retry sends the last Markdown read. The state (the source of truth) is complete, and the next save by anyone fixes `body`.
- Title saves still go from the browser via supabase-js (the `title` column grant). They move with `data-layer`.
- `updated_at` is still set by the Postgres trigger, which `data-layer` moves into the app.
- No ESLint config exists in the repo (`next lint` asks to create one). Lint wasn't run.
- `better-sqlite3` is reachable through a dynamic import, so Vercel's output tracing may include it in the route bundle even though production uses Postgres.
- Tabs on the old code and tabs on the new code don't see each other's live edits: the broadcast event name changed from `yjs-update` to `collab`. Their saves still merge once 000013 forces everyone onto the route.
