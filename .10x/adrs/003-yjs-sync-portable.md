# ADR-003: Yjs sync: catch-up on connect and saves that can't overwrite each other, on the portable data layer

**Status:** Accepted (design approved by the user in chat, 2026-12-30)
**Date:** 2026-12-30
**Feature:** yjs-sync (sub-project 1 of `general-notes`)
**Author:** 10x-Team (Architect + Staff Engineer)

## Context
Discovery review item 6. Today:
- A client only receives Yjs updates broadcast after it subscribes, plus the snapshot that was in the database when the page rendered. There is no catch-up when it connects or reconnects.
- Every client, including one that only received remote edits, writes the full `yjs_state` from the browser every 2 s. The last writer wins, so a stale client erases other people's edits.
- For a legacy note (Markdown `body`, no `yjs_state`), every client runs `setContent(body)`. Two clients opening it together double the content.
- Edits made in the last 2 s before leaving the page are never saved.
- Any member can `UPDATE notes SET yjs_state = …` from the browser (table-level grant plus RLS).

Constraints:
- The database must be engine-agnostic (spec §11): Kysely, app-only authorization, and no browser database access for new code.
- Supabase hosts everything today, and dev is prod.
- The app stays on Next 14 for this sub-project; the platform upgrade is sub-project 2.

## Decision
1. **A transport interface.** `CollabTransport` (`src/lib/collab/transport.ts`) exposes `connect({ onMessage, onStatus })`, `send(message)` and `destroy()`.
   - Messages are `{ type: 'sync-step-1' | 'sync-step-2' | 'update' | 'awareness', from: clientId, to?: clientId, reply?: boolean, data: base64 }`.
   - The first adapter, `transport.supabase.ts`, uses the existing private broadcast channel `collab:<noteId>` with one event, `collab`. The channel's access rules (ADR-001) don't change.
2. **A provider with catch-up.** `CollabProvider` (`src/lib/collab/CollabProvider.ts`) replaces `SupabaseProvider`.
   - On every `connected` status (first join and every rejoin), it sends `sync-step-1` with `Y.encodeStateVector(doc)`.
   - When a peer receives a `sync-step-1` addressed to everyone or to itself, it replies `sync-step-2` to the sender with `Y.encodeStateAsUpdate(doc, theirVector)`. If the message was not itself a reply, it also sends its own `sync-step-1` back (`reply: true`) and re-sends its awareness.
   - Replies are addressed with `to`, and a reply never triggers another reply, so the exchange always ends.
   - Local updates and awareness are broadcast as today. Updates applied with the `REMOTE` or `STORE` origins are never re-broadcast.
3. **Version-checked persistence behind `DocStore`.** `src/server/docs/docStore.ts` defines `load`, `save(noteId, expectedVersion, state, body)` and `seed(noteId, state, body)`, implemented on Kysely.
   - `save` runs `UPDATE notes SET yjs_state = ?, body = ?, yjs_version = yjs_version + 1 WHERE id = ? AND yjs_version = ? AND deleted_at IS NULL`. Success is exactly one updated row.
   - `seed` adds `AND yjs_state IS NULL` and always expects version 0.
   - No `RETURNING` is needed. Because the version always changes, the row always changes, which keeps MySQL's affected-rows count correct.
4. **A server route as the only writer.** `PUT /api/notes/[noteId]/doc` takes `{ state, body, expectedVersion, seed? }`.
   - It finds the user with `getCurrentUser()` (`src/server/auth/currentUser.supabase.ts`) and checks `canEditNote` (`src/server/policy/notes.ts`).
   - The rule mirrors the notes RLS: the user is approved, is a member, the note is not deleted, and the note is not `dm_only` unless the user's role is owner or dm.
   - Answers:
     - `200 { version }` when the save lands
     - `409 { state, version }` on a version conflict
     - `401` when not signed in
     - `404` when the note isn't found or the user isn't allowed (the note's existence isn't revealed)
     - `400` or `413` for a bad or oversized body; the limit is 8 MB of base64 and 2 MB of Markdown
   - Kysely connects through a server-only `DATABASE_URL` (`src/server/db`, dialect from `DATABASE_DIALECT`, `postgres` by default; `sqlite` is supported and tested; MySQL lands with the `data-layer` CI). An optional `DATABASE_CA_CERT` enables verified TLS.
