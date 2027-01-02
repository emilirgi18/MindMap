import { redirect } from 'next/navigation'
import { EmptyState } from '@emilirgi/ui'
import { NewNoteButton } from '@/components/notes/NewNoteButton'
import * as notes from '@/server/repos/notes'
import { pageRead } from '@/server/services/pages'

// Opens the most recently edited note the member may see, or shows an empty
// state. The trash and restricted notes an editor can't see are passed over.
// Only someone who can write is offered a new note.
export default async function WorkspacePage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const { note, canCreate } = await pageRead(workspaceId, async (r) => {
    const [latest] = await notes.listTree(r)
    return { note: latest, canCreate: r.can('note.create') }
  })

  if (note) redirect(`/workspace/${workspaceId}/note/${note.id}`)

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      {canCreate ? (
        <EmptyState size="page" title="No notes yet" action={<NewNoteButton workspaceId={workspaceId} />}>
          Start one here, or with New note in the sidebar. Notes you link together show up on the graph.
        </EmptyState>
      ) : (
        <EmptyState size="page" title="No notes yet">
          Notes show here once someone in the workspace writes one.
        </EmptyState>
      )}
    </div>
  )
}
