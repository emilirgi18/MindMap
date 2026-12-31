# Security: leave-flush-fix (2026-12-31)
ADR-006. No blockers.

- **Access is unchanged.** The route still checks the session (401), then `loadNoteAccess` + `canEditNote` (404), then that the state loads, before `saveWithMerge` runs. A merge can only happen for someone who could already save the note.
- **`leaving` is set by the client.** An editor can mark any save as leaving and skip the 409. The server then stores a lossless Yjs merge, so nothing anyone else saved is removed. The body is the leaving client's until the next save, so search and previews can lag behind the document briefly (accepted in ADR-006). An editor could already store any body, so this adds no capability.
- **Size and cost.** The incoming request is still capped (413). A merged state is at most the stored document plus the incoming one. The covers check decodes both states, at most 3 rounds per request: the same order of work as the existing loadability check.
- **Valid state.** The incoming state passes `isLoadableYjsUpdate`; a merge is produced by Yjs from the stored state and that one.
- **One extra request per leave** while a save is in flight, as a keepalive request. Same route and checks.