5. **A client save loop.** `src/lib/collab/saveDoc.ts`.
   - Only local-origin updates mark the document dirty, then wait 2 s.
   - Up to 3 attempts. On a 409, the client applies the stored state with the `STORE` origin, works out the Markdown again from the merged document, and retries with the returned version.
   - It flushes when the editor unmounts. On `pagehide` it sends with `keepalive` when the payload is at most 60 KB.
6. **Legacy notes are converted once.** `src/lib/collab/seed.ts` builds the seed update off-screen: a headless TipTap editor with the same extensions produces the JSON, then `prosemirrorJSONToYDoc(schema, json, 'default')` builds the document.
   - The route's `seed: true` calls `DocStore.seed`. The winner applies its seed, and a loser applies the stored state from the 409.
   - The editor isn't shown until the document is ready, and the `setContent(note.body)` fallback is removed.
7. **Schema.** Migration `20240101000012_notes_yjs_version.sql`:
   - Adds `notes.yjs_version integer not null default 0`.
   - Revokes table-level `UPDATE` on `notes` from `anon` and `authenticated`, then grants `UPDATE (title, dm_only, folder_id, kanban_column_id, kanban_position, timeline_position)` to `authenticated`. Those are the only columns the browser and server actions update; this was checked against every `.update(` call.
   - After this, `yjs_state`, `body` and `yjs_version` can only be written through the route, or by the service role.
8. **Tests.** Vitest covers:
   - catch-up between providers over an in-memory transport hub
   - the save loop against an in-memory version-checked store, with two clients and no lost edits
   - `KyselyDocStore` contract tests on SQLite (`better-sqlite3`)
   - the `canEditNote` rule matrix

## Alternatives considered
| Alternative | Pros | Cons | Why not |
|---|---|---|---|
| A socket server that holds the document (y-websocket or Hocuspocus) | Standard; the server owns the merge | Needs a socket host (Vercel can't hold sockets); new infrastructure | It can become a `CollabTransport` adapter later without changing the store |
| An append-only update table with compaction | No conflicts and no retries | Many rows; a compaction job; reads merge N rows | Version-checked saves give the same no-loss guarantee with one row, which is enough for small groups |
| Merge on the server (`Y.mergeUpdates(stored, incoming)`) | One round trip | The Markdown `body` can only be produced from the merged document in the editor's schema, so the server's merge would leave `body` stale | `body` feeds excerpts, search and the board |
| Version-checked writes from the browser via supabase-js (`.eq('yjs_version', v)`) | No new route | Supabase-only, and the browser keeps touching the database | Breaks spec §11 |
| Seeding with a fixed Yjs client id, so seeds from different clients line up | No race to resolve | Relies on byte-identical operations across code versions | Brittle |

## Consequences
### Positive
- No lost edits: a save either lands on the version it saw, or merges first and retries. Merging is lossless.
- Reconnects catch up. Legacy notes can't double. The last 2 s of edits are flushed when the page closes.
- The first portable slice is in place: Kysely, `DocStore`, a policy rule, `CollabTransport`, and the first tests.
- Browser writes of document state are closed off at the database.

### Negative
- A save takes two round trips when someone else saved in between.
- Saves take an extra hop through the server route.
- There is a new server secret (`DATABASE_URL`).

### Risks
- **Large catch-up messages.** A `sync-step-2` larger than Supabase Realtime's broadcast payload limit is dropped. The joiner still has the database snapshot, and saves still merge, so nothing is lost; the edit just shows up later. Mitigation if it happens: split messages into chunks.
- **Open tabs during the deploy.** Tabs running the old code get "permission denied" on save until they reload, because of the column grant. Peers still receive their edits by broadcast.
- **The route bypasses RLS.** `DATABASE_URL` connects as the table owner, so `canEditNote` is the only guard on this route. Mitigation: tests on the rule, and it denies by default.
- **The drifted live database.** The migration only adds a column and changes grants. Check `\dp public.notes` after applying it.

## Dependencies
- Spec `.10x/specs/2026-12-30-general-notes-direction.md` §9 and §11.
- Constrains `data-layer`, which adopts `DocStore`, the policy module's shape, the `*.supabase.ts` adapter naming, and the `src/server/db` factory. `updated_at` is still set by the Postgres trigger until `data-layer` moves it into the app. Title saves still go from the browser until `data-layer`.
