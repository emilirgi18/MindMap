import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The board actions against the SQLite fixtures, as each role, with the
// AuthPort stubbed and revalidatePath recorded. These replace kanban.test.ts:
// what it checked of S-R2-1 (columns and cards stay inside the workspace)
// is checked here against a real database.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { createKanbanColumn, deleteKanbanColumn, placeKanbanCards, renameKanbanColumn, reorderKanbanColumns, setNoteColumn } = await import('./board')

const REFUSED = { error: "You don't have permission to do that." }
const GONE = { error: "That item doesn't exist or was removed." }

let t: TestDb
let f: RepoFixture
const [COL1, COL2, THEIRS] = [newId(), newId(), newId()]
const [A1, A2, LOOSE, SECRET, ELSEWHERE] = [newId(), newId(), newId(), newId(), newId()]

const card = async (id: string) => {
  const row = await f.note(id)
  return [row.kanban_column_id, row.kanban_position === null ? null : Number(row.kanban_position)]
}
const column = async (id: string) => {
  const row = await t.db.selectFrom('kanban_columns').select(['name', 'position']).where('id', '=', id).executeTakeFirst()
  return row ? [row.name, Number(row.position)] : null
}
const refreshedWorkspace = (times = 1) => expect(h.revalidated).toEqual(Array(times).fill([`/workspace/${f.W}`, 'layout']))

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'board-actions')
  await f.addColumn({ id: COL1, name: 'To do', position: 0 })
  await f.addColumn({ id: COL2, name: 'Done', position: 1000 })
  await f.addColumn({ id: THEIRS, workspaceId: f.OTHER, name: 'Theirs', position: 0 })
  await f.addNote({ id: A1, columnId: COL1, kanbanPosition: 0 })
  await f.addNote({ id: A2, columnId: COL1, kanbanPosition: 1000 })
  await f.addNote({ id: LOOSE })
  await f.addNote({ id: SECRET, restricted: true, columnId: COL1, kanbanPosition: 2000 })
  await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER, columnId: THEIRS, kanbanPosition: 0 })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('columns', () => {
  it('are added after the last, renamed and reordered, refreshing the workspace', async () => {
    const id = (await createKanbanColumn(f.W, 'Later')).data!
    expect(await column(id)).toEqual(['Later', 2000])
    expect(await renameKanbanColumn(id, f.W, 'Someday')).toEqual({ data: undefined })
    expect(await reorderKanbanColumns(f.W, [id, COL1, COL2])).toEqual({ data: undefined })
    expect([await column(id), await column(COL1), await column(COL2)]).toEqual([['Someday', 0], ['To do', 1000], ['Done', 2000]])
    expect(await reorderKanbanColumns(f.W, [COL1, COL2, id])).toEqual({ data: undefined })
    refreshedWorkspace(4)
  })

  it('refuse a name that is empty or too long, another workspace’s column, and a bad list', async () => {
    for (const name of ['', 'x'.repeat(61), 4]) expect(await createKanbanColumn(f.W, name)).toEqual({ error: 'A column name is 1 to 60 characters.' })
    expect(await renameKanbanColumn(THEIRS, f.W, 'Mine now')).toEqual(GONE)
    expect(await deleteKanbanColumn(THEIRS, f.W)).toEqual(GONE)
    expect(await reorderKanbanColumns(f.W, [COL2, THEIRS, COL1])).toEqual(GONE)
    expect(await reorderKanbanColumns(f.W, [COL1, COL1])).toEqual({ error: 'An item is listed twice.' })
    expect(await reorderKanbanColumns(f.W, 'all')).toEqual({ error: 'At most 500 items at a time.' })
    expect([await column(COL1), await column(COL2), await column(THEIRS)]).toEqual([['To do', 0], ['Done', 1000], ['Theirs', 0]])
    expect(await card(ELSEWHERE)).toEqual([THEIRS, 0])
    expect(h.revalidated).toEqual([])
  })

  it('when deleted, take their cards off the board, and only theirs', async () => {
    const id = (await createKanbanColumn(f.W, 'Short-lived')).data!
    const note = newId()
    await f.addNote({ id: note, columnId: id, kanbanPosition: 0 })
    expect(await deleteKanbanColumn(id, f.W)).toEqual({ data: undefined })
    expect(await column(id)).toBeNull()
    expect(await card(note)).toEqual([null, null])
    expect(await card(A1)).toEqual([COL1, 0])
  })

  it('refuse viewers', async () => {
    h.userId = f.U.viewer
    expect(await createKanbanColumn(f.W, 'Nope')).toEqual(REFUSED)
    expect(await renameKanbanColumn(COL1, f.W, 'Nope')).toEqual(REFUSED)
    expect(await deleteKanbanColumn(COL1, f.W)).toEqual(REFUSED)
    expect(await reorderKanbanColumns(f.W, [COL2, COL1])).toEqual(REFUSED)
    expect(await column(COL1)).toEqual(['To do', 0])
  })
})

