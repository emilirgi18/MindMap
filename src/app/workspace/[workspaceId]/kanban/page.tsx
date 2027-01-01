import KanbanView, { type BoardNote } from '@/components/kanban/KanbanView'
import * as board from '@/server/repos/board'
import { pageRead } from '@/server/services/pages'

export const dynamic = 'force-dynamic'

// The board: its columns, and the cards the member may see with their tags.
export default async function KanbanPage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const { columns, cards } = await pageRead(workspaceId, (r) => board.read(r))

  const notes: BoardNote[] = cards.map((c) => ({
    id: c.id,
    title: c.title,
    excerpt: c.excerpt,
    restricted: c.restricted,
    tags: [...c.tags],
    kanban_column_id: c.kanban_column_id,
    kanban_position: c.kanban_position,
  }))

  return <KanbanView initialColumns={[...columns]} initialNotes={notes} workspaceId={workspaceId} />
}
