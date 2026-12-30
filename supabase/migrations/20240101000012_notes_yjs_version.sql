-- yjs-sync (ADR-003), step 1 of 2 (expand): version-checked document saves.
--
-- notes.yjs_version counts saves of yjs_state. The server route
-- PUT /api/notes/[noteId]/doc writes yjs_state and body only where
-- yjs_version still matches what the client last saw, and bumps it, so a
-- stale client can no longer overwrite newer edits.
--
-- Safe to apply while the previous app version is live: it never reads or
-- writes this column. Apply before deploying the code that selects it.
-- Step 2 (20240101000013) closes browser writes once the new code is live.
--
-- Portable on purpose: a plain integer column with a default.

alter table public.notes
  add column if not exists yjs_version integer not null default 0;

comment on column public.notes.yjs_version is
  'Number of saved document versions. Saves through the doc route require the expected version and increment it.';