describe('placeKanbanCards', () => {
  it('fills the column with these cards in this order, numbered by the server', async () => {
    expect(await placeKanbanCards(COL2, f.W, [A2, A1])).toEqual({ data: undefined })
    expect([await card(A2), await card(A1)]).toEqual([[COL2, 0], [COL2, 1000]])
    expect(await placeKanbanCards(COL1, f.W, [A1, A2])).toEqual({ data: undefined })
    expect([await card(A1), await card(A2)]).toEqual([[COL1, 0], [COL1, 1000]])
    refreshedWorkspace(2)
  })

  it('fails whole for another workspace’s card or column, a card off the board, or a restricted one for an editor', async () => {
    expect(await placeKanbanCards(COL2, f.W, [A1, ELSEWHERE])).toEqual(GONE)
    expect(await placeKanbanCards(THEIRS, f.W, [A1])).toEqual(GONE)
    expect(await placeKanbanCards(COL2, f.W, [A1, LOOSE])).toEqual(GONE)
    expect(await placeKanbanCards(COL2, f.W, [A1, SECRET])).toEqual(GONE)
    expect(await placeKanbanCards(COL2, f.W, 'A1')).toEqual({ error: 'At most 500 items at a time.' })
    expect([await card(A1), await card(LOOSE), await card(SECRET), await card(ELSEWHERE)]).toEqual([[COL1, 0], [null, null], [COL1, 2000], [THEIRS, 0]])
    h.userId = f.U.viewer
    expect(await placeKanbanCards(COL2, f.W, [A1])).toEqual(REFUSED)
    expect(h.revalidated).toEqual([])
  })
})

describe('setNoteColumn', () => {
  it('puts a note at the end of a column and takes it off again, leaving the page as it is', async () => {
    expect(await setNoteColumn(LOOSE, f.W, COL1)).toEqual({ data: undefined })
    expect(await card(LOOSE)).toEqual([COL1, 3000])
    expect(await setNoteColumn(LOOSE, f.W, COL1)).toEqual({ data: undefined })
    expect(await card(LOOSE)).toEqual([COL1, 3000])
    expect(await setNoteColumn(LOOSE, f.W, null)).toEqual({ data: undefined })
    expect(await card(LOOSE)).toEqual([null, null])
    expect(h.revalidated).toEqual([])
  })

  it('refuses another workspace’s column, a bad column, a restricted note for an editor, and a viewer', async () => {
    expect(await setNoteColumn(LOOSE, f.W, THEIRS)).toEqual(GONE)
    expect(await setNoteColumn(LOOSE, f.W, 9)).toEqual(GONE)
    expect(await setNoteColumn(SECRET, f.W, COL2)).toEqual(GONE)
    expect(await setNoteColumn(ELSEWHERE, f.W, COL1)).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await setNoteColumn(LOOSE, f.W, COL1)).toEqual(REFUSED)
    expect([await card(LOOSE), await card(SECRET)]).toEqual([[null, null], [COL1, 2000]])
  })
})
