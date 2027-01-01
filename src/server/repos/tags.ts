import 'server-only'
import { parseId } from '@/lib/data/ids'
import { parseTag, TAG_NAME_MAX } from '@/lib/data/names'
import type { NoteTag } from '@/lib/data/types'
import { newId, toDbBool } from '@/server/db/values'
import { insertIgnore } from '@/server/db/sql'
import { BadRequest } from '@/server/errors'
import { requireVisibleNote, TREE_NOTE_LIMIT } from './notes'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { seesRestricted } from './shared'

// Tags (DL-T11). Tags are read through visible notes only: in this
// workspace, outside the trash, and unrestricted unless the actor is an
// owner or admin. Names are stored trimmed and in lower case (parseTag).

/** At most this many names in one change: the tag field sends one or two at a time. */
export const TAG_CHANGE_MAX = 50

type Reader = WorkspaceReader | WorkspaceWriter

/** The note's tags, sorted. NotFound when the note isn't visible. */
export async function forNote(w: Reader, noteId: string): Promise<string[]> {
  const { id } = await requireVisibleNote(w, noteId)
  const rows = await w.db.selectFrom('tags').select('name').where('note_id', '=', id).orderBy('name').execute()
  return rows.map((r) => r.name)
}

/**
 * The tags of these notes, for the sidebar and the search palette: only
 * notes that are visible. Ids that aren't UUIDs, aren't visible or aren't in
 * this workspace are left out. At most TREE_NOTE_LIMIT ids.
 */
export async function forNotes(w: Reader, noteIds: readonly string[]): Promise<NoteTag[]> {
  if (noteIds.length > TREE_NOTE_LIMIT) throw new BadRequest(`At most ${TREE_NOTE_LIMIT} notes at a time.`)
  const ids = [...new Set(noteIds.map(parseId).filter((id): id is string => id !== null))]
  if (ids.length === 0) return []
  let query = w.db
    .selectFrom('tags as g')
    .innerJoin('notes as n', 'n.id', 'g.note_id')
    .select(['g.note_id', 'g.name'])
    .where('g.note_id', 'in', ids)
    .where('n.workspace_id', '=', w.workspaceId)
    .where('n.deleted_at', 'is', null)
  if (!seesRestricted(w)) query = query.where('n.restricted', '=', toDbBool(false))
  return query.orderBy('g.note_id').orderBy('g.name').execute()
}

/** Every tag name on the workspace's visible notes, once each, sorted: the suggestions as you type. */
export async function workspaceNames(w: Reader): Promise<string[]> {
  let query = w.db
    .selectFrom('tags as g')
    .innerJoin('notes as n', 'n.id', 'g.note_id')
    .select('g.name')
    .distinct()
    .where('n.workspace_id', '=', w.workspaceId)
    .where('n.deleted_at', 'is', null)
  if (!seesRestricted(w)) query = query.where('n.restricted', '=', toDbBool(false))
  const rows = await query.orderBy('g.name').execute()
  return rows.map((r) => r.name)
}

function names(values: readonly string[] | undefined): string[] {
  const list = values ?? []
  if (list.length > TAG_CHANGE_MAX) throw new BadRequest(`At most ${TAG_CHANGE_MAX} tags at a time.`)
  return [
    ...new Set(
      list.map((value) => {
        const name = parseTag(value)
        if (name === null) throw new BadRequest(`A tag is 1 to ${TAG_NAME_MAX} characters.`)
        return name
      }),
    ),
  ]
}

/**
 * Adds and removes tags on one note, and returns its tags afterwards.
 * Changes merge, as today: a tab that didn't see another's new tag doesn't
 * remove it. Adding a tag the note has, or removing one it hasn't, changes
 * nothing. A name in both lists is removed.
 */
export async function change(
  w: WorkspaceWriter,
  noteId: string,
  input: { add?: readonly string[]; remove?: readonly string[] },
): Promise<string[]> {
  w.require('tag.write', { restricted: false })
  const add = names(input.add)
  const remove = names(input.remove)
  const note = await requireVisibleNote(w, noteId)
  w.require('tag.write', { restricted: note.restricted })
  const adding = add.filter((name) => !remove.includes(name))
  if (adding.length > 0) {
    await insertIgnore(
      w.db,
      'tags',
      adding.map((name) => ({ id: newId(), note_id: note.id, name })),
      ['note_id', 'name'],
    )
  }
  if (remove.length > 0) await w.db.deleteFrom('tags').where('note_id', '=', note.id).where('name', 'in', remove).execute()
  return forNote(w, note.id)
}
