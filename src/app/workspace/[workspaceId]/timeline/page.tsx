import TimelineView, { type TimelineNote } from '@/components/timeline/TimelineView'
import * as timeline from '@/server/repos/timeline'
import { pageRead } from '@/server/services/pages'

export const dynamic = 'force-dynamic'

// The timeline, in order: the notes the member may see with their tags.
export default async function TimelinePage(props: { params: Promise<{ workspaceId: string }> }) {
  const { workspaceId } = await props.params
  const items = await pageRead(workspaceId, (r) => timeline.read(r))

  const notes: TimelineNote[] = items.map((n) => ({
    id: n.id,
    title: n.title,
    excerpt: n.excerpt,
    restricted: n.restricted,
    tags: [...n.tags],
    timeline_position: n.timeline_position,
  }))

  return <TimelineView initialNotes={notes} workspaceId={workspaceId} />
}
