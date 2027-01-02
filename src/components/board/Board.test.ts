// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ReactNode } from 'react'
import { MenuItem } from '@emilirgi/ui'
import { cleanUpViews, render } from '@/lib/data/testing/views'
import { Board, type BoardColumn, type BoardProps } from './Board'

// What the real board shows to someone who can move things and to someone
// who can't (a viewer, QA-4 in DL-T33).
type Card = { id: string; title: string }
const columns: BoardColumn<Card>[] = [
  { id: 'todo', name: 'To do', cards: [{ id: 'c1', title: 'Plan' }] },
  { id: 'doing', name: 'Doing', cards: [] },
]

function board(props: Partial<BoardProps<Card>> = {}) {
  return createElement(Board<Card>, {
    'aria-label': 'Board',
    columns,
    cardText: (card) => card.title,
    renderCard: (card) => card.title,
    ...props,
  })
}

const named = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll('button')].filter((b) => (b.getAttribute('aria-label') ?? b.textContent) === name)

describe('Board', () => {
  afterEach(async () => {
    await cleanUpViews()
    vi.restoreAllMocks()
  })

  it('gives someone who can’t move anything no column menus and no drag handles, and logs nothing', async () => {
    const warn = vi.spyOn(console, 'warn')
    const { container } = await render(board())
    // React Aria warns about a draggable card with no handle: a viewer's cards aren't draggable.
    expect(warn).not.toHaveBeenCalled()
    expect(container.textContent).toContain('To do')
    expect(container.textContent).toContain('Plan')
    expect(container.querySelectorAll('[data-column-menu]')).toHaveLength(0)
    expect(container.querySelectorAll('[data-card-menu]')).toHaveLength(0)
    expect(container.querySelectorAll('[slot="drag"]')).toHaveLength(0)
    expect(named(container, 'Move the column To do')).toHaveLength(0)
  })

  it('gives someone who can move things the column menus, the card menus and the handles', async () => {
    const warn = vi.spyOn(console, 'warn')
    const { container } = await render(board({ onMoveCard: () => {}, onReorderColumns: () => {} }))
    expect(warn).not.toHaveBeenCalled()
    expect(container.querySelectorAll('[data-column-menu]')).toHaveLength(2)
    expect(container.querySelectorAll('[data-card-menu]')).toHaveLength(1)
    expect(container.querySelectorAll('[slot="drag"]')).toHaveLength(1)
    expect(named(container, 'Move the column To do')).toHaveLength(1)
  })

  it('keeps a column menu that has entries of its own, without the moves', async () => {
    const columnMenu = (column: BoardColumn<Card>): ReactNode => createElement(MenuItem, { id: 'rename' }, `Rename ${column.name}`)
    const { container } = await render(board({ columnMenu }))
    expect(container.querySelectorAll('[data-column-menu]')).toHaveLength(2)
  })
})
