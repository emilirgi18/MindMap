// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import type { Graph } from '@/lib/data/types'
import { cleanUpViews, render, resetViews, revision, routes, settle } from '@/lib/data/testing/views'
import type { GraphLink, GraphNode } from './GraphView'
import { toGraphData } from './graphData'

// The graph on its route and the revision (DL-T25): the 3D library is a stub
// that keeps what it's handed, and mutates it as the library does.
type Drawn = { graphData: { nodes: GraphNode[]; links: GraphLink[] } }
const h = vi.hoisted(() => ({ drawn: null as Drawn | null }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {} }) }))
vi.mock('next/dynamic', () => ({
  default: () => (props: Drawn) => {
    h.drawn = props
    return null
  },
}))

const { default: GraphView } = await import('./GraphView')

const W = 'workspace-w'
const GRAPH = `/api/w/${W}/graph`
const note = (id: string, title = id.toUpperCase(), folder_id: string | null = null) => ({ id, title, restricted: false, folder_id })
const PAGE: Graph = { nodes: [note('a'), note('b')], links: [{ source_id: 'a', target_id: 'b' }] }
const answer = (graph: Graph) => routes.answer(GRAPH, graph)
const nodes = () => h.drawn!.graphData.nodes
const links = () => h.drawn!.graphData.links

let counts: { notes: number; links: number }[] = []

async function mount(page: Graph = PAGE) {
  answer(page)
  const { nodes: initialNodes, links: initialLinks } = toGraphData(page)
  const view = await render(
    createElement(GraphView, { workspaceId: W, initialNodes, initialLinks, hiddenFolderIds: new Set<string>(), onCountsChange: (c) => counts.push(c) }),
  )
  await settle()
  return view
}

beforeEach(() => {
  resetViews()
  h.drawn = null
  counts = []
  // jsdom lays nothing out: the canvas's box has a size, and nothing watches it
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 800 })
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 600 })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})
afterEach(async () => {
  await cleanUpViews()
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
})

describe('GraphView', () => {
  it('draws the page’s graph, then the graph route’s answer in its place', async () => {
    answer({ nodes: [note('a'), note('b'), note('c', '')], links: [{ source_id: 'a', target_id: 'c' }] })
    routes.hold = true
    const { nodes: initialNodes, links: initialLinks } = toGraphData(PAGE)
    await render(createElement(GraphView, { workspaceId: W, initialNodes, initialLinks, hiddenFolderIds: new Set<string>(), onCountsChange: (c) => counts.push(c) }))
    expect(nodes().map((n) => n.id)).toEqual(['a', 'b'])
    routes.release()
    await settle()
    expect(routes.calls).toEqual([GRAPH])
    expect(nodes().map((n) => [n.id, n.name, n.val])).toEqual([['a', 'A', 1], ['b', 'B', 1], ['c', 'Untitled', 1]])
    expect(links()).toEqual([{ source: 'a', target: 'c' }])
    expect(counts.at(-1)).toEqual({ notes: 3, links: 1 })
  })

  it('reads the graph again when the revision moves; the dots that stay keep their place', async () => {
    await mount()
    // the library lays the dots out on the objects it was handed
    Object.assign(nodes()[0], { x: 10, y: 20, z: 30 })
    answer({ nodes: [note('a', 'Renamed'), note('c')], links: [] })
    revision.moved(W)
    await settle()
    expect(nodes()).toEqual([
      { id: 'a', name: 'Renamed', restricted: false, folderId: null, val: 1, x: 10, y: 20, z: 30 },
      { id: 'c', name: 'C', restricted: false, folderId: null, val: 1 },
    ])
    expect(links()).toEqual([])
    expect(counts.at(-1)).toEqual({ notes: 2, links: 0 })
  })

  it('an answer that changes nothing leaves the drawing alone, the ends laid out as objects included', async () => {
    await mount()
    const before = h.drawn!.graphData
    // the library swaps a line's ends for its dots once it has laid them out
    before.links[0] = { source: before.nodes[0], target: before.nodes[1] } as unknown as GraphLink
    revision.moved(W)
    await settle()
    expect(routes.calls).toEqual([GRAPH, GRAPH])
    expect(nodes()).toBe(before.nodes)
    expect(links()).toBe(before.links)
  })
})
