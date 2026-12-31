# ADR-006: A save on an old version is accepted when it already has everything, and a leaving save is merged on the server

**Status:** Accepted (user, 2026-12-31: "Yes, implement both", in reply to "Accept ADR-006 and ADR-007, and implement both?")
**Date:** 2026-12-31
**Feature:** leave-flush-fix (amends ADR-003 §5)
**Author:** 10x-Team (Architect + SDE + QA)

## Context
- ADR-003 made saves version-checked. The client sends its whole Yjs document (`state`) and the Markdown rendered from it (`body`) with the version it last saw. On a mismatch the server answers 409 with the stored document, and the client merges it and saves again.
- R1-T6 found an edit loss (QA report `2026-12-31-platform-upgrade-r1-qa-report.md`, finding 1). Tab B saves. Tab A, which already has B's edit through the live relay but still holds the old version, types and leaves within 2 s. A's leave-page save gets 409, and the merge-and-retry is an ordinary request that runs after the page has gone. A's edit then lives only in B's memory, and B saves it only if B edits again. Reproduced twice.
- A second gap with the same result: if the page is left while a save is already in flight, `flush()` returns that save's promise and sends no keepalive request at all (`saveDoc.ts`, `if (running) return running`). Whatever was typed after that save started is lost.
- In the failing case the 409 is pure bookkeeping. A's document already contains everything stored; only A's version number is behind. This is also true of most 409s in ordinary two-tab editing, since the relay is faster than the 2 s save delay.
- `body` is rendered by the client (`tiptap-markdown`). The server can't render it without running TipTap in Node.

## Decision
1. **A save that covers the stored document is accepted on any version.** On a mismatch the server loads the stored document and checks whether it adds anything to the incoming one: apply the incoming state to an empty `Y.Doc`, then apply the stored state and see whether anything changed. If nothing did, the incoming `state` and `body` are written on the stored version, still version-checked, and the reply is the usual `200 { version }`. A race with another save repeats the check, up to 3 times, then answers 409 as today.
2. **A leaving save is never refused.** The leave-page save carries `leaving: true`. If it doesn't cover the stored document, the server writes the merge of both states, with the incoming `body`, and replies `200 { version, state }`, where `state` is the merged document. A page that is still alive (hidden, not closed) applies that state before taking the version, so it never saves less than what's stored. In this rare case `body` can miss the other side's newest text until the next save.
3. **Ordinary saves that don't cover the stored document still get 409**, and the client merges and retries as today. That keeps `body` right, because the client renders it after merging.
4. **The client sends the leave-page save even while another save is in flight.** It sends a single keepalive request with the current document and `leaving: true`. If a reply comes back, it applies any returned `state` and leaves the version to the save loop. With decision 1 in place, two saves in flight from one tab can't lose anything: whichever lands second either covers the first or is merged.

The request gains one optional field, `leaving` (boolean). The reply gains `state` only on a leaving merge.

## Alternatives Considered
| Alternative | Pros | Cons | Why Not |
|---|---|---|---|
| Clients learn the saved version through the relay | No server change | The relay carries edits as they happen, before a save has a version. Needs a separate "saved at version N" broadcast, and a missed broadcast leaves the bug in place | Narrows the gap; doesn't close it |
| Always merge on the server; drop 409 | One round trip; simplest client | `body` would go stale after every concurrent merge, unless the server renders Markdown, which means TipTap and `tiptap-markdown` in Node and a second renderer to keep identical | The cost lands on every save to fix a rare case |
| `navigator.sendBeacon` for the leave-page save | Survives unload | Same 409 problem, and its reply can't be read | Doesn't address the cause |
| Leave it; a peer saves the edit later | Nothing to build | The edit is lost whenever the peer closes without editing | Breaks ADR-003's promise that no edit is lost |

## Consequences

### Positive
- The reproduced loss and the in-flight gap are both closed: a leaving save always lands with everything the leaving tab had.
- Fewer 409 round trips in ordinary two-tab editing, because a tab that got the other tab's edits through the relay no longer needs a second request.
- Backward compatible both ways. Old tabs still open during the deploy don't send `leaving`, still benefit from decision 1, and never get a reply shape they don't know. No migration.

### Negative
- The server decodes Yjs documents on version mismatches: two applies per check, bounded by the 8 MB state limit. Matching saves cost the same as today.
- After a leaving merge, `body` (search, previews, links) can lag the document until the next save of that note.
- `leaving: true` can be sent by any client to force merges instead of 409s. The worst outcome is a stale `body`; access rules are unchanged and nothing is lost.

### Risks
- **Wrong "covers" check → lost edits.** Covered by tests: stored edits missing from the incoming state, stored deletions missing, and the incoming state lacking the stored document entirely. The check uses Yjs's own apply-and-observe, not a hand-written state-vector comparison, so deletions count too.
- **Two saves from one tab racing** (decision 4). Tested with the SQLite `DocStore`: in either order, the stored document ends with everything.

## Dependencies
- ADR-003 (save protocol, `DocStore`). The `DocStore` interface doesn't change; the merge logic is a new server module, `src/server/docs/saveWithMerge.ts`, that uses `load` and `save`.
- Yjs on the server: already used by `validateState.ts`, and already a server external since R1-T3.
- Constrains `data-layer`: whatever replaces Supabase keeps the same save semantics.

## Testing
- Unit tests for the covers check and the merge (edits, deletions, an empty stored document).
- `saveWithMerge` against the SQLite `DocStore`: a covering stale save lands; a non-covering ordinary stale save gets 409 with the stored document; a non-covering leaving save stores the merge and returns it; races are retried and then give up with 409.
- `saveRequest`: `leaving` must be a boolean when present.
- `saveDoc`: the leave-page flush sends `leaving: true`, sends even while a save runs, and applies a returned `state`.
- Manual, production build, two tabs on the Ideas test note: the R1-T6 reproduction (B saves; A types and leaves within 2 s) stores A's edit. Then leaving while a save is in flight.
