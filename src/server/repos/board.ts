import 'server-only'
import { parseId } from '@/lib/data/ids'
import { COLUMN_NAME_MAX, parseName } from '@/lib/data/names'
import type { Board, BoardCard, BoardColumn, NotePlacement } from '@/lib/data/types'
import { excerpt } from '@/lib/utils'
import { fromDbBool, newId, toDbBool, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import { requireVisibleNote, requireVisibleNotes } from './notes'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne, parseOrder, seesRestricted } from './shared'

// The board (DL-T12). Ports the S-R2-1 fixes from the old src/lib/actions/kanban.ts:
// every column is checked against the scope's workspace, and every update
// names it. Positions are numbered by the server (0, 1000, 2000...), as the
// screens do today, so no position comes from a request. Writes to notes set
// updated_at, as the old database trigger did on every note update.

/** Today's spacing between positions. */
export const POSITION_STEP = 1000

type Reader = WorkspaceReader | WorkspaceWriter

/** The workspace's columns in order. */
async function columnsOf(w: Reader): Promise<BoardColumn[]> {
  const rows = await w.db
    .selectFrom('kanban_columns')
    .select(['id', 'name', 'position', 'color'])
    .where('workspace_id', '=', w.workspaceId)
    .orderBy('position')
    .orderBy('created_at')
    .orderBy('id')
    .execute()
  return rows.map((c) => ({ id: c.id, name: c.name, position: Number(c.position), color: c.color }))
}

/** The columns in order, and the visible notes on them with their tags. */
export async function read(w: Reader): Promise<Board> {
  const hidden = !seesRestricted(w)
  const columns = columnsOf(w)

  // A card's column must be one of this workspace's.
  let cards = w.db
    .selectFrom('notes as n')
    .innerJoin('kanban_columns as c', 'c.id', 'n.kanban_column_id')
    .select(['n.id', 'n.title', 'n.body', 'n.restricted', 'c.id as column_id', 'n.kanban_position'])
    .where('n.workspace_id', '=', w.workspaceId)
    .where('c.workspace_id', '=', w.workspaceId)
    .where('n.deleted_at', 'is', null)
  if (hidden) cards = cards.where('n.restricted', '=', toDbBool(false))
  let tags = w.db
    .selectFrom('tags as g')
    .innerJoin('notes as n', 'n.id', 'g.note_id')
    .select(['g.note_id', 'g.name'])
    .where('n.workspace_id', '=', w.workspaceId)
    .where('n.deleted_at', 'is', null)
    .where('n.kanban_column_id', 'is not', null)
  if (hidden) tags = tags.where('n.restricted', '=', toDbBool(false))

  const [columnList, cardRows, tagRows] = await Promise.all([columns, cards.execute(), tags.orderBy('g.name').execute()])
  const tagsOf = new Map<string, string[]>()
  for (const t of tagRows) tagsOf.set(t.note_id, [...(tagsOf.get(t.note_id) ?? []), t.name])
  const position = (p: number | null) => (p === null ? 0 : Number(p))
  return {
    columns: columnList,
    // Sorted here, not in SQL: engines put NULL positions (older rows) first or
    // last. As the board does today, a NULL counts as 0.
    cards: [...cardRows]
      .sort((a, b) => position(a.kanban_position) - position(b.kanban_position) || (a.id < b.id ? -1 : 1))
      .map(
        (n): BoardCard => ({
          id: n.id,
          title: n.title,
          excerpt: excerpt(n.body),
          restricted: fromDbBool(n.restricted),
          kanban_column_id: n.column_id,
          kanban_position: n.kanban_position === null ? null : Number(n.kanban_position),
          tags: tagsOf.get(n.id) ?? [],
        }),
      ),
  }
}

/**
 * Where a visible note shows besides its own page (its board panel): the
 * columns in order, its column, and whether it is on the timeline. A column
 * of another workspace counts as none, as on the board. NotFound when the
 * note isn't visible.
 */
export async function forNote(w: Reader, noteId: string): Promise<NotePlacement> {
  const { id } = await requireVisibleNote(w, noteId)
  const [columns, row] = await Promise.all([
    columnsOf(w),
    w.db
      .selectFrom('notes as n')
      .leftJoin('kanban_columns as c', (join) => join.onRef('c.id', '=', 'n.kanban_column_id').on('c.workspace_id', '=', w.workspaceId))
      .select(['c.id as column_id', 'n.timeline_position'])
      .where('n.id', '=', id)
      .executeTakeFirstOrThrow(),
  ])
  return { columns, kanban_column_id: row.column_id, on_timeline: row.timeline_position !== null }
}

/** The column's id, parsed, when it is one of this workspace's. NotFound otherwise. */
async function requireColumn(w: WorkspaceWriter, columnId: string): Promise<string> {
  const id = parseId(columnId)
  if (id === null) throw new NotFound()
  const row = await w.db
    .selectFrom('kanban_columns')
    .select('id')
    .where('id', '=', id)
    .where('workspace_id', '=', w.workspaceId)
    .executeTakeFirst()
  if (!row) throw new NotFound()
  return id
}

