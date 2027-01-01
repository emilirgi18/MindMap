import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as links from '@/server/repos/links'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/notes/[noteId]/links: { links, backlinks }, the
// notes this one links to and those linking to it, sorted by title. Only
// notes the member may see. no-store; 401 signed out, 404 when the member
// can't see the workspace or the note.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string; noteId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId, noteId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, (r) => links.forNote(r, noteId)))
}
