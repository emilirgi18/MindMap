import type { NextRequest } from 'next/server'
import { toRouteResponse } from '@/server/errors'
import * as board from '@/server/repos/board'
import { readAsCurrentUser } from '@/server/services/reads'

// GET /api/w/[workspaceId]/notes/[noteId]/board: { columns, kanban_column_id,
// on_timeline }, for the note's board panel: the board's columns, the
// note's column, and whether it is on the timeline. no-store; 401 signed
// out, 404 when the member can't see the workspace or the note.

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Props = { params: Promise<{ workspaceId: string; noteId: string }> }

export async function GET(_request: NextRequest, props: Props) {
  const { workspaceId, noteId } = await props.params
  return toRouteResponse(() => readAsCurrentUser(workspaceId, (r) => board.forNote(r, noteId)))
}
