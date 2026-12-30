-- yjs-sync (ADR-003), step 2 of 2 (contract): browsers may no longer write
-- a note's document state directly.
--
-- Until now any member could `update notes set yjs_state = …` with the anon
-- key (a table-level UPDATE grant plus RLS), which skips the version check.
-- Table-level UPDATE is revoked and granted again only for the columns the
-- app updates from the browser and from server actions (checked against
-- every `.update(` on notes in src/). The service role (soft delete) and the
-- table owner (the doc route's direct connection) are unaffected.
--
-- Apply only after the code that saves through /api/notes/[noteId]/doc is
-- live: the previous version writes yjs_state from the browser, and its saves
-- fail with "permission denied" once this runs. Tabs still open on the old
-- version need a reload.
--
-- Undo: grant update on table public.notes to authenticated;

revoke update on table public.notes from anon, authenticated;
grant update (
  title,
  dm_only,
  folder_id,
  kanban_column_id,
  kanban_position,
  timeline_position
) on table public.notes to authenticated;
