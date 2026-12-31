import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import GraphPageClient from '@/components/graph/GraphPageClient'
import { type GraphNode, type GraphLink, type FolderLegendItem } from '@/components/graph/GraphView'

export const dynamic = 'force-dynamic'

const NODE_LIMIT = 500

interface FolderRow { id: string; name: string; parent_id: string | null }

// DFS walk so legend shows parent → children in order
function buildLegend(folders: FolderRow[], parentId: string | null = null, depth = 0): FolderLegendItem[] {
  return folders
    .filter((f) => (f.parent_id ?? null) === parentId)
    .flatMap((f) => [{ id: f.id, name: f.name, depth }, ...buildLegend(folders, f.id, depth + 1)])
}

export default async function GraphPage(props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params
  const { workspaceId } = params
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) notFound()

  const { data: role } = await supabase.rpc('workspace_role', {
    p_workspace_id: workspaceId,
  })
  if (!role) notFound()

  const [{ data: notesData }, { data: foldersData }] = await Promise.all([
    supabase
      .from('notes')
      .select('id, title, dm_only, folder_id')
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null)
      .order('updated_at', { ascending: false })
      .limit(NODE_LIMIT),
    supabase
      .from('folders')
      .select('id, name, parent_id')
      .eq('workspace_id', workspaceId),
  ])

  const rawNotes = notesData ?? []
  const noteIds = rawNotes.map((n) => n.id)
  const folders = foldersData ?? []

  const folderLegend = buildLegend(folders)
  const hasUnfolderedNotes = rawNotes.some((n) => !n.folder_id)

  const { data: linksData } =
    noteIds.length > 0
      ? await supabase
          .from('note_links')
          .select('source_id, target_id')
          .in('source_id', noteIds)
      : { data: [] }

  const connectionCount: Record<string, number> = {}
  for (const link of linksData ?? []) {
    connectionCount[link.source_id] = (connectionCount[link.source_id] ?? 0) + 1
    connectionCount[link.target_id] = (connectionCount[link.target_id] ?? 0) + 1
  }

  const nodes: GraphNode[] = rawNotes.map((n) => ({
    id: n.id,
    name: n.title || 'Untitled',
    dmOnly: n.dm_only,
    folderId: n.folder_id ?? null,
    val: Math.max(1, connectionCount[n.id] ?? 0),
  }))

  const nodeIdSet = new Set(noteIds)
  const links: GraphLink[] = (linksData ?? [])
    .filter((l) => nodeIdSet.has(l.source_id) && nodeIdSet.has(l.target_id))
    .map((l) => ({ source: l.source_id, target: l.target_id }))

  return (
    <GraphPageClient
      initialNodes={nodes}
      initialLinks={links}
      workspaceId={workspaceId}
      folderLegend={folderLegend}
      hasUnfolderedNotes={hasUnfolderedNotes}
      atNodeLimit={rawNotes.length === NODE_LIMIT}
      nodeLimit={NODE_LIMIT}
    />
  )
}
