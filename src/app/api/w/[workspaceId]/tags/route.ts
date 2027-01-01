import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as tags from '@/server/repos/tags'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/tags: { names }, every tag on the notes the
// member may see, once each, sorted: the tag field's suggestions. no-store;
// 401 signed out, 404 for anyone who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, async (r) => ({ names: await tags.workspaceNames(r) })))
}
