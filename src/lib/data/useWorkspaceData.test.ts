// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanUpViews, render, resetViews, revision, routes, settle } from './testing/views'

// The hook every view reads its route with (DL-T25): the routes stubbed, the
// revision moved by hand, the router's refresh a spy.
const h = vi.hoisted(() => {
  const refresh = vi.fn()
  return { refresh, router: { refresh } }
})
vi.mock('next/navigation', () => ({ useRouter: () => h.router }))
vi.mock('./revision', async (original) => (await import('./testing/views')).fakeRevisionModule(original))

const { useWorkspaceData, workspaceRoute } = await import('./useWorkspaceData')
type Data = ReturnType<typeof useWorkspaceData>

const W = 'workspace-w'
const BOARD = '/api/w/workspace-w/board'
type Answer = { n: number }

/** What the view was handed, in order. */
let applied: Answer[] = []
let handle: Data
let held: (() => void)[] = []

function Probe(props: { workspaceId?: string; route?: string; onAnswer?: (a: Answer) => void; hold?: boolean }) {
  const { workspaceId = W, route = 'board', onAnswer = (a) => applied.push(a), hold = false } = props
  handle = useWorkspaceData<Answer>(workspaceId, route, onAnswer, hold ? { hold: holdApply } : {})
  return null
}
const holdApply = (apply: () => void) => held.push(apply)
const mount = (props: Parameters<typeof Probe>[0] = {}) => render(createElement(Probe, props))
const reads = () => routes.calls.length

beforeEach(() => {
  resetViews()
  applied = []
  held = []
  h.refresh.mockClear()
  routes.answer(BOARD, { n: 1 })
})
afterEach(cleanUpViews)

