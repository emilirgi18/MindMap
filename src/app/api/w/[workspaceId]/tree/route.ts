import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import { readAsCurrentUser, readTree } from '@/server/services/reads'

// GET /api/w/[workspaceId]/tree: the sidebar's { folders, notes, tags }.
// The notes are the latest edited (at most TREE_NOTE_LIMIT) the member may
// see, and tags are theirs only. no-store; 401 signed out, 404 for anyone
// who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, readTree))
}
