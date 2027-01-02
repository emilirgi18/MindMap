'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import type { Graph } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'
import { readRoleColor } from '@/lib/roleColors'
import type { NodeObject, LinkObject } from 'react-force-graph-3d'
import { keepLayout, sameGraph, toGraphData } from './graphData'

const ForceGraph3D = dynamic(() => import('react-force-graph-3d'), {
  ssr: false,
  loading: () => <p className="grid h-full place-items-center text-small text-muted">Drawing the graph</p>,
})

/** Ink lines and rust dots, as the note's linked graph draws them; read from the theme on mount. */
type GraphColors = { line: string; dot: string }

// -----------------------------------------------------------------------
// Types
// -----------------------------------------------------------------------

export interface GraphNode {
  id: string
  name: string
  restricted: boolean
  folderId: string | null
  val: number
}

export interface GraphLink {
  source: string
  target: string
}

export interface FolderLegendItem {
  id: string
  name: string
  depth: number
}

export interface GraphCounts {
  notes: number
  links: number
}

interface Props {
  initialNodes: GraphNode[]
  initialLinks: GraphLink[]
  workspaceId: string
  hiddenFolderIds: Set<string>
  /** Told whenever the notes or links drawn change in number. */
  onCountsChange?: (counts: GraphCounts) => void
}

// -----------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------

export default function GraphView({
  initialNodes, initialLinks, workspaceId, hiddenFolderIds, onCountsChange,
}: Props) {
  const router = useRouter()
  const containerRef = useRef<HTMLDivElement>(null)
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 })
  const [nodes, setNodes] = useState<GraphNode[]>(initialNodes)
  const [links, setLinks] = useState<GraphLink[]>(initialLinks)
  const [colors, setColors] = useState<GraphColors | null>(null)

  useEffect(() => {
    setColors({ line: readRoleColor('line-strong'), dot: readRoleColor('action') })
  }, [])

  useEffect(() => {
    onCountsChange?.({ notes: nodes.length, links: links.length })
  }, [nodes.length, links.length, onCountsChange])

  // The graph route, read again whenever the workspace changes. An answer that
  // changes nothing is left alone, and the dots that stay keep their place.
  useWorkspaceData<Graph>(workspaceId, 'graph', (graph) => {
    const next = toGraphData(graph)
    if (sameGraph(nodes, links, next)) return
    setNodes((previous) => keepLayout(previous, next.nodes))
    setLinks(next.links)
  })

  // The canvas follows its box, which changes with the window and the sidebar.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const update = () => setDimensions({ width: el.clientWidth, height: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const handleNodeClick = useCallback(
    (node: NodeObject) => { router.push(`/workspace/${workspaceId}/note/${node.id as string}`) },
    [router, workspaceId]
  )

  const nodeLabel = useCallback((node: NodeObject) => node.name as string, [])

  const nodeVisibility = useCallback(
    (node: NodeObject) => !hiddenFolderIds.has((node.folderId as string | null) ?? '__no-folder__'),
    [hiddenFolderIds]
  )

  const linkVisibility = useCallback(
    (link: LinkObject) => {
      const src = typeof link.source === 'object' && link.source !== null ? link.source as NodeObject : null
      const tgt = typeof link.target === 'object' && link.target !== null ? link.target as NodeObject : null
      return (
        !hiddenFolderIds.has((src?.folderId as string | null | undefined) ?? '__no-folder__') &&
        !hiddenFolderIds.has((tgt?.folderId as string | null | undefined) ?? '__no-folder__')
      )
    },
    [hiddenFolderIds]
  )

  return (
    <div ref={containerRef} className="h-full w-full">
      {dimensions.width > 0 && colors && (
        <ForceGraph3D
          graphData={{ nodes, links }}
          width={dimensions.width}
          height={dimensions.height}
          backgroundColor="rgba(0, 0, 0, 0)"
          nodeLabel={nodeLabel}
          nodeColor={() => colors.dot}
          nodeVal={(node: NodeObject) => node.val as number}
          nodeVisibility={nodeVisibility}
          linkVisibility={linkVisibility}
          onNodeClick={handleNodeClick}
          linkColor={() => colors.line}
          linkOpacity={1}
          nodeOpacity={0.95}
          showNavInfo={false}
        />
      )}
      {/* The library's own hint is 10px and grey: the same words in the theme's */}
      <p className="pointer-events-none absolute right-3 top-3 text-label text-muted">
        <span className="pointer-coarse:hidden">Drag to turn · scroll to zoom · right-drag to move</span>
        <span className="hidden pointer-coarse:inline">Drag to turn · pinch to zoom</span>
      </p>
    </div>
  )
}
