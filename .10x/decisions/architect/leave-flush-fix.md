# Architect: leave-flush-fix (2026-12-31)
ADR-006 (accepted). Found in platform-upgrade R1-T6 (QA report finding 1). Branch `leave-flush-fix`, stacked on `editor-deps` on top of `platform-upgrade`.

## Design
- **Server, new module `src/server/docs/saveWithMerge.ts`:** `saveWithMerge(store, { noteId, expectedVersion, state, body, leaving })`.
  - Calls `store.save`. On `conflict`, runs `covers(incoming, stored)`.
  - If the incoming document covers the stored one, it saves the incoming state and body on the stored version.
  - If not, and the save is leaving, it saves `merge(stored, incoming)` with the incoming body and returns the merged state.
  - Otherwise it returns the conflict (409) as today. Races retry up to 3 times.
  - `covers` and `merge` are pure Yjs helpers in `src/server/docs/mergeDocs.ts`: apply to a fresh `Y.Doc` and watch for an `update` event.
- **Route:** passes `leaving` through. The reply is `{ version }`, or `{ version, state }` after a leaving merge.
- **Request:** `parseDocSaveRequest` accepts an optional boolean `leaving`; seeds ignore it.
- **Client:**
  - `putDoc` sends `leaving` and returns `state` when the reply has one.
  - `createDocSaver.flush({ keepalive: true })` becomes the leaving save. With no save in flight, it runs the loop with `leaving` on the first attempt. With one in flight, it sends one extra keepalive request with the current document. Either way, a returned `state` is applied with the `STORE` origin before the version is taken (the loop) or not taken at all (the extra request).
- **Unchanged:** the `DocStore` interface and SQL, seeds, the 409 path for ordinary saves, the realtime relay.

## Failure modes
- A wrong covers check would drop stored edits. It uses Yjs apply-and-observe, so inserts and deletions both count; the tests cover both.
- Merged leaving saves can leave `body` behind the document until the next save. Accepted (ADR-006).
