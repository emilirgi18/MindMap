// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type { Graph } from '@/lib/data/types'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'

// The note's linked graph on the workspace's graph route (DL-T26): the 2D
// library is a stub that keeps what it's handed.
type Drawn = { graphData: { nodes: { id: string; name: string; hop: number }[]; links: { source: string; target: string }[] } }
const h = vi.hoisted(() => ({ drawn: null as Drawn | null }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }) }))
vi.mock('next/dynamic', () => ({
  default: () => (props: Drawn) => {
    h.drawn = props
    return null
  },
}))
vi.mock('@emilirgi/ui', () => ({ SegmentedControl: () => null }))

const { default: NoteGraphPanel } = await import('./NoteGraphPanel')

const W = 'workspace-w'
const GRAPH = `/api/w/${W}/graph`
const node = (id: string, title = id.toUpperCase()) => ({ id, title, restricted: false, folder_id: null })
const link = (source_id: string, target_id: string) => ({ source_id, target_id })
const drawn = () => h.drawn!.graphData.nodes.map((n) => [n.id, n.name, n.hop])

async function mount(graph: Graph) {
  routes.answer(GRAPH, graph)
  const view = await render(createElement(NoteGraphPanel, { noteId: 'a', workspaceId: W }))
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.drawn = null
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 300 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 300 })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
})
afterEach(async () => {
  await cleanUpViews()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
})

describe('NoteGraphPanel', () => {
  it('draws this note and the notes up to two links away, either way, from the graph route', async () => {
    await mount({
      nodes: [node('a'), node('b'), node('c', ''), node('d'), node('x')],
      links: [link('a', 'b'), link('b', 'c'), link('c', 'd'), link('x', 'a')],
    })
    expect(routes.calls).toEqual([GRAPH])
    expect(drawn()).toEqual([
      ['a', 'A', 0],
      ['b', 'B', 1],
      ['x', 'X', 1],
      ['c', 'Untitled', 2],
    ])
    expect(h.drawn!.graphData.links).toEqual([
      { source: 'a', target: 'b' },
      { source: 'a', target: 'x' },
      { source: 'b', target: 'c' },
    ])
  })

  it('reads the graph again when the workspace’s revision moves', async () => {
    const view = await mount({ nodes: [node('a'), node('b')], links: [] })
    expect(view.container.textContent).toContain('No links yet')
    routes.answer(GRAPH, { nodes: [node('a'), node('b')], links: [link('b', 'a')] })
    revision.moved(W)
    await settle()
    expect(drawn()).toEqual([
      ['a', 'A', 0],
      ['b', 'B', 1],
    ])
    expect(view.container.textContent).not.toContain('No links yet')
  })
})
