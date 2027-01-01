import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as tags from '@/server/repos/tags'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/notes/[noteId]/tags: { names }, the note's tags,
// sorted. no-store; 401 signed out, 404 when the member can't see the
// workspace or the note.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string; noteId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId, noteId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, async (r) => ({ names: await tags.forNote(r, noteId) })))
}
