import TimelineView from '@/components/timeline/TimelineView'
import * as timeline from '@/server/repos/timeline'
import { pageRead } from '@/server/services/pages'

export const dynamic = 'force-dynamic'

// The timeline, in order: the notes the member may see with their tags, as
// the timeline route answers them, which the view reads again on changes.
export default async function TimelinePage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const items = await pageRead(workspaceId, (r) => timeline.read(r))
  return <TimelineView initialNotes={[...items]} workspaceId={workspaceId} />
}
