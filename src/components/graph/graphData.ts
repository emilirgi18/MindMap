// The graph route's answer as the 3D view draws it: a dot per note, sized by
// its links (at least 1), and a line per link. Pure, for the graph page and
// the view alike (DL-T25).

import type { Graph } from '@/lib/data/types'
import type { GraphLink, GraphNode } from './GraphView'

export interface GraphData {
  nodes: GraphNode[]
  links: GraphLink[]
}

export function toGraphData(graph: Graph): GraphData {
  const connections = new Map<string, number>()
  for (const link of graph.links) {
    connections.set(link.source_id, (connections.get(link.source_id) ?? 0) + 1)
    connections.set(link.target_id, (connections.get(link.target_id) ?? 0) + 1)
  }
  return {
    nodes: graph.nodes.map((n) => ({
      id: n.id,
      name: n.title || 'Untitled',
      restricted: n.restricted,
      folderId: n.folder_id,
      val: Math.max(1, connections.get(n.id) ?? 0),
    })),
    // Both ends of every link are among the nodes (links.graph).
    links: graph.links.map((l) => ({ source: l.source_id, target: l.target_id })),
  }
}

/** A link's end, as an id: the 3D library swaps ids for its node objects once it has laid them out. */
export function endId(end: string | { id?: string | number }): string {
  return typeof end === 'object' ? String(end.id) : end
}

/** Whether the view already shows this: an answer that changes nothing doesn't restart the layout. */
export function sameGraph(nodes: readonly GraphNode[], links: readonly GraphLink[], next: GraphData): boolean {
  if (nodes.length !== next.nodes.length || links.length !== next.links.length) return false
  const drawn = (n: GraphNode) => `${n.id}\u0000${n.name}\u0000${n.restricted}\u0000${n.folderId}\u0000${n.val}`
  const line = (l: GraphLink) => `${endId(l.source)}\u0000${endId(l.target)}`
  return nodes.every((n, i) => drawn(n) === drawn(next.nodes[i])) && links.every((l, i) => line(l) === line(next.links[i]))
}

/** The next nodes, keeping where the library laid out the ones that stay, so the graph doesn't jump. */
export function keepLayout(previous: readonly GraphNode[], next: readonly GraphNode[]): GraphNode[] {
  const before = new Map(previous.map((n) => [n.id, n]))
  return next.map((n) => ({ ...before.get(n.id), ...n }))
}
