import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as search from '@/server/repos/search'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/notes/search?q=<text>&exclude=<id>,<id>:
// { notes }, the notes the member may see whose title contains the text,
// most recently edited first, at most SEARCH_LIMIT. `exclude` leaves notes
// out, such as the note itself. For the link picker and wikilink
// suggestions. no-store; 400 without `q`, 401 signed out, 404 for anyone
// who can't see the workspace.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string }> }

export async function GET(request: NextRequest, props: Props) {
  const { workspaceId } = await props.params
  const query = request.nextUrl.searchParams
  const exclude = (query.get('exclude') ?? '').split(',').filter((id) => id !== '')
  return toRouteResponse(() =>
    readAsCurrentUser(workspaceId, async (r) => ({ notes: await search.titles(r, query.get('q') as string, { exclude }) })),
  )
}
