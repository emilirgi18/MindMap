'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { createClient } from '@/lib/supabase/client'
import { SegmentedControl } from '@emilirgi/ui'
import { useWorkspaceRevision } from '@/lib/data/revision'
import { readRoleColor, withAlpha } from '@/lib/roleColors'
import { useInspectorIsColumn, useShellInspector } from '@/components/shell/shellInspector'
import type { NodeObject } from 'react-force-graph-2d'

const ForceGraph2D = dynamic(() => import('react-force-graph-2d'), {
  ssr: false,
  loading: () => <p className="grid h-full place-items-center text-small text-muted">Drawing the graph</p>,
})

interface Props {
  noteId: string
  workspaceId: string
}

interface EgoNode {
  id: string
  name: string
  hop: number
  val: number
}

interface EgoLink {
  source: string
  target: string
}

const DEPTH_OPTIONS = [2, 3, 4] as const

// Every note is a rust dot (the signature), fainter the further it is from this one.
const HOP_OPACITY = [1, 0.8, 0.55, 0.35]

type GraphColors = { line: string; dot: string }

// BFS over the undirected link graph, capped at `depth` hops from `rootId`.
function buildEgoGraph(
  rootId: string,
  noteTitles: Map<string, string>,
  adjacency: Map<string, Set<string>>,
  depth: number,
): { nodes: EgoNode[]; links: EgoLink[] } {
  const hopOf = new Map<string, number>([[rootId, 0]])
  const queue: string[] = [rootId]

  while (queue.length > 0) {
    const current = queue.shift() as string
    const hop = hopOf.get(current) ?? 0
    if (hop >= depth) continue
    for (const neighbor of Array.from(adjacency.get(current) ?? [])) {
      if (hopOf.has(neighbor)) continue
      hopOf.set(neighbor, hop + 1)
      queue.push(neighbor)
    }
  }

  const nodes: EgoNode[] = Array.from(hopOf.entries()).map(([id, hop]) => ({
    id,
    name: noteTitles.get(id) ?? 'Untitled',
    hop,
    val: hop === 0 ? 6 : Math.max(1, 4 - hop),
  }))

  const links: EgoLink[] = []
  const seen = new Set<string>()
  for (const id of Array.from(hopOf.keys())) {
    for (const neighbor of Array.from(adjacency.get(id) ?? [])) {
      if (!hopOf.has(neighbor)) continue
      const key = [id, neighbor].sort().join('|')
      if (seen.has(key)) continue
      seen.add(key)
      links.push({ source: id, target: neighbor })
    }
  }

  return { nodes, links }
}

/**
 * The notes linked to this one, a few links away, drawn in the shell's inspector. In the column it
 * carries its own heading; the sheet on smaller screens has the title already.
 */
export default function NoteGraphPanel({ noteId, workspaceId }: Props) {
  const router = useRouter()
  const inspector = useShellInspector()
  const inColumn = useInspectorIsColumn()
  const containerRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [depth, setDepth] = useState<number>(DEPTH_OPTIONS[0])
  const [noteTitles, setNoteTitles] = useState<Map<string, string>>(new Map())
  const [adjacency, setAdjacency] = useState<Map<string, Set<string>>>(new Map())
  const [colors, setColors] = useState<GraphColors | null>(null)

  useEffect(() => {
    setColors({ line: readRoleColor('line-strong'), dot: readRoleColor('action') })
  }, [])

  const fetchGraph = useCallback(async () => {
    const supabase = createClient()
    const [{ data: notesData }, { data: linksData }] = await Promise.all([
      supabase.from('notes').select('id, title').eq('workspace_id', workspaceId).is('deleted_at', null),
      supabase.from('note_links').select('source_id, target_id'),
    ])
    if (!notesData) return
    const idSet = new Set(notesData.map((n) => n.id))
    const titles = new Map(notesData.map((n) => [n.id, n.title || 'Untitled']))
    const adj = new Map<string, Set<string>>()
    const addEdge = (a: string, b: string) => {
      if (!adj.has(a)) adj.set(a, new Set())
      adj.get(a)!.add(b)
    }
    for (const l of linksData ?? []) {
      if (!idSet.has(l.source_id) || !idSet.has(l.target_id)) continue
      addEdge(l.source_id, l.target_id)
      addEdge(l.target_id, l.source_id)
    }
    setNoteTitles(titles)
    setAdjacency(adj)
  }, [workspaceId])

  useEffect(() => {
    fetchGraph()
  }, [fetchGraph])

  // Links made or removed anywhere in the workspace move its revision: read the graph again.
  useWorkspaceRevision(workspaceId, () => void fetchGraph())

  // The panel changes size with the window and between the phone and desktop layouts.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setDimensions({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const { nodes, links } = buildEgoGraph(noteId, noteTitles, adjacency, depth)

  const handleNodeClick = useCallback(
    (node: NodeObject) => {
      if (node.id === noteId) return
      // A sheet covers the page, so it closes to show the note; the column stays.
      if (!inColumn) inspector?.setOpen(false)
      router.push(`/workspace/${workspaceId}/note/${node.id as string}`)
    },
    [router, workspaceId, noteId, inColumn, inspector],
  )

  const nodeColor = useCallback(
    (node: NodeObject) =>
      colors ? withAlpha(colors.dot, HOP_OPACITY[Math.min(node.hop as number, HOP_OPACITY.length - 1)]) : '',
    [colors],
  )

  const nodeLabel = useCallback((node: NodeObject) => node.name as string, [])

  const alone = nodes.length <= 1

  return (
    <div className={`flex h-full min-h-80 flex-col gap-3 ${inColumn ? 'p-4' : ''}`}>
      {inColumn && <h2 className="font-sans text-small font-medium text-ink">Linked graph</h2>}
      <div className="flex shrink-0 items-center justify-between gap-3">
        <span id={`depth-${noteId}`} className="text-small text-muted">Links away</span>
        <SegmentedControl
          aria-labelledby={`depth-${noteId}`}
          size="sm"
          items={DEPTH_OPTIONS.map((d) => ({ id: d, label: String(d) }))}
          selectedKey={depth}
          onSelectionChange={(key) => setDepth(Number(key))}
        />
      </div>
      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden rounded-box border border-line bg-surface">
        {dimensions.width > 0 && colors && (
          <ForceGraph2D
            graphData={{ nodes, links }}
            width={dimensions.width}
            height={dimensions.height}
            backgroundColor="rgba(0, 0, 0, 0)"
            nodeLabel={nodeLabel}
            nodeColor={nodeColor}
            nodeVal={(node: NodeObject) => node.val as number}
            onNodeClick={handleNodeClick}
            linkColor={() => colors.line}
          />
        )}
        {alone && (
          <p className="pointer-events-none absolute inset-x-0 bottom-4 px-4 text-center text-small text-muted">
            No links yet. Linked notes show here
          </p>
        )}
      </div>
    </div>
  )
}
