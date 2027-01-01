import NoteView from '@/components/editor/NoteView'
import * as board from '@/server/repos/board'
import * as notes from '@/server/repos/notes'
import { pageAccount, pageRead } from '@/server/services/pages'

// A note the member may see, in this workspace and outside the trash: its
// stored document, where it sits on the board and the timeline, and what
// this member may do with it (can()). 404 for anything else, a note of
// another workspace under this one's address among them.
export default async function NotePage(props: { params: Promise<{ workspaceId: string; noteId: string }> }) {
  const { workspaceId, noteId } = await props.params
  const account = await pageAccount()
  const { note, placement, workspace, canEdit, canRestrict } = await pageRead(workspaceId, async (r) => {
    const [content, where] = await Promise.all([notes.get(r, noteId), board.forNote(r, noteId)])
    return {
      note: content,
      placement: where,
      workspace: r.workspaceId,
      canEdit: r.can('note.edit', { restricted: content.restricted }),
      canRestrict: r.can('note.restrict'),
    }
  })

  return (
    <NoteView
      key={note.id}
      note={{
        ...note,
        workspace_id: workspace,
        kanban_column_id: placement.kanban_column_id,
        on_timeline: placement.on_timeline,
      }}
      canEdit={canEdit}
      canRestrict={canRestrict}
      profile={{ id: account.id, full_name: account.name, email: account.email }}
      kanbanColumns={[...placement.columns]}
    />
  )
}
