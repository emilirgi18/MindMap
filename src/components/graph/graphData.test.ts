import { describe, expect, it } from 'vitest'
import type { GraphLink, GraphNode } from './GraphView'
import { endId, keepLayout, sameGraph, toGraphData } from './graphData'

const node = (id: string, val = 1, extra: Partial<GraphNode> = {}): GraphNode => ({
  id,
  name: id.toUpperCase(),
  restricted: false,
  folderId: null,
  val,
  ...extra,
})
const link = (source: string, target: string): GraphLink => ({ source, target })

describe('toGraphData', () => {
  it('a dot per note, sized by its links (at least 1), and a line per link', () => {
    const data = toGraphData({
      nodes: [
        { id: 'a', title: 'A', restricted: false, folder_id: 'f' },
        { id: 'b', title: 'B', restricted: true, folder_id: null },
        { id: 'c', title: '', restricted: false, folder_id: null },
      ],
      links: [
        { source_id: 'a', target_id: 'b' },
        { source_id: 'b', target_id: 'a' },
        { source_id: 'a', target_id: 'c' },
      ],
    })
    expect(data.nodes).toEqual([
      { id: 'a', name: 'A', restricted: false, folderId: 'f', val: 3 },
      { id: 'b', name: 'B', restricted: true, folderId: null, val: 2 },
      { id: 'c', name: 'Untitled', restricted: false, folderId: null, val: 1 },
    ])
    expect(data.links).toEqual([link('a', 'b'), link('b', 'a'), link('a', 'c')])
  })

  it('a note with no links is still a dot of size 1', () => {
    expect(toGraphData({ nodes: [{ id: 'a', title: 'A', restricted: false, folder_id: null }], links: [] }).nodes).toEqual([
      { id: 'a', name: 'A', restricted: false, folderId: null, val: 1 },
    ])
  })
})

describe('endId', () => {
  it('an end as the library leaves it, an id or its node object', () => {
    expect(endId('a')).toBe('a')
    expect(endId({ id: 'a' })).toBe('a')
  })
})

describe('sameGraph', () => {
  const nodes = [node('a', 2), node('b', 2)]
  const links = [link('a', 'b')]

  it('the same dots and lines, with the ends laid out as objects, are the same graph', () => {
    const laidOut = [{ source: { ...nodes[0], x: 1 }, target: { ...nodes[1], x: 2 } }] as unknown as GraphLink[]
    expect(sameGraph(nodes, laidOut, { nodes: [node('a', 2), node('b', 2)], links: [link('a', 'b')] })).toBe(true)
  })

  it.each<[string, GraphNode[], GraphLink[]]>([
    ['a dot more', [node('a', 2), node('b', 2), node('c')], [link('a', 'b')]],
    ['a dot less', [node('a', 2)], [link('a', 'b')]],
    ['a line more', [node('a', 2), node('b', 2)], [link('a', 'b'), link('b', 'a')]],
    ['a line moved', [node('a', 2), node('b', 2)], [link('b', 'a')]],
    ['a line moved at its source', [node('a', 2), node('b', 2)], [link('b', 'b')]],
    ['a line moved at its target', [node('a', 2), node('b', 2)], [link('a', 'a')]],
    ['another name', [node('a', 2, { name: 'Renamed' }), node('b', 2)], [link('a', 'b')]],
    ['restricted now', [node('a', 2, { restricted: true }), node('b', 2)], [link('a', 'b')]],
    ['another folder', [node('a', 2, { folderId: 'f' }), node('b', 2)], [link('a', 'b')]],
    ['another size', [node('a', 3), node('b', 2)], [link('a', 'b')]],
    ['another order', [node('b', 2), node('a', 2)], [link('a', 'b')]],
  ])('%s is another graph', (_, nextNodes, nextLinks) => {
    expect(sameGraph(nodes, links, { nodes: nextNodes, links: nextLinks })).toBe(false)
  })
})

describe('keepLayout', () => {
  it('the dots that stay keep where the library put them and take what changed; new ones come as they are', () => {
    const laidOut: GraphNode[] = [Object.assign(node('a'), { x: 1, y: 2, z: 3 }), Object.assign(node('gone'), { x: 9 })]
    const next = keepLayout(laidOut, [node('a', 2, { name: 'Renamed' }), node('c')])
    expect(next).toEqual([{ ...node('a', 2, { name: 'Renamed' }), x: 1, y: 2, z: 3 }, node('c')])
    expect(next[0]).not.toBe(laidOut[0])
  })
})
