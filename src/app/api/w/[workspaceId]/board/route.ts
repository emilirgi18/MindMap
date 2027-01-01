import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as board from '@/server/repos/board'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/board: { columns, cards }, the cards being the
// notes the member may see, with their tags. no-store; 401 signed out, 404
// for anyone who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, (r) => board.read(r)))
}
