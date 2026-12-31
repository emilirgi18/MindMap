import { beforeEach, describe, expect, it, vi } from 'vitest'

// The kanban actions run against an in-memory stand-in for Supabase: each
// query records its filters, and awaiting it applies them to the rows below.
// RLS is not modelled. For the service-role client that is the real case: the
// actions' own filters are all that keep a workspace's writes inside it
// (security finding S-R2-1).

type Row = Record<string, unknown>
type Filter = { op: 'eq' | 'in'; column: string; value: unknown }
type Query = {
  client: 'rls' | 'admin'
  table: string
  action?: 'select' | 'update' | 'delete'
  patch?: Row
  filters: Filter[]
  order?: { column: string; ascending: boolean }
  limit?: number
  single?: boolean
}

let tables: Record<string, Row[]>
let queries: Query[]
let user: { id: string } | null

function matches(row: Row, filters: Filter[]) {
  return filters.every((f) =>
    f.op === 'eq' ? row[f.column] === f.value : (f.value as unknown[]).includes(row[f.column]),
  )
}

function run(q: Query) {
  let rows = (tables[q.table] ?? []).filter((r) => matches(r, q.filters))
  if (q.action === 'update') {
    rows.forEach((r) => Object.assign(r, q.patch))
    return { data: null, error: null }
  }
  if (q.action === 'delete') {
    tables[q.table] = tables[q.table].filter((r) => !rows.includes(r))
    return { data: null, error: null }
  }
  if (q.order) {
    const { column, ascending } = q.order
    rows = [...rows].sort((a, b) => ((a[column] as number) - (b[column] as number)) * (ascending ? 1 : -1))
  }
  if (q.limit !== undefined) rows = rows.slice(0, q.limit)
  return { data: q.single ? (rows[0] ?? null) : rows, error: null }
}

function from(client: Query['client']) {
  return (table: string) => {
    const q: Query = { client, table, filters: [] }
    queries.push(q)
    const builder = {
      select: () => ((q.action ??= 'select'), builder),
      update: (patch: Row) => ((q.action = 'update'), (q.patch = patch), builder),
      delete: () => ((q.action = 'delete'), builder),
      eq: (column: string, value: unknown) => (q.filters.push({ op: 'eq', column, value }), builder),
      in: (column: string, value: unknown[]) => (q.filters.push({ op: 'in', column, value }), builder),
      // Only addNoteToTimeline uses .not(); no test here depends on its rows.
      not: () => builder,
      order: (column: string, opts: { ascending: boolean }) => ((q.order = { column, ascending: opts.ascending }), builder),
      limit: (n: number) => ((q.limit = n), builder),
      single: () => ((q.single = true), builder),
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
        Promise.resolve().then(() => run(q)).then(resolve, reject),
    }
    return builder
  }
}

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: from('rls'),
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: from('admin') }) }))

const {
  reorderKanbanNotes,
  reorderTimeline,
  moveNoteToColumn,
  deleteKanbanColumn,
  addNoteToTimeline,
  removeNoteFromTimeline,
} = await import('./kanban')

const note = (id: string) => tables.notes.find((n) => n.id === id)
const writes = () => queries.filter((q) => q.action === 'update' || q.action === 'delete')

// u1 belongs to workspace wA only. wB is someone else's workspace.
beforeEach(() => {
  user = { id: 'u1' }
  queries = []
  tables = {
    workspace_members: [{ workspace_id: 'wA', user_id: 'u1', role: 'player' }],
    kanban_columns: [
      { id: 'colA1', workspace_id: 'wA' },
      { id: 'colA2', workspace_id: 'wA' },
      { id: 'colB1', workspace_id: 'wB' },
    ],
    notes: [
      { id: 'nA1', workspace_id: 'wA', kanban_column_id: 'colA1', kanban_position: 0, timeline_position: 0 },
      { id: 'nA2', workspace_id: 'wA', kanban_column_id: 'colA1', kanban_position: 1000, timeline_position: 1000 },
      { id: 'nB1', workspace_id: 'wB', dm_only: true, kanban_column_id: 'colB1', kanban_position: 0, timeline_position: 0 },
    ],
  }
})

