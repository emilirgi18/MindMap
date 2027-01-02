// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { ReorderEvent } from '@emilirgi/ui'
import type { BoardCardMove, BoardColumn } from '@/components/board/Board'
import type { Board as BoardData, BoardCard } from '@/lib/data/types'
import { READ_ONLY } from '@/lib/data/access'
import { EDITOR_ACCESS, cleanUpViews, render, resetViews, revision, routes, settle, withAccess } from '@/lib/data/testing/views'

// The board view on its route and the revision (DL-T25): the Board and the
// dialogs are stubs whose props the tests drive, the actions are spies.
type BoardProps = {
  columns: BoardColumn<BoardCard>[]
  onMoveCard: (move: BoardCardMove) => void
  onReorderColumns: (event: ReorderEvent) => void
  onDraggingChange: (dragging: boolean) => void
  columnMenu: (column: BoardColumn<BoardCard>) => ReactNode
}
const h = vi.hoisted(() => ({
  board: null as unknown as BoardProps,
  dialogs: {} as Record<string, { onSubmit?: (name: string) => void; onDelete?: () => void }>,
  toast: vi.fn(),
  actions: {
    createKanbanColumn: vi.fn(),
    deleteKanbanColumn: vi.fn(),
    placeKanbanCards: vi.fn(),
    renameKanbanColumn: vi.fn(),
    reorderKanbanColumns: vi.fn(),
  },
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/board', () => h.actions)
vi.mock('@/components/board/Board', () => ({
  Board: (props: BoardProps) => {
    h.board = props
    return null
  },
}))
vi.mock('./ColumnDialogs', () => ({
  ColumnNameDialog: (props: { title: string; onSubmit: (name: string) => void }) => {
    h.dialogs[props.title] = props
    return null
  },
  ConfirmDeleteColumnDialog: (props: { onDelete: () => void }) => {
    h.dialogs.delete = props
    return null
  },
}))
vi.mock('@emilirgi/ui', async (original) => ({ ...(await original<object>()), toast: h.toast }))

const { default: KanbanView } = await import('./KanbanView')

const W = 'workspace-w'
const BOARD = `/api/w/${W}/board`
const column = (id: string, position: number, name = id) => ({ id, name, position, color: null })
const card = (id: string, columnId: string, position: number): BoardCard => ({
  id,
  title: id.toUpperCase(),
  excerpt: '',
  restricted: false,
  kanban_column_id: columnId,
  kanban_position: position,
  tags: [],
})
const answer = (board: BoardData) => routes.answer(BOARD, board)

/** The board as drawn: each column's id and its cards' ids, in order. */
const drawn = () => Object.fromEntries(h.board.columns.map((c) => [c.id, c.cards.map((k) => k.id)]))
const pending = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const ok = { data: undefined }

const PAGE: BoardData = { columns: [column('todo', 0), column('done', 1000)], cards: [card('a', 'todo', 0), card('b', 'todo', 1000)] }

async function mount(page: BoardData = PAGE, access = EDITOR_ACCESS) {
  answer(page)
  const view = await render(withAccess(access, createElement(KanbanView, { workspaceId: W, initialColumns: [...page.columns], initialNotes: [...page.cards] })))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.dialogs = {}
  h.toast.mockClear()
  for (const action of Object.values(h.actions)) action.mockReset().mockResolvedValue(ok)
})
afterEach(cleanUpViews)

describe('KanbanView', () => {
  describe('what the member may do (DL-T27)', () => {
    it('a writer gets Add column, the column menus and the moves', async () => {
      const view = await mount()
      expect(view.container.textContent).toContain('Add column')
      expect([h.board.onMoveCard, h.board.onReorderColumns, h.board.onDraggingChange, h.board.columnMenu].map((f) => typeof f)).toEqual([
        'function',
        'function',
        'function',
        'function',
      ])
    })

    it('someone who can’t write sees the board, following the route, with no moves, column menus or Add column', async () => {
      const view = await mount(PAGE, READ_ONLY)
      expect(drawn()).toEqual({ todo: ['a', 'b'], done: [] })
      expect([h.board.onMoveCard, h.board.onReorderColumns, h.board.onDraggingChange, h.board.columnMenu]).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ])
      expect(view.container.textContent).not.toContain('Add column')
      answer({ columns: [column('todo', 0)], cards: [card('c', 'todo', 0)] })
      revision.moved(W)
      await settle()
      expect(drawn()).toEqual({ todo: ['c'] })
    })

    it('an empty board tells only a writer how to fill it', async () => {
      const writers = await mount({ columns: [], cards: [] })
      expect(writers.container.textContent).toContain('Add a column, then')
      await writers.unmount()
      const readers = await mount({ columns: [], cards: [] }, READ_ONLY)
      expect(readers.container.textContent).toContain('No columns yet')
      expect(readers.container.textContent).not.toContain('Add a column')
    })
  })

  it('draws the page’s board, then the board route’s answer in its place', async () => {
    answer({ columns: [column('todo', 0), column('later', 500), column('done', 1000)], cards: [card('c', 'done', 0), card('b', 'todo', 1000), card('a', 'todo', 0)] })
    routes.hold = true
    await render(withAccess(EDITOR_ACCESS, createElement(KanbanView, { workspaceId: W, initialColumns: [...PAGE.columns], initialNotes: [...PAGE.cards] })))
    expect(drawn()).toEqual({ todo: ['a', 'b'], done: [] })
    routes.release()
    await settle()
    expect(routes.calls).toEqual([BOARD])
    expect(Object.keys(drawn())).toEqual(['todo', 'later', 'done'])
    expect(drawn()).toEqual({ todo: ['a', 'b'], later: [], done: ['c'] })
  })

  it('reads the board again when the workspace’s revision moves', async () => {
    await mount()
    answer({ columns: [column('todo', 0)], cards: [card('b', 'todo', 0)] })
    revision.moved(W)
    await settle()
    expect(drawn()).toEqual({ todo: ['b'] })
  })

  it('an answer waits while a card or column is dragged, and lands when the drag ends', async () => {
    await mount()
    h.board.onDraggingChange(true)
    answer({ columns: [column('todo', 0)], cards: [] })
    revision.moved(W)
    await settle()
    expect(drawn()).toEqual({ todo: ['a', 'b'], done: [] })
    h.board.onDraggingChange(false)
    await settle()
    expect(drawn()).toEqual({ todo: [] })
  })

  describe('a card moved', () => {
    const move: BoardCardMove = { keys: ['b'], toColumn: 'done', target: null, position: 'after' }

    it('shows at once, is placed through the action, then the workspace is told', async () => {
      await mount()
      const placed = pending<typeof ok>()
      h.actions.placeKanbanCards.mockReturnValue(placed.promise)
      h.board.onMoveCard(move)
      await settle()
      expect(drawn()).toEqual({ todo: ['a'], done: ['b'] })
      expect(h.actions.placeKanbanCards).toHaveBeenCalledWith('done', W, ['b'])
      expect(revision.notified).not.toHaveBeenCalled()
      placed.resolve(ok)
      await settle()
      expect(revision.notified).toHaveBeenCalledWith(W)
      expect(routes.calls).toEqual([BOARD])
    })

    it('an answer to a read from before the move doesn’t undo it', async () => {
      await mount()
      routes.hold = true
      revision.moved(W)
      await settle()
      h.board.onMoveCard(move)
      routes.release()
      await settle()
      expect(drawn()).toEqual({ todo: ['a'], done: ['b'] })
    })

    it('refused: a toast, the board read again, and nobody told', async () => {
      await mount()
      h.actions.placeKanbanCards.mockResolvedValue({ error: 'No' })
      h.board.onMoveCard(move)
      await settle()
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The card could not be moved', tone: 'danger' }))
      expect(routes.calls).toEqual([BOARD, BOARD])
      expect(drawn()).toEqual({ todo: ['a', 'b'], done: [] })
      expect(revision.notified).not.toHaveBeenCalled()
    })
  })

  describe('the columns reordered', () => {
    const event: ReorderEvent = { keys: ['done'], target: 'todo', position: 'before' }

    it('show at once, are saved through the action, then the workspace is told', async () => {
      await mount()
      h.board.onReorderColumns(event)
      await settle()
      expect(Object.keys(drawn())).toEqual(['done', 'todo'])
      expect(h.actions.reorderKanbanColumns).toHaveBeenCalledWith(W, ['done', 'todo'])
      expect(revision.notified).toHaveBeenCalledWith(W)
    })

    it('an answer to a read from before the reorder doesn’t undo it', async () => {
      await mount()
      routes.hold = true
      revision.moved(W)
      await settle()
      h.board.onReorderColumns(event)
      routes.release()
      await settle()
      expect(Object.keys(drawn())).toEqual(['done', 'todo'])
    })

    it('refused: a toast, the order as it was, and nobody told', async () => {
      await mount()
      h.actions.reorderKanbanColumns.mockResolvedValue({ error: 'No' })
      h.board.onReorderColumns(event)
      await settle()
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The columns could not be reordered' }))
      expect(Object.keys(drawn())).toEqual(['todo', 'done'])
      expect(revision.notified).not.toHaveBeenCalled()
    })
  })

  /** The column menu's item with this id, from what the view hands the Board. */
  const menuItem = (columnId: string, id: string) => {
    const col = h.board.columns.find((c) => c.id === columnId)!
    const fragment = h.board.columnMenu(col) as ReactElement<{ children: ReactElement<{ id: string; onAction: () => void }>[] }>
    const item = fragment.props.children.find((child) => isValidElement(child) && child.props.id === id)!
    return item.props
  }

  it('a column added: shown once the action answers, at the end, then the workspace is told', async () => {
    await mount()
    h.actions.createKanbanColumn.mockResolvedValue({ data: 'new' })
    h.dialogs['Add column'].onSubmit!('Later')
    await settle()
    expect(h.actions.createKanbanColumn).toHaveBeenCalledWith(W, 'Later')
    expect(h.board.columns.map((c) => [c.id, c.name])).toEqual([['todo', 'todo'], ['done', 'done'], ['new', 'Later']])
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('a column that could not be added: a toast, no column, nobody told', async () => {
    await mount()
    h.actions.createKanbanColumn.mockResolvedValue({ error: 'No' })
    h.dialogs['Add column'].onSubmit!('Later')
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The column Later could not be added' }))
    expect(Object.keys(drawn())).toEqual(['todo', 'done'])
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('an answer to a read from before a column was added doesn’t take it away', async () => {
    await mount()
    routes.hold = true
    revision.moved(W)
    await settle()
    h.actions.createKanbanColumn.mockResolvedValue({ data: 'new' })
    h.dialogs['Add column'].onSubmit!('Later')
    await settle()
    routes.release()
    await settle()
    expect(Object.keys(drawn())).toEqual(['todo', 'done', 'new'])
  })

  it('a column renamed: shown at once, saved through the action, then the workspace is told', async () => {
    await mount()
    menuItem('todo', 'rename').onAction()
    await settle()
    routes.hold = true
    revision.moved(W)
    await settle()
    h.dialogs['Rename column'].onSubmit!('Doing')
    routes.release()
    await settle()
    expect(h.board.columns[0].name).toBe('Doing')
    expect(h.actions.renameKanbanColumn).toHaveBeenCalledWith('todo', W, 'Doing')
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('a rename refused: a toast, the old name back, nobody told', async () => {
    await mount()
    h.actions.renameKanbanColumn.mockResolvedValue({ error: 'No' })
    menuItem('todo', 'rename').onAction()
    await settle()
    h.dialogs['Rename column'].onSubmit!('Doing')
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The column todo could not be renamed' }))
    expect(h.board.columns[0].name).toBe('todo')
    expect(revision.notified).not.toHaveBeenCalled()
  })

  it('a column deleted: gone at once with its cards, deleted through the action, then the workspace is told', async () => {
    await mount()
    menuItem('todo', 'delete').onAction()
    await settle()
    routes.hold = true
    revision.moved(W)
    await settle()
    h.dialogs.delete.onDelete!()
    routes.release()
    await settle()
    expect(drawn()).toEqual({ done: [] })
    expect(h.actions.deleteKanbanColumn).toHaveBeenCalledWith('todo', W)
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('a delete refused: a toast, the board read again, nobody told', async () => {
    await mount()
    h.actions.deleteKanbanColumn.mockResolvedValue({ error: 'No' })
    menuItem('todo', 'delete').onAction()
    await settle()
    h.dialogs.delete.onDelete!()
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The column todo could not be deleted' }))
    expect(routes.calls).toEqual([BOARD, BOARD])
    expect(drawn()).toEqual({ todo: ['a', 'b'], done: [] })
    expect(revision.notified).not.toHaveBeenCalled()
  })
})
