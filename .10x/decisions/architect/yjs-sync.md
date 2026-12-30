# Architect: yjs-sync (2026-12-30)
ADR: `.10x/adrs/003-yjs-sync-portable.md`. Spec §9, §11.

## Components and boundaries
| Unit | Side | Does | Depends on |
|---|---|---|---|
| `src/lib/collab/transport.ts` | browser | the `CollabTransport` interface and message type | nothing |
| `src/lib/collab/transport.supabase.ts` | browser | private broadcast channel `collab:<noteId>`, event `collab` | supabase-js |
| `src/lib/collab/CollabProvider.ts` | browser | the catch-up exchange, update and awareness relay, origins | yjs, y-protocols, the transport |
| `src/lib/collab/saveDoc.ts` | browser | the save loop: debounce, version check, merge on conflict, flush | `fetch`, yjs |
| `src/lib/collab/seed.ts` | browser | legacy Markdown → a Yjs seed update | @tiptap/core, y-prosemirror |
| `src/app/api/notes/[noteId]/doc/route.ts` | server | `PUT`: validate, find the user, authorize, save or seed | auth, policy, `DocStore` |
| `src/server/auth/currentUser.supabase.ts` | server | the session → `{ id }` (the first piece of `AuthPort`) | @supabase/ssr |
| `src/server/policy/notes.ts` | server | the pure `canEditNote(facts)` and the `loadNoteAccess(db, userId, noteId)` loader | Kysely |
| `src/server/docs/docStore.ts` | server | the `DocStore` interface and the version-checked Kysely implementation | Kysely |
| `src/server/db/` | server | Kysely types for the tables used and the dialect factory from env | kysely, pg, better-sqlite3 |

## Data flow
1. The page renders the note with `yjs_state` and `yjs_version`. `NoteView` builds a `Y.Doc` from the state.
2. For a legacy note (no state, a `body`): build the seed off-screen, `PUT seed`. If it wins, apply the seed. If it loses, apply the 409's state. Then go on.
3. Create the provider. When it connects, it sends `sync-step-1`; peers reply with `sync-step-2`, and also with their own `sync-step-1` (as a reply), which gets answered. Then the editor is shown.
4. Local edits are broadcast as `update`, mark the document dirty, and wait 2 s. The save loop runs `PUT { state, body, expectedVersion }`.
   - On 200, it stores the returned version.
   - On 409, it applies the stored state, works out the body again, and retries (up to 3 times).
5. On unmount it flushes. On `pagehide` it sends with `keepalive` when the payload is at most 60 KB.

## Failure modes
- **A dropped broadcast or a disconnect:** the next connect runs the catch-up again.
- **A catch-up message over the payload limit:** dropped. The snapshot and later saves still converge, and the edit shows up later.
- **3 conflicts in a row:** the status shows "Unsaved", and the next edit or flush tries again.
- **Network down while seeding:** an error banner and no editor (no half-seeded state).
- **Not allowed, or the note is gone:** 404, and the editor reads "Unsaved". This doesn't happen in normal use, because anyone who can read a note today can edit it.
- **A database error in the route:** 500, and the client treats it as unsaved and retries later.
- **The viewer role (arrives in `data-layer`):** a viewer opening a legacy note can't seed. Decided in `data-layer`: either the server seeds or the note renders read-only from `body`.
