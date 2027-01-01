import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as links from '@/server/repos/links'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/graph: { nodes, links }, for the graph view and a
// note's graph panel. Only notes the member may see (at most
// GRAPH_NOTE_LIMIT), and links between two of them. no-store; 401 signed
// out, 404 for anyone who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, (r) => links.graph(r)))
}
