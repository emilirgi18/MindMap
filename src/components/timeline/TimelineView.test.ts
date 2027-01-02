// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type { ReorderEvent } from '@emilirgi/ui'
import type { TimelineItem } from '@/lib/data/types'
import { READ_ONLY } from '@/lib/data/access'
import { EDITOR_ACCESS, cleanUpViews, render, resetViews, revision, routes, settle, withAccess } from '@/lib/data/testing/views'

// The timeline on its route and the revision (DL-T25): the kit's list is a
// stub whose props the tests read and drive, the action a spy.
type ListProps = { items: TimelineItem[]; onReorder: (event: ReorderEvent) => void }
const h = vi.hoisted(() => ({
  list: null as unknown as ListProps | null,
  toast: vi.fn(),
  reorderTimeline: vi.fn(),
}))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {} }) }))
vi.mock('@/lib/actions/timeline', () => ({ reorderTimeline: h.reorderTimeline }))
vi.mock('@emilirgi/ui', async (original) => ({
  ...(await original<object>()),
  toast: h.toast,
  ListView: (props: ListProps) => {
    h.list = props
    return null
  },
}))

const { default: TimelineView } = await import('./TimelineView')

const W = 'workspace-w'
const TIMELINE = `/api/w/${W}/timeline`
const item = (id: string, position: number): TimelineItem => ({
  id,
  title: id.toUpperCase(),
  excerpt: '',
  restricted: false,
  timeline_position: position,
  tags: [],
})
const PAGE = [item('a', 0), item('b', 1000), item('c', 2000)]
const shown = () => h.list?.items.map((n) => n.id)
const answer = (items: TimelineItem[]) => routes.answer(TIMELINE, { items })
const event: ReorderEvent = { keys: ['c'], target: 'a', position: 'before' }

async function mount(access = EDITOR_ACCESS, page = PAGE) {
  answer(page)
  const view = await render(withAccess(access, createElement(TimelineView, { workspaceId: W, initialNotes: [...page] })))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.list = null
  h.toast.mockClear()
  h.reorderTimeline.mockReset().mockResolvedValue({ data: undefined })
})
afterEach(cleanUpViews)

describe('TimelineView', () => {
  it('someone who can’t write sees the timeline, following the route, and can’t move its rows (DL-T27)', async () => {
    await mount(READ_ONLY)
    expect(shown()).toEqual(['a', 'b', 'c'])
    expect(h.list!.onReorder).toBeUndefined()
    answer([item('b', 0)])
    revision.moved(W)
    await settle()
    expect(shown()).toEqual(['b'])
  })

  it('an empty timeline tells only a writer how to fill it (DL-T27)', async () => {
    const writers = await mount(EDITOR_ACCESS, [])
    expect(writers.container.textContent).toContain('Put notes on it')
    await writers.unmount()
    const readers = await mount(READ_ONLY, [])
    expect(readers.container.textContent).toContain('Nothing on the timeline yet')
    expect(readers.container.textContent).not.toContain('Put notes on it')
  })

  it('shows the page’s notes, then the timeline route’s answer in their place, in its order', async () => {
    answer([item('c', 0), item('a', 1000)])
    routes.hold = true
    const view = await render(withAccess(EDITOR_ACCESS, createElement(TimelineView, { workspaceId: W, initialNotes: [...PAGE] })))
    expect(shown()).toEqual(['a', 'b', 'c'])
    routes.release()
    await settle()
    expect(routes.calls).toEqual([TIMELINE])
    expect(shown()).toEqual(['c', 'a'])
    expect(view.container.textContent).toContain('2 events')
  })

  it('reads the timeline again when the workspace’s revision moves; emptied, it says so', async () => {
    const view = await mount()
    answer([])
    revision.moved(W)
    await settle()
    expect(view.container.textContent).toContain('Nothing on the timeline yet')
  })

  it('reordered: shown at once, saved through the action, then the workspace is told', async () => {
    await mount()
    h.list!.onReorder(event)
    await settle()
    expect(shown()).toEqual(['c', 'a', 'b'])
    expect(h.reorderTimeline).toHaveBeenCalledWith(W, ['c', 'a', 'b'])
    expect(revision.notified).toHaveBeenCalledWith(W)
  })

  it('an answer to a read from before the reorder doesn’t undo it', async () => {
    await mount()
    routes.hold = true
    revision.moved(W)
    await settle()
    h.list!.onReorder(event)
    routes.release()
    await settle()
    expect(shown()).toEqual(['c', 'a', 'b'])
  })

  it('refused: a toast, the order as it was, nobody told', async () => {
    await mount()
    h.reorderTimeline.mockResolvedValue({ error: 'No' })
    h.list!.onReorder(event)
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The timeline could not be reordered', tone: 'danger' }))
    expect(shown()).toEqual(['a', 'b', 'c'])
    expect(revision.notified).not.toHaveBeenCalled()
  })
})
