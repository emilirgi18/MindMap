import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as timeline from '@/server/repos/timeline'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/timeline: { items }, in order, the notes the
// member may see with their tags. no-store; 401 signed out, 404 for anyone
// who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, async (r) => ({ items: await timeline.read(r) })))
}
