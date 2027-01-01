import GraphPageClient from '@/components/graph/GraphPageClient'
import { type GraphNode, type GraphLink, type FolderLegendItem } from '@/components/graph/GraphView'
import * as foldersRepo from '@/server/repos/folders'
import * as links from '@/server/repos/links'
import { pageRead } from '@/server/services/pages'

export const dynamic = 'force-dynamic'

interface FolderRow { id: string; name: string; parent_id: string | null }

// DFS walk so legend shows parent → children in order
function buildLegend(folders: FolderRow[], parentId: string | null = null, depth = 0): FolderLegendItem[] {
  return folders
    .filter((f) => (f.parent_id ?? null) === parentId)
    .flatMap((f) => [{ id: f.id, name: f.name, depth }, ...buildLegend(folders, f.id, depth + 1)])
}

export default async function GraphPage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const [graph, folders] = await pageRead(workspaceId, (r) => Promise.all([links.graph(r), foldersRepo.list(r)]))

  const folderLegend = buildLegend([...folders])
  const hasUnfolderedNotes = graph.nodes.some((n) => !n.folder_id)

  const connectionCount: Record<string, number> = {}
  for (const link of graph.links) {
    connectionCount[link.source_id] = (connectionCount[link.source_id] ?? 0) + 1
    connectionCount[link.target_id] = (connectionCount[link.target_id] ?? 0) + 1
  }

  const nodes: GraphNode[] = graph.nodes.map((n) => ({
    id: n.id,
    name: n.title || 'Untitled',
    dmOnly: n.restricted,
    folderId: n.folder_id,
    val: Math.max(1, connectionCount[n.id] ?? 0),
  }))
  // Both ends of every link are among the nodes (links.graph).
  const graphLinks: GraphLink[] = graph.links.map((l) => ({ source: l.source_id, target: l.target_id }))

  return (
    <GraphPageClient
      initialNodes={nodes}
      initialLinks={graphLinks}
      workspaceId={workspaceId}
      folderLegend={folderLegend}
      hasUnfolderedNotes={hasUnfolderedNotes}
      atNodeLimit={graph.nodes.length === links.GRAPH_NOTE_LIMIT}
      nodeLimit={links.GRAPH_NOTE_LIMIT}
    />
  )
}
