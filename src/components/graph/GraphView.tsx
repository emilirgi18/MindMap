'use client'

import { useEffect, useRef, useState, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'
import { createClient } from '@/lib/supabase/client'
import { readRoleColor } from '@/lib/roleColors'
import { freshChannelName, onWorkspaceRefresh } from '@/lib/workspaceSync'
import type { NodeObject, LinkObject } from 'react-force-graph-3d'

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
  dmOnly: boolean
  folderId: string | null
  val: number
}

export interface GraphLink {
  source: string
  target: string
}

// After the force simulation runs, the library mutates link.source/target
// from string IDs to the actual node objects.
type RuntimeNode = GraphNode & { x?: number; y?: number; z?: number }
type RuntimeLink = { source: RuntimeNode | string; target: RuntimeNode | string }

type NoteRow = { id: string; title: string; dm_only: boolean; folder_id: string | null; deleted_at: string | null }
type LinkRow  = { source_id: string; target_id: string }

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
  /** The most notes drawn, the latest edited first, as the page loads them. */
  nodeLimit: number
  hiddenFolderIds: Set<string>
  /** Told whenever the notes or links drawn change in number. */
  onCountsChange?: (counts: GraphCounts) => void
}

// -----------------------------------------------------------------------
// Component
// -----------------------------------------------------------------------

export default function GraphView({
  initialNodes, initialLinks, workspaceId, nodeLimit, hiddenFolderIds, onCountsChange,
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

  const fetchGraph = useCallback(async () => {
    const supabase = createClient()
    const [{ data: notesData }, { data: linksData }] = await Promise.all([
      supabase
        .from('notes')
        .select('id, title, dm_only, folder_id')
        .eq('workspace_id', workspaceId)
        .is('deleted_at', null)
        .order('updated_at', { ascending: false })
        .limit(nodeLimit),
      supabase.from('note_links').select('source_id, target_id'),
    ])
    if (!notesData) return
    const noteIdSet = new Set(notesData.map((n) => n.id))
    const linkRows = (linksData ?? []).filter(
      (l) => noteIdSet.has(l.source_id) && noteIdSet.has(l.target_id),
    )
    const connectionCount = new Map<string, number>()
    for (const l of linkRows) {
      connectionCount.set(l.source_id, (connectionCount.get(l.source_id) ?? 0) + 1)
      connectionCount.set(l.target_id, (connectionCount.get(l.target_id) ?? 0) + 1)
    }
    setNodes(notesData.map((n) => ({
      id: n.id,
      name: n.title || 'Untitled',
      dmOnly: n.dm_only,
      folderId: n.folder_id ?? null,
      val: Math.max(1, connectionCount.get(n.id) ?? 1),
    })))
    setLinks(linkRows.map((l) => ({ source: l.source_id, target: l.target_id })))
  }, [workspaceId, nodeLimit])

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

  useEffect(() => {
    fetchGraph()
    const timer = setTimeout(fetchGraph, 2000)
    return () => clearTimeout(timer)
  }, [workspaceId, fetchGraph])

  useEffect(() => onWorkspaceRefresh(workspaceId, () => fetchGraph()), [workspaceId, fetchGraph])

  useEffect(() => {
    const supabase = createClient()

    // Database changes on a channel of this view's own. Refresh broadcasts
    // use the workspace's shared channel (onWorkspaceRefresh above or below).
    const channel = supabase
      .channel(freshChannelName(`graph-db-${workspaceId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notes', filter: `workspace_id=eq.${workspaceId}` },
        (payload) => {
          const { eventType } = payload
          const row = (payload.new ?? {}) as Partial<NoteRow>
          const oldRow = (payload.old ?? {}) as Partial<NoteRow>

          const removeNode = (id: string) => {
            setNodes((prev) => prev.filter((n) => n.id !== id))
            setLinks((prev) => (prev as unknown as RuntimeLink[]).filter((l) => {
              const src = typeof l.source === 'object' ? l.source.id : l.source
              const tgt = typeof l.target === 'object' ? l.target.id : l.target
              return src !== id && tgt !== id
            }) as unknown as GraphLink[])
          }

          if (eventType === 'DELETE') { if (oldRow.id) removeNode(oldRow.id); return }
          if (row.deleted_at) { if (row.id) removeNode(row.id); return }

          if (!row.id) return
          // Capture narrowed values before entering the closure
          const nodeId = row.id
          const nodeName = row.title || 'Untitled'
          const nodeDmOnly = !!row.dm_only
          const nodeFolderId = row.folder_id ?? null
          setNodes((prev) => {
            const exists = prev.some((n) => n.id === nodeId)
            if (exists) {
              return prev.map((n) => n.id === nodeId
                ? { ...n, name: nodeName, dmOnly: nodeDmOnly, folderId: nodeFolderId }
                : n)
            }
            return [...prev, { id: nodeId, name: nodeName, dmOnly: nodeDmOnly, folderId: nodeFolderId, val: 1 }]
          })
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'note_links' },
        (payload) => {
          const { eventType } = payload
          const row = (payload.new ?? {}) as Partial<LinkRow>
          const oldRow = (payload.old ?? {}) as Partial<LinkRow>

          if (eventType === 'INSERT' && row.source_id && row.target_id) {
            const { source_id: srcId, target_id: tgtId } = row as LinkRow
            setNodes((prev) => prev.map((n) =>
              n.id === srcId || n.id === tgtId ? { ...n, val: n.val + 1 } : n,
            ))
            setLinks((prev) => {
              const dup = (prev as unknown as RuntimeLink[]).some((l) => {
                const src = typeof l.source === 'object' ? l.source.id : l.source
                const tgt = typeof l.target === 'object' ? l.target.id : l.target
                return src === srcId && tgt === tgtId
              })
              return dup ? prev : [...prev, { source: srcId, target: tgtId }]
            })
          } else if (eventType === 'DELETE' && oldRow.source_id && oldRow.target_id) {
            const { source_id: srcId, target_id: tgtId } = oldRow as LinkRow
            setNodes((prev) => prev.map((n) =>
              n.id === srcId || n.id === tgtId
                ? { ...n, val: Math.max(1, n.val - 1) }
                : n,
            ))
            setLinks((prev) => (prev as unknown as RuntimeLink[]).filter((l) => {
              const src = typeof l.source === 'object' ? l.source.id : l.source
              const tgt = typeof l.target === 'object' ? l.target.id : l.target
              return !(src === srcId && tgt === tgtId)
            }) as unknown as GraphLink[])
          }
        },
      )
      .subscribe()

    return () => { void supabase.removeChannel(channel) }
  }, [workspaceId])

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
