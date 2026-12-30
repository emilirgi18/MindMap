# Senior Engineer: yjs-sync approach (2026-12-30)

## Per task
- **T3 db factory:**
  - `getDb()` reads `DATABASE_DIALECT` (default `postgres`) and `DATABASE_URL`.
  - Postgres: `new Pool({ connectionString, max: 3, idleTimeoutMillis: 10_000, ssl })`, with `ssl = { ca, rejectUnauthorized: true }` when `DATABASE_CA_CERT` is set. The Supabase transaction pooler is fine, because `pg` uses unnamed statements.
  - SQLite: `new Database(url.replace(/^file:/, ''))`.
  - It's cached on `globalThis` so dev hot reloads don't leak pools.
- **T4 DocStore:**
  - `numUpdatedRows` is a `bigint`, so compare it with `1n`.
  - On a miss, `load()` tells "not found or deleted" (→ null) apart from "conflict" (→ the current state).
  - Tests build the `notes` table with Kysely's schema builder on `:memory:`, so the same fixture runs on Postgres and MySQL later in CI.
- **T5 policy:**
  - The pure rule is `canEditNote({ approved, role, restricted, deleted })`: true when approved, a member (role not null), not deleted, and either not restricted or the role is owner or dm.
  - `loadNoteAccess` is one join: `notes` left-joined to `workspace_members` (for this user), plus `profiles.approved`.
- **T6 route:**
  - `export const dynamic = 'force-dynamic'`. Parse JSON inside try/catch.
  - Check the types: `state` a string, `body` a string, `expectedVersion` an integer ≥ 0, `seed` a boolean or absent. Check the sizes.
  - A not-allowed user gets 404, so the note's existence isn't revealed.
- **T7 provider:**
  - Messages carry `from: doc.clientID`, ignore `to` unless it's `doc.clientID`, and ignore their own `from`.
  - Awareness: on any received `sync-step-1` that isn't a reply, re-send the local awareness state.
  - Keep the public surface `NoteView` already uses: `awareness`, `setUser`, `destroy`, plus `doc`.
- **T8 save loop:**
  - `createDocSaver({ noteId, doc, getBody, initialVersion, fetchImpl, onStatus })` returns `{ markDirty, flush, destroy }`.
  - Only one save runs at a time. A request made while a save is running sets a "run again" flag.
  - The `body` is read after applying a 409 state, once a microtask has passed (y-prosemirror updates the view in a transaction observer).
- **T9 seed:**
  - `new Editor({ extensions: [StarterKit.configure({ history: false }), Markdown, Image, Wikilink], content: body })`, then `prosemirrorJSONToYDoc(editor.schema, editor.getJSON(), 'default')`, `Y.encodeStateAsUpdate`, and `editor.destroy()`.
  - It runs in the browser only, inside the effect.
- **T10 NoteView:**
  - The async setup effect has a cancellation flag. While `collab` is null, it renders a skeleton, not an editable editor.
  - The `onUpdate` dirty check reads the transaction origin.
  - The title flow is unchanged (still supabase-js; it moves in `data-layer`).

## Tricky parts
- Two seeds racing: the server's `seed` version check decides. A losing client must not apply its own seed before the answer arrives.
- Avoid save loops: applying a 409 state uses the `STORE` origin, so it never marks the document dirty.
- StrictMode double mount in dev: the effect pairs creation and destroy (as today), and the save loop's `destroy()` cancels its timers.
