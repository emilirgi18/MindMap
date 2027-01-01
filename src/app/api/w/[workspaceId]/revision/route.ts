import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import { revisionForCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/revision: { revision }, which every write to the
// workspace moves. Each open tab polls it (ADR-008) and refetches its views
// when it changes. One query, no-store; 401 signed out, 404 for anyone who
// can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => revisionForCurrentUser(workspaceId))
}
