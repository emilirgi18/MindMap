import 'server-only'
import { parseId } from '@/lib/data/ids'
import { DEFAULT_NOTE_TITLE, NOTE_TITLE_MAX, parseTitle } from '@/lib/data/names'
import type { NoteContent, TreeNote } from '@/lib/data/types'
import type { Database, Executor } from '@/server/db'
import { fromDbBool, fromDbTime, newId, toDbBool, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import type { Updateable } from 'kysely'
import { requireLiveFolder } from './folders'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne, seesRestricted } from './shared'

// Notes in the sidebar (DL-T10): the tree list and the writes that change a
// note's place or name. The document itself is DocStore's (src/server/docs).
//
// Every query names the scope's workspace and skips the trash. For anyone
// but owners and admins it also adds `restricted = false`, so an editor's
// write to a restricted note matches no row and is NotFound, as if the note
// weren't there. Every write sets `updated_at`.

/** As today: the sidebar shows the 200 most recently edited notes. */
export const TREE_NOTE_LIMIT = 200

/**
 * The notes this actor may see, the one rule every read here uses: in the
 * scope's workspace, outside the trash, and restricted ones only for owners
 * and admins.
 */
function visibleNotes(w: WorkspaceReader | WorkspaceWriter) {
  const query = w.db.selectFrom('notes').where('workspace_id', '=', w.workspaceId).where('deleted_at', 'is', null)
  return seesRestricted(w) ? query : query.where('restricted', '=', toDbBool(false))
}

/** The sidebar's notes: most recently edited first, restricted ones only for owners and admins. */
export async function listTree(w: WorkspaceReader | WorkspaceWriter): Promise<TreeNote[]> {
  const rows = await visibleNotes(w)
    .select(['id', 'title', 'folder_id', 'restricted', 'updated_at'])
    .orderBy('updated_at', 'desc')
    .orderBy('id')
    .limit(TREE_NOTE_LIMIT)
    .execute()
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    folder_id: r.folder_id,
    restricted: fromDbBool(r.restricted),
    updated_at: fromDbTime(r.updated_at),
  }))
}

/**
 * The workspace a note is in, whoever asks, or null for an id that isn't a
 * note. For finding which scope to open: it says nothing about access, so
 * callers open the workspace and check the note before they use the answer.
 */
export async function locateNote(db: Executor, noteId: string): Promise<string | null> {
  const id = parseId(noteId)
  if (id === null) return null
  const row = await db.selectFrom('notes').select('workspace_id').where('id', '=', id).executeTakeFirst()
  return row?.workspace_id ?? null
}

/**
 * The note's id, parsed, and whether it is restricted, when this actor may
 * see it: in this workspace, outside the trash, and unrestricted unless the
 * actor is an owner or admin. NotFound otherwise.
 */
export async function requireVisibleNote(
  w: WorkspaceReader | WorkspaceWriter,
  noteId: string,
): Promise<{ id: string; restricted: boolean }> {
  const id = parseId(noteId)
  if (id === null) throw new NotFound()
  const row = await visibleNotes(w).select(['id', 'restricted']).where('id', '=', id).executeTakeFirst()
  if (!row) throw new NotFound()
  return { id, restricted: fromDbBool(row.restricted) }
}

/**
 * Every note this actor may see, by id, with no limit: for the per-user
 * access check (DL-T30), which compares it with what the old RLS let them read.
 */
export async function listVisible(w: WorkspaceReader | WorkspaceWriter): Promise<{ id: string; restricted: boolean }[]> {
  const rows = await visibleNotes(w).select(['id', 'restricted']).orderBy('id').execute()
  return rows.map((r) => ({ id: r.id, restricted: fromDbBool(r.restricted) }))
}

