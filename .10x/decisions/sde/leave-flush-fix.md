# SDE: leave-flush-fix (2026-12-31)
ADR-006, accepted. Branch `leave-flush-fix`, stacked on `editor-deps`.

## What was built
- `src/server/docs/mergeDocs.ts`: `coversStored(incoming, stored)` (apply both to a fresh `Y.Doc` and watch for an `update` event; pending structs count as not covering) and `mergeStates(a, b)`. No `server-only`, so the client's test double uses it too.
- `src/server/docs/saveWithMerge.ts`: the save rules of ADR-006 over the unchanged `DocStore`:
  - A stale save that covers the stored document lands on the stored version.
  - A stale leaving save that doesn't cover it stores the merge and returns it.
  - Any other stale save gets the conflict back.
  - Races retry up to 3 times, then answer 409.
- The route (`api/notes/[noteId]/doc`) saves through it; the reply carries `state` only after a leaving merge. `parseDocSaveRequest` accepts an optional boolean `leaving` (ignored for seeds).
- Client:
  - `putDoc` sends `leaving` and passes back a returned `state`.
  - `createDocSaver.flush({ leaving: true })` replaces `flush({ keepalive: true })`; `NoteView` calls it on `pagehide` and on hiding.
  - The first attempt of a leaving save goes out as a keepalive request with `leaving: true`.
  - A returned merged document is applied with the `STORE` origin, and the saver saves again soon, so the stored body catches up if the page stays open.
  - Leaving while a save is in flight sends one extra keepalive leaving request with the whole document, except when the running save is itself a leaving save and nothing was typed since. Leaving fires `visibilitychange` and then `pagehide`, so without that exception every leave sent two requests; the first browser run showed it as a double version bump.
- `FakeDocServer` (`src/lib/collab/testing.ts`) now answers saves with `saveWithMerge` over an in-memory store, so the client tests run the server's real rules. Added `otherClientSaves(text)`.

## Tests
93 (was 71):
- `mergeDocs.test.ts` (7): covers and merge, including deletions and an update missing its history.
- `saveWithMerge.test.ts` (8): against the SQLite `DocStore`, including the R1-T6 case, two saves from one tab in both orders, and races.
- `saveRequest`: the `leaving` flag.
- `saveDoc.test.ts`: a stale tab saves in one request; the R1-T6 case with one keepalive request; a server merge applied and the body saved again; a leaving save beside a running one; a double leave sends one request.
- The "three conflicts" test now has the other writer add real text. Bumping only the version is no longer a conflict.
- Mutation checks: forcing `coversStored` to true or to false fails 6 and 4 tests; dropping the extra leaving request or ignoring a returned state each fail their test.