describe('useWorkspaceData', () => {
  it('reads its route on mount and hands the answer over', async () => {
    await mount()
    await settle()
    expect(routes.calls).toEqual([BOARD])
    expect(applied).toEqual([{ n: 1 }])
  })

  it('the route is under its workspace, the id encoded', () => {
    expect(workspaceRoute('a/b c', 'notes/search?q=x')).toBe('/api/w/a%2Fb%20c/notes/search?q=x')
    expect(workspaceRoute(W, 'tree')).toBe('/api/w/workspace-w/tree')
  })

  it('reads again each time the revision moves, while it is mounted', async () => {
    const view = await mount()
    await settle()
    expect(revision.listening(W)).toBe(1)
    routes.answer(BOARD, { n: 2 })
    revision.moved(W)
    await settle()
    expect(applied).toEqual([{ n: 1 }, { n: 2 }])
    await view.unmount()
    expect(revision.listening(W)).toBe(0)
  })

  it('a newer read replaces one in flight: the older is aborted and its answer dropped, whichever comes last', async () => {
    routes.hold = true
    await mount()
    routes.answer(BOARD, { n: 2 })
    revision.moved(W)
    await settle()
    expect(reads()).toBe(2)
    expect(routes.signals[0]?.aborted).toBe(true)
    expect(routes.signals[1]?.aborted).toBe(false)
    routes.release([1, 0])
    await settle()
    expect(applied).toEqual([{ n: 2 }])
  })

  it('edited(): an answer to a read started before the view showed its own change is dropped', async () => {
    routes.hold = true
    await mount()
    handle.edited()
    routes.release()
    await settle()
    expect(applied).toEqual([])
    // the write's revision brings the next read, which lands
    routes.hold = false
    routes.answer(BOARD, { n: 2 })
    revision.moved(W)
    await settle()
    expect(applied).toEqual([{ n: 2 }])
  })

  it.each([401, 403, 404])('answered %i: the page renders again, nothing lands and nothing is asked again', async (status) => {
    routes.answer(BOARD, { error: 'no' }, status)
    await mount()
    await settle(120_000)
    expect(h.refresh).toHaveBeenCalledTimes(1)
    expect(applied).toEqual([])
    expect(reads()).toBe(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    ['a server error', () => routes.answer(BOARD, { error: 'boom' }, 500)],
    ['no answer', () => (routes.offline = true)],
  ])('%s: asks again after 5, 10 then 20 s, until an answer comes', async (_, fail) => {
    fail()
    await mount()
    await settle()
    expect(reads()).toBe(1)
    await settle(4_999)
    expect(reads()).toBe(1)
    await settle(1)
    expect(reads()).toBe(2)
    await settle(9_999)
    expect(reads()).toBe(2)
    await settle(1)
    expect(reads()).toBe(3)
    routes.offline = false
    routes.answer(BOARD, { n: 7 })
    await settle(20_000)
    expect(reads()).toBe(4)
    expect(applied).toEqual([{ n: 7 }])
    expect(h.refresh).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('after an answer, the next failure waits 5 s again', async () => {
    routes.answer(BOARD, { error: 'boom' }, 500)
    await mount()
    await settle(5_000)
    expect(reads()).toBe(2)
    routes.answer(BOARD, { n: 1 })
    await settle(10_000)
    expect(reads()).toBe(3)
    routes.answer(BOARD, { error: 'boom' }, 500)
    revision.moved(W)
    await settle()
    expect(reads()).toBe(4)
    await settle(5_000)
    expect(reads()).toBe(5)
  })

  it('a read on a revision move takes the place of a pending retry', async () => {
    routes.answer(BOARD, { error: 'boom' }, 500)
    await mount()
    await settle()
    routes.answer(BOARD, { n: 3 })
    revision.moved(W)
    await settle()
    expect(applied).toEqual([{ n: 3 }])
    await settle(120_000)
    expect(reads()).toBe(2)
  })

  describe('with a hold (the board during a drag)', () => {
    it('an answer waits for the view to let it land', async () => {
      await mount({ hold: true })
      await settle()
      expect(applied).toEqual([])
      expect(held).toHaveLength(1)
      held[0]()
      expect(applied).toEqual([{ n: 1 }])
    })

    it('a held answer is dropped when the view shows a change of its own before it lands', async () => {
      await mount({ hold: true })
      await settle()
      handle.edited()
      held[0]()
      expect(applied).toEqual([])
    })

    it('a held answer is dropped once the view is gone', async () => {
      const view = await mount({ hold: true })
      await settle()
      await view.unmount()
      held[0]()
      expect(applied).toEqual([])
    })
  })

  it('gone: the read in flight is aborted, its answer dropped, and nothing is asked again', async () => {
    routes.hold = true
    const view = await mount()
    await view.unmount()
    expect(routes.signals[0]?.aborted).toBe(true)
    routes.release()
    await settle(120_000)
    expect(applied).toEqual([])
    expect(reads()).toBe(1)
    expect(h.refresh).not.toHaveBeenCalled()
  })

  it('a replaced read that fails late asks nothing again', async () => {
    routes.answer(BOARD, { error: 'boom' }, 500)
    routes.hold = true
    await mount()
    routes.answer(BOARD, { n: 2 })
    revision.moved(W)
    await settle()
    routes.release([1, 0])
    await settle()
    expect(applied).toEqual([{ n: 2 }])
    expect(vi.getTimerCount()).toBe(0)
    await settle(120_000)
    expect(reads()).toBe(2)
  })

  it('gone while a failing read is in flight: nothing is asked again', async () => {
    routes.answer(BOARD, { error: 'boom' }, 500)
    routes.hold = true
    const view = await mount()
    await view.unmount()
    routes.release()
    await settle()
    expect(vi.getTimerCount()).toBe(0)
    await settle(120_000)
    expect(reads()).toBe(1)
  })

  it('gone while waiting to ask again: nothing is asked', async () => {
    routes.answer(BOARD, { error: 'boom' }, 500)
    const view = await mount()
    await settle()
    await view.unmount()
    expect(vi.getTimerCount()).toBe(0)
    await settle(120_000)
    expect(reads()).toBe(1)
  })

  it('refetch() reads now and resolves once the answer has landed; after the view is gone it asks nothing', async () => {
    const view = await mount()
    await settle()
    routes.answer(BOARD, { n: 5 })
    await handle.refetch()
    expect(applied).toEqual([{ n: 1 }, { n: 5 }])
    const { refetch } = handle
    await view.unmount()
    await refetch()
    expect(reads()).toBe(2)
  })

  it('new callbacks take over without a read of their own', async () => {
    const view = await mount()
    await settle()
    const later: Answer[] = []
    await view.rerender(createElement(Probe, { onAnswer: (a) => later.push(a) }))
    await settle()
    expect(reads()).toBe(1)
    routes.answer(BOARD, { n: 2 })
    revision.moved(W)
    await settle()
    expect(applied).toEqual([{ n: 1 }])
    expect(later).toEqual([{ n: 2 }])
  })

  it('another route or workspace: reads that one, and a late answer for the old one is dropped', async () => {
    routes.hold = true
    const view = await mount()
    routes.answer('/api/w/workspace-v/timeline', { n: 9 })
    await view.rerender(createElement(Probe, { workspaceId: 'workspace-v', route: 'timeline' }))
    expect(routes.calls).toEqual([BOARD, '/api/w/workspace-v/timeline'])
    expect(revision.listening(W)).toBe(0)
    expect(revision.listening('workspace-v')).toBe(1)
    routes.release([1, 0])
    await settle()
    expect(applied).toEqual([{ n: 9 }])
  })
})