/** A visible note as its page opens it. NotFound when the member can't see it. */
export async function get(w: WorkspaceReader | WorkspaceWriter, noteId: string): Promise<NoteContent> {
  const { id } = await requireVisibleNote(w, noteId)
  const row = await w.db
    .selectFrom('notes')
    .select(['id', 'title', 'body', 'restricted', 'yjs_state', 'yjs_version'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow()
  return { ...row, restricted: fromDbBool(row.restricted), yjs_version: Number(row.yjs_version) }
}

/**
 * Whether any of these notes is restricted, when this actor may see them
 * all (as requireVisibleNote). NotFound when one isn't visible. The ids are
 * already parsed (parseOrder).
 */
export async function requireVisibleNotes(w: WorkspaceReader | WorkspaceWriter, ids: readonly string[]): Promise<{ restricted: boolean }> {
  if (ids.length === 0) return { restricted: false }
  const rows = await visibleNotes(w).select(['id', 'restricted']).where('id', 'in', [...ids]).execute()
  if (rows.length !== ids.length) throw new NotFound()
  return { restricted: rows.some((r) => fromDbBool(r.restricted)) }
}

function title(value: string): string {
  const parsed = parseTitle(value)
  if (parsed === null) throw new BadRequest(`A title is at most ${NOTE_TITLE_MAX} characters.`)
  return parsed
}

/** A new note, at the top or in a live folder; restricted only for owners and admins. Returns its id. */
export async function create(
  w: WorkspaceWriter,
  input: { title?: string; folderId?: string | null; restricted?: boolean } = {},
): Promise<string> {
  const restricted = input.restricted === true
  w.require('note.create', { restricted })
  if (restricted) w.require('note.restrict')
  const text = title(input.title ?? DEFAULT_NOTE_TITLE)
  const folderId = input.folderId == null ? null : await requireLiveFolder(w, input.folderId)
  const id = newId()
  const now = toDbTime()
  await w.db
    .insertInto('notes')
    .values({
      id,
      workspace_id: w.workspaceId,
      user_id: w.actor.userId,
      title: text,
      body: '',
      restricted: toDbBool(restricted),
      yjs_state: null,
      folder_id: folderId,
      created_at: now,
      updated_at: now,
    })
    .execute()
  return id
}

/** One note outside the trash, in this workspace, that this actor may see: set these columns and `updated_at`. NotFound otherwise. */
async function update(w: WorkspaceWriter, noteId: string, set: Updateable<Database['notes']>): Promise<void> {
  const id = parseId(noteId)
  if (id === null) throw new NotFound()
  let query = w.db
    .updateTable('notes')
    .set({ ...set, updated_at: toDbTime() })
    .where('id', '=', id)
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
  if (!seesRestricted(w)) query = query.where('restricted', '=', toDbBool(false))
  expectOne(await query.executeTakeFirst())
}

// note.edit and note.delete are checked on an unrestricted note first, which
// refuses viewers; the restricted case is the SQL condition in update().

export async function rename(w: WorkspaceWriter, noteId: string, newTitle: string): Promise<void> {
  w.require('note.edit', { restricted: false })
  await update(w, noteId, { title: title(newTitle) })
}

/** Moves a note to the top (null) or into a live folder of this workspace. */
export async function move(w: WorkspaceWriter, noteId: string, folderId: string | null): Promise<void> {
  w.require('note.edit', { restricted: false })
  const folder = folderId === null ? null : await requireLiveFolder(w, folderId)
  await update(w, noteId, { folder_id: folder })
}

/** Marks a note restricted or not: owners and admins only. */
export async function setRestricted(w: WorkspaceWriter, noteId: string, restricted: boolean): Promise<void> {
  w.require('note.restrict')
  await update(w, noteId, { restricted: toDbBool(restricted) })
}

/** Puts the note in the trash: `deleted_at` is set, and every read skips it. */
export async function softDelete(w: WorkspaceWriter, noteId: string): Promise<void> {
  w.require('note.delete', { restricted: false })
  await update(w, noteId, { deleted_at: toDbTime() })
}
