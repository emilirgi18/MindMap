import { redirect } from 'next/navigation'
import { EmptyState } from '@emilirgi/ui'
import { NewNoteButton } from '@/components/notes/NewNoteButton'
import * as notes from '@/server/repos/notes'
import { pageRead } from '@/server/services/pages'

// Opens the most recently edited note the member may see, or shows an empty
// state. The trash and restricted notes an editor can't see are passed over.
export default async function WorkspacePage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const [note] = await pageRead(workspaceId, (r) => notes.listTree(r))

  if (note) redirect(`/workspace/${workspaceId}/note/${note.id}`)

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <EmptyState size="page" title="No notes yet" action={<NewNoteButton workspaceId={workspaceId} />}>
        Start one here, or with New note in the sidebar. Notes you link together show up on the graph.
      </EmptyState>
    </div>
  )
}
