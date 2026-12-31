import { redirect } from 'next/navigation'
import { EmptyState } from '@emilirgi/ui'
import { NewNoteButton } from '@/components/notes/NewNoteButton'
import { createClient } from '@/lib/supabase/server'

// Redirect to the most-recently-updated note, or show an empty state.
// The sidebar layout already verifies workspace membership.
export default async function WorkspacePage(props: { params: Promise<{ workspaceId: string }> }) {
  const params = await props.params
  const { workspaceId } = params
  const supabase = await createClient()

  const { data: note } = await supabase
    .from('notes')
    .select('id')
    .eq('workspace_id', workspaceId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .single()

  if (note) redirect(`/workspace/${workspaceId}/note/${note.id}`)

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
      <EmptyState size="page" title="No notes yet" action={<NewNoteButton workspaceId={workspaceId} />}>
        Start one here, or with New note in the sidebar. Notes you link together show up on the graph.
      </EmptyState>
    </div>
  )
}
