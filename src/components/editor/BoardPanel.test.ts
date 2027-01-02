// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import type { NotePlacement } from '@/lib/data/types'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'

// The note's board panel on its route and the actions (DL-T26). The kit's
// Select and Switch are stubs whose props the tests read and drive.
type SelectProps = { selectedKey: string; onSelectionChange: (key: string | null) => void; isDisabled?: boolean; description?: string; children: ReactNode }
type SwitchProps = { isSelected: boolean; onChange: () => void }
const h = vi.hoisted(() => ({
  select: null as unknown as SelectProps,
  toggle: null as unknown as SwitchProps,
  toast: vi.fn(),
  setNoteColumn: vi.fn(),
  addNoteToTimeline: vi.fn(),
  removeNoteFromTimeline: vi.fn(),
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/board', () => ({ setNoteColumn: h.setNoteColumn }))
vi.mock('@/lib/actions/timeline', () => ({ addNoteToTimeline: h.addNoteToTimeline, removeNoteFromTimeline: h.removeNoteFromTimeline }))
vi.mock('@emilirgi/ui', async () => {
  const { createElement: el } = await import('react')
  return {
    toast: h.toast,
    Select: (props: SelectProps) => {
      h.select = props
      return el('div', null, props.children)
    },
    SelectItem: (props: { id: string; children: ReactNode }) => el('span', { 'data-item': props.id }, props.children),
    Switch: (props: SwitchProps) => {
      h.toggle = props
      return null
    },
  }
})

const { default: BoardPanel } = await import('./BoardPanel')

const W = 'workspace-w'
const N = 'note-n'
const PLACEMENT = `/api/w/${W}/notes/${N}/board`
const column = (id: string, position = 0) => ({ id, name: id.toUpperCase(), position, color: null })
const OFF = 'off-board'
const ok = { data: undefined }
const later = <T,>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
const options = (container: HTMLElement) => [...container.querySelectorAll('[data-item]')].map((e) => e.getAttribute('data-item'))

async function mount(page = { columns: [column('todo')], column: null as string | null, onTimeline: false }, answer?: NotePlacement, canEdit = true) {
  routes.answer(PLACEMENT, answer ?? { columns: page.columns, kanban_column_id: page.column, on_timeline: page.onTimeline })
  const view = await render(
    createElement(BoardPanel, {
      noteId: N,
      workspaceId: W,
      kanbanColumns: page.columns,
      initialKanbanColumnId: page.column,
      initialOnTimeline: page.onTimeline,
      canEdit,
    }),
  )
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.select = null as unknown as SelectProps
  h.toggle = null as unknown as SwitchProps
  h.toast.mockClear()
  for (const action of [h.setNoteColumn, h.addNoteToTimeline, h.removeNoteFromTimeline]) action.mockReset().mockResolvedValue(ok)
})
afterEach(cleanUpViews)

describe('BoardPanel', () => {
  it('shows the page’s placement, then the note’s board route’s answer', async () => {
    routes.hold = true
    const view = await mount(undefined, { columns: [column('todo'), column('done', 1000)], kanban_column_id: 'done', on_timeline: true })
    expect(h.select.selectedKey).toBe(OFF)
    expect(options(view.container)).toEqual([OFF, 'todo'])
    expect(h.toggle.isSelected).toBe(false)
    routes.release()
    await settle()
    expect(routes.calls).toEqual([PLACEMENT])
    expect(options(view.container)).toEqual([OFF, 'todo', 'done'])
    expect(h.select.selectedKey).toBe('done')
    expect(h.toggle.isSelected).toBe(true)
  })

  it('reads the placement again when the workspace’s revision moves', async () => {
    await mount()
    routes.answer(PLACEMENT, { columns: [column('todo')], kanban_column_id: 'todo', on_timeline: false })
    revision.moved(W)
    await settle()
    expect(h.select.selectedKey).toBe('todo')
  })

  it('someone who can’t edit the note sees where it shows, as text, following the route (DL-T27)', async () => {
    const view = await mount({ columns: [column('todo')], column: 'todo', onTimeline: true }, undefined, false)
    expect(h.select).toBeNull()
    expect(h.toggle).toBeNull()
    expect(view.container.textContent).toContain('Board column')
    expect(view.container.textContent).toContain('TODO')
    expect(view.container.textContent).toContain('On the timeline')
    routes.answer(PLACEMENT, { columns: [column('todo')], kanban_column_id: null, on_timeline: false })
    revision.moved(W)
    await settle()
    expect(view.container.textContent).toContain('Not on the board')
    expect(view.container.textContent).toContain('Not on the timeline')
  })

  it('no columns: the field is off and says why', async () => {
    await mount({ columns: [], column: null, onTimeline: false })
    expect(h.select.isDisabled).toBe(true)
    expect(h.select.description).toBe('Add a column on the board first')
  })

  describe('a column picked', () => {
    it('shows at once, is saved through setNoteColumn, then the workspace is told', async () => {
      await mount()
      h.select.onSelectionChange('todo')
      await settle()
      expect(h.select.selectedKey).toBe('todo')
      expect(h.setNoteColumn).toHaveBeenCalledWith(N, W, 'todo')
      expect(revision.notified).toHaveBeenCalledWith(W)
    })

    it('off the board: the column is null', async () => {
      await mount({ columns: [column('todo')], column: 'todo', onTimeline: false })
      h.select.onSelectionChange(OFF)
      await settle()
      expect(h.setNoteColumn).toHaveBeenCalledWith(N, W, null)
      expect(h.select.selectedKey).toBe(OFF)
    })

    it('the same column again asks nothing', async () => {
      await mount({ columns: [column('todo')], column: 'todo', onTimeline: false })
      h.select.onSelectionChange('todo')
      await settle()
      expect(h.setNoteColumn).not.toHaveBeenCalled()
    })

    it('refused: the column as it was, a toast, nobody told', async () => {
      await mount()
      h.setNoteColumn.mockResolvedValue({ error: 'No' })
      h.select.onSelectionChange('todo')
      await settle()
      expect(h.select.selectedKey).toBe(OFF)
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The note could not be put in that column', tone: 'danger' }))
      expect(revision.notified).not.toHaveBeenCalled()
    })

    it('taking it off refused says so', async () => {
      await mount({ columns: [column('todo')], column: 'todo', onTimeline: false })
      h.setNoteColumn.mockResolvedValue({ error: 'No' })
      h.select.onSelectionChange(OFF)
      await settle()
      expect(h.select.selectedKey).toBe('todo')
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The note could not be taken off the board' }))
    })

    it('while one is saved, another pick waits its turn: it is ignored', async () => {
      await mount({ columns: [column('todo'), column('done')], column: null, onTimeline: false })
      const saved = later<typeof ok>()
      h.setNoteColumn.mockReturnValue(saved.promise)
      h.select.onSelectionChange('todo')
      await settle()
      h.select.onSelectionChange('done')
      h.toggle.onChange()
      await settle()
      expect(h.setNoteColumn).toHaveBeenCalledTimes(1)
      expect(h.addNoteToTimeline).not.toHaveBeenCalled()
      saved.resolve(ok)
      await settle()
      h.select.onSelectionChange('done')
      await settle()
      expect(h.setNoteColumn).toHaveBeenCalledTimes(2)
    })

    it('an answer to a read from before the pick doesn’t undo it', async () => {
      await mount()
      routes.hold = true
      revision.moved(W)
      await settle()
      h.select.onSelectionChange('todo')
      routes.release()
      await settle()
      expect(h.select.selectedKey).toBe('todo')
    })
  })

  describe('the timeline switch', () => {
    it('on: shown at once, added through the action, then the workspace is told', async () => {
      await mount()
      h.toggle.onChange()
      await settle()
      expect(h.toggle.isSelected).toBe(true)
      expect(h.addNoteToTimeline).toHaveBeenCalledWith(N, W)
      expect(h.removeNoteFromTimeline).not.toHaveBeenCalled()
      expect(revision.notified).toHaveBeenCalledWith(W)
    })

    it('off: taken off through the action', async () => {
      await mount({ columns: [], column: null, onTimeline: true })
      h.toggle.onChange()
      await settle()
      expect(h.toggle.isSelected).toBe(false)
      expect(h.removeNoteFromTimeline).toHaveBeenCalledWith(N, W)
    })

    it.each([
      [false, 'The note could not be put on the timeline'],
      [true, 'The note could not be taken off the timeline'],
    ])('refused (on the timeline: %s): back as it was, a toast, nobody told', async (onTimeline, title) => {
      await mount({ columns: [], column: null, onTimeline })
      h.addNoteToTimeline.mockResolvedValue({ error: 'No' })
      h.removeNoteFromTimeline.mockResolvedValue({ error: 'No' })
      h.toggle.onChange()
      await settle()
      expect(h.toggle.isSelected).toBe(onTimeline)
      expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title }))
      expect(revision.notified).not.toHaveBeenCalled()
    })

    it('an answer to a read from before the switch doesn’t undo it', async () => {
      await mount()
      routes.hold = true
      revision.moved(W)
      await settle()
      h.toggle.onChange()
      routes.release()
      await settle()
      expect(h.toggle.isSelected).toBe(true)
    })
  })
})
