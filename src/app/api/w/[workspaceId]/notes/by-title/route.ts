import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as search from '@/server/repos/search'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/notes/by-title?title=<title>: { id }, the note a
// wikilink names: the one the member may see with exactly this title,
// ignoring case, or null when there is none or more than one. no-store; 401
// signed out, 404 for anyone who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  const title = request.nextUrl.searchParams.get('title')
  return toRouteResponse(() => readAsCurrentUser(workspaceId, async (r) => ({ id: await search.byTitle(r, title as string) })))
}