function columnName(name: string): string {
  const parsed = parseName(name, COLUMN_NAME_MAX)
  if (parsed === null) throw new BadRequest(`A column name is 1 to ${COLUMN_NAME_MAX} characters.`)
  return parsed
}

/** A new column after the last one. Returns its id. */
export async function createColumn(w: WorkspaceWriter, name: string): Promise<string> {
  w.require('board.write')
  const text = columnName(name)
  const last = await w.db
    .selectFrom('kanban_columns')
    .select((eb) => eb.fn.max('position').as('top'))
    .where('workspace_id', '=', w.workspaceId)
    .executeTakeFirst()
  const position = last?.top == null ? 0 : Number(last.top) + POSITION_STEP
  const id = newId()
  await w.db
    .insertInto('kanban_columns')
    .values({ id, workspace_id: w.workspaceId, name: text, position, color: null, created_at: toDbTime() })
    .execute()
  return id
}

export async function renameColumn(w: WorkspaceWriter, columnId: string, name: string): Promise<void> {
  w.require('board.write')
  const text = columnName(name)
  const id = parseId(columnId)
  if (id === null) throw new NotFound()
  expectOne(
    await w.db
      .updateTable('kanban_columns')
      .set({ name: text })
      .where('id', '=', id)
      .where('workspace_id', '=', w.workspaceId)
      .executeTakeFirst(),
  )
}

/**
 * Deletes a column. Its notes leave the board first, this workspace's only,
 * restricted ones included: the column is gone for everyone.
 */
export async function deleteColumn(w: WorkspaceWriter, columnId: string): Promise<void> {
  w.require('board.write')
  const id = parseId(columnId)
  if (id === null) throw new NotFound()
  await w.db
    .updateTable('notes')
    .set({ kanban_column_id: null, kanban_position: null, updated_at: toDbTime() })
    .where('kanban_column_id', '=', id)
    .where('workspace_id', '=', w.workspaceId)
    .execute()
  // NotFound here rolls the step above back too.
  expectOne(await w.db.deleteFrom('kanban_columns').where('id', '=', id).where('workspace_id', '=', w.workspaceId).executeTakeFirst())
}

/**
 * Numbers the listed columns in order. Every id must be one of this
 * workspace's columns; a column left out keeps its position, as today.
 */
export async function reorderColumns(w: WorkspaceWriter, orderedIds: readonly string[]): Promise<void> {
  w.require('board.write')
  const ids = parseOrder(orderedIds)
  for (const [i, id] of ids.entries()) {
    expectOne(
      await w.db
        .updateTable('kanban_columns')
        .set({ position: i * POSITION_STEP })
        .where('id', '=', id)
        .where('workspace_id', '=', w.workspaceId)
        .executeTakeFirst(),
    )
  }
}

/**
 * A drag on the board: the listed cards, in order, fill the column (0,
 * 1000, 2000...). The moved card is in the list, whichever column it came
 * from. Every card must be a visible note already on the board: a list from
 * a tab that missed another's change fails whole, rather than putting back a
 * card someone took off.
 */
export async function placeCards(w: WorkspaceWriter, columnId: string, orderedNoteIds: readonly string[]): Promise<void> {
  w.require('board.write', { restricted: false })
  const column = await requireColumn(w, columnId)
  const ids = parseOrder(orderedNoteIds)
  const { restricted } = await requireVisibleNotes(w, ids)
  w.require('board.write', { restricted })
  const now = toDbTime()
  for (const [i, id] of ids.entries()) {
    expectOne(
      await w.db
        .updateTable('notes')
        .set({ kanban_column_id: column, kanban_position: i * POSITION_STEP, updated_at: now })
        .where('id', '=', id)
        .where('workspace_id', '=', w.workspaceId)
        .where('deleted_at', 'is', null)
        .where('kanban_column_id', 'is not', null)
        .executeTakeFirst(),
    )
  }
}

/**
 * The note page's board setting: puts the note at the end of a column, or
 * takes it off the board (null). Choosing the column it is in changes
 * nothing.
 */
export async function setCardColumn(w: WorkspaceWriter, noteId: string, columnId: string | null): Promise<void> {
  w.require('board.write', { restricted: false })
  const note = await requireVisibleNote(w, noteId)
  w.require('board.write', { restricted: note.restricted })
  const column = columnId === null ? null : await requireColumn(w, columnId)
  const current = await w.db.selectFrom('notes').select('kanban_column_id').where('id', '=', note.id).executeTakeFirstOrThrow()
  if (current.kanban_column_id === column) return
  let position: number | null = null
  if (column !== null) {
    const last = await w.db
      .selectFrom('notes')
      .select((eb) => eb.fn.max('kanban_position').as('top'))
      .where('workspace_id', '=', w.workspaceId)
      .where('kanban_column_id', '=', column)
      .executeTakeFirst()
    position = last?.top == null ? 0 : Number(last.top) + POSITION_STEP
  }
  expectOne(
    await w.db
      .updateTable('notes')
      .set({ kanban_column_id: column, kanban_position: position, updated_at: toDbTime() })
      .where('id', '=', note.id)
      .where('workspace_id', '=', w.workspaceId)
      .executeTakeFirst(),
  )
}
