import 'server-only'
import type { TimelineItem } from '@/lib/data/types'
import { excerpt } from '@/lib/utils'
import { fromDbBool, toDbBool, toDbTime } from '@/server/db/values'
import { POSITION_STEP } from './board'
import { requireVisibleNote, requireVisibleNotes } from './notes'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne, parseOrder, seesRestricted } from './shared'

// The timeline (DL-T12): notes in order by timeline_position. As on the
// board, the server numbers positions and every write names the workspace
// and sets updated_at.

type Reader = WorkspaceReader | WorkspaceWriter

/** The visible notes on the timeline, in order, with their tags. */
export async function read(w: Reader): Promise<TimelineItem[]> {
  const hidden = !seesRestricted(w)
  let notes = w.db
    .selectFrom('notes')
    .select(['id', 'title', 'body', 'restricted', 'timeline_position'])
    .where('workspace_id', '=', w.workspaceId)
    .where('deleted_at', 'is', null)
    .where('timeline_position', 'is not', null)
  if (hidden) notes = notes.where('restricted', '=', toDbBool(false))
  let tags = w.db
    .selectFrom('tags as g')
    .innerJoin('notes as n', 'n.id', 'g.note_id')
    .select(['g.note_id', 'g.name'])
    .where('n.workspace_id', '=', w.workspaceId)
    .where('n.deleted_at', 'is', null)
    .where('n.timeline_position', 'is not', null)
  if (hidden) tags = tags.where('n.restricted', '=', toDbBool(false))
  const [rows, tagRows] = await Promise.all([
    notes.orderBy('timeline_position').orderBy('id').execute(),
    tags.orderBy('g.name').execute(),
  ])
  const tagsOf = new Map<string, string[]>()
  for (const t of tagRows) tagsOf.set(t.note_id, [...(tagsOf.get(t.note_id) ?? []), t.name])
  return rows.map((n) => ({
    id: n.id,
    title: n.title,
    excerpt: excerpt(n.body),
    restricted: fromDbBool(n.restricted),
    timeline_position: Number(n.timeline_position),
    tags: tagsOf.get(n.id) ?? [],
  }))
}

/**
 * Puts a note at the end of the timeline, after every note on it, hidden
 * ones included. A note already on it stays where it is.
 */
export async function add(w: WorkspaceWriter, noteId: string): Promise<void> {
  w.require('timeline.write', { restricted: false })
  const note = await requireVisibleNote(w, noteId)
  w.require('timeline.write', { restricted: note.restricted })
  const current = await w.db.selectFrom('notes').select('timeline_position').where('id', '=', note.id).executeTakeFirstOrThrow()
  if (current.timeline_position !== null) return
  const last = await w.db
    .selectFrom('notes')
    .select((eb) => eb.fn.max('timeline_position').as('top'))
    .where('workspace_id', '=', w.workspaceId)
    .executeTakeFirst()
  const position = last?.top == null ? 0 : Number(last.top) + POSITION_STEP
  expectOne(
    await w.db
      .updateTable('notes')
      .set({ timeline_position: position, updated_at: toDbTime() })
      .where('id', '=', note.id)
      .where('workspace_id', '=', w.workspaceId)
      .executeTakeFirst(),
  )
}

/** Takes a note off the timeline. One that is already off stays off. */
export async function remove(w: WorkspaceWriter, noteId: string): Promise<void> {
  w.require('timeline.write', { restricted: false })
  const note = await requireVisibleNote(w, noteId)
  w.require('timeline.write', { restricted: note.restricted })
  await w.db
    .updateTable('notes')
    .set({ timeline_position: null, updated_at: toDbTime() })
    .where('id', '=', note.id)
    .where('workspace_id', '=', w.workspaceId)
    .where('timeline_position', 'is not', null)
    .execute()
}

/**
 * Numbers the listed notes in order (0, 1000, 2000...). Each must be a
 * visible note on the timeline: a list from a tab that missed another's
 * change fails whole, rather than putting back a note someone took off.
 * Notes left out, such as restricted ones an editor can't see, keep their
 * positions.
 */
export async function reorder(w: WorkspaceWriter, orderedNoteIds: readonly string[]): Promise<void> {
  w.require('timeline.write', { restricted: false })
  const ids = parseOrder(orderedNoteIds)
  const { restricted } = await requireVisibleNotes(w, ids)
  w.require('timeline.write', { restricted })
  const now = toDbTime()
  for (const [i, id] of ids.entries()) {
    expectOne(
      await w.db
        .updateTable('notes')
        .set({ timeline_position: i * POSITION_STEP, updated_at: now })
        .where('id', '=', id)
        .where('workspace_id', '=', w.workspaceId)
        .where('deleted_at', 'is', null)
        .where('timeline_position', 'is not', null)
        .executeTakeFirst(),
    )
  }
}