describe('reorderKanbanNotes', () => {
  it('moves notes of the workspace between its columns', async () => {
    const result = await reorderKanbanNotes('wA', [
      { noteId: 'nA2', columnId: 'colA2', position: 0 },
      { noteId: 'nA1', columnId: 'colA2', position: 1000 },
    ])
    expect(result).toEqual({})
    expect(note('nA2')).toMatchObject({ kanban_column_id: 'colA2', kanban_position: 0 })
    expect(note('nA1')).toMatchObject({ kanban_column_id: 'colA2', kanban_position: 1000 })
  })

  it('leaves a note of another workspace alone', async () => {
    const result = await reorderKanbanNotes('wA', [{ noteId: 'nB1', columnId: 'colA1', position: 5000 }])
    expect(result).toEqual({})
    expect(note('nB1')).toMatchObject({ kanban_column_id: 'colB1', kanban_position: 0 })
  })

  it('refuses a column of another workspace and writes nothing', async () => {
    const result = await reorderKanbanNotes('wA', [
      { noteId: 'nA1', columnId: 'colA2', position: 0 },
      { noteId: 'nA2', columnId: 'colB1', position: 1000 },
    ])
    expect(result).toEqual({ error: 'Column not in this workspace' })
    expect(writes()).toEqual([])
    expect(note('nA1')).toMatchObject({ kanban_column_id: 'colA1', kanban_position: 0 })
  })

  it('refuses a column that does not exist', async () => {
    const result = await reorderKanbanNotes('wA', [{ noteId: 'nA1', columnId: 'nope', position: 0 }])
    expect(result).toEqual({ error: 'Column not in this workspace' })
    expect(writes()).toEqual([])
  })

  it('still lets a note leave the board with a null column', async () => {
    const result = await reorderKanbanNotes('wA', [
      { noteId: 'nA1', columnId: null as unknown as string, position: 0 },
    ])
    expect(result).toEqual({})
    expect(note('nA1')).toMatchObject({ kanban_column_id: null })
  })

  it('refuses a caller who is not a member of the workspace passed', async () => {
    const result = await reorderKanbanNotes('wB', [{ noteId: 'nB1', columnId: 'colB1', position: 5000 }])
    expect(result).toEqual({ error: 'Not a workspace member' })
    expect(queries.filter((q) => q.client === 'admin')).toEqual([])
    expect(note('nB1')).toMatchObject({ kanban_position: 0 })
  })
})

describe('reorderTimeline', () => {
  it('reorders notes of the workspace and leaves other workspaces alone', async () => {
    const result = await reorderTimeline('wA', ['nA2', 'nB1', 'nA1'])
    expect(result).toEqual({})
    expect(note('nA2')).toMatchObject({ timeline_position: 0 })
    expect(note('nA1')).toMatchObject({ timeline_position: 2000 })
    expect(note('nB1')).toMatchObject({ timeline_position: 0 })
  })

  it('refuses a caller who is not a member of the workspace passed', async () => {
    const result = await reorderTimeline('wB', ['nB1'])
    expect(result).toEqual({ error: 'Not a workspace member' })
    expect(writes()).toEqual([])
  })
})

describe('moveNoteToColumn', () => {
  it('refuses a column of another workspace and writes nothing', async () => {
    const result = await moveNoteToColumn('nA1', 'wA', 'colB1')
    expect(result).toEqual({ error: 'Column not in this workspace' })
    expect(writes()).toEqual([])
    expect(note('nA1')).toMatchObject({ kanban_column_id: 'colA1' })
  })

  it('puts the note after the last note of its own workspace in the column', async () => {
    // A note of wB left pointing at colA2 (as S-R2-1 allowed) doesn't count.
    tables.notes.push({ id: 'nB2', workspace_id: 'wB', kanban_column_id: 'colA2', kanban_position: 9000 })
    tables.notes.push({ id: 'nA3', workspace_id: 'wA', kanban_column_id: 'colA2', kanban_position: 3000 })
    const result = await moveNoteToColumn('nA1', 'wA', 'colA2')
    expect(result).toEqual({})
    expect(note('nA1')).toMatchObject({ kanban_column_id: 'colA2', kanban_position: 4000 })
  })

  it('reindexes only notes of its own workspace', async () => {
    const result = await moveNoteToColumn('nA1', 'wA', 'colA2', ['nA1', 'nB1'])
    expect(result).toEqual({})
    expect(note('nA1')).toMatchObject({ kanban_column_id: 'colA2', kanban_position: 0 })
    expect(note('nB1')).toMatchObject({ kanban_column_id: 'colB1', kanban_position: 0 })
  })
})

describe('every notes and columns query is scoped to the workspace', () => {
  it.each([
    ['reorderKanbanNotes', () => reorderKanbanNotes('wA', [{ noteId: 'nA1', columnId: 'colA2', position: 0 }])],
    ['reorderTimeline', () => reorderTimeline('wA', ['nA2', 'nA1'])],
    ['moveNoteToColumn', () => moveNoteToColumn('nA1', 'wA', 'colA2')],
    ['moveNoteToColumn with a full order', () => moveNoteToColumn('nA1', 'wA', 'colA2', ['nA2', 'nA1'])],
    ['moveNoteToColumn off the board', () => moveNoteToColumn('nA1', 'wA', null)],
    ['deleteKanbanColumn', () => deleteKanbanColumn('colA1', 'wA')],
    ['addNoteToTimeline', () => addNoteToTimeline('nA1', 'wA')],
    ['removeNoteFromTimeline', () => removeNoteFromTimeline('nA1', 'wA')],
  ])('%s', async (_name, call) => {
    expect(await call()).toEqual({})
    const scoped = queries.filter((q) => q.table === 'notes' || q.table === 'kanban_columns')
    expect(scoped.length).toBeGreaterThan(0)
    for (const q of scoped) {
      expect(q.filters).toContainEqual({ op: 'eq', column: 'workspace_id', value: 'wA' })
    }
  })
})
