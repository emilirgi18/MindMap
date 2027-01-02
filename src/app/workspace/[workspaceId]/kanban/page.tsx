import KanbanView from '@/components/kanban/KanbanView'
import * as board from '@/server/repos/board'
import { pageRead } from '@/server/services/pages'

export const dynamic = 'force-dynamic'

// The board: its columns, and the cards the member may see with their tags,
// as the board route answers them, which the view reads again on changes.
export default async function KanbanPage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const { columns, cards } = await pageRead(workspaceId, (r) => board.read(r))
  return <KanbanView initialColumns={[...columns]} initialNotes={[...cards]} workspaceId={workspaceId} />
}
