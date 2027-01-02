'use client'

import { useState, useMemo } from 'react'
import { Badge, EmptyState, ListView, ListViewItem, PageHeader, reorderItems, toast, type ReorderEvent } from '@emilirgi/ui'
import { RestrictedIcon } from '@/components/icons'
import { useWorkspaceAccess } from '@/components/shell/workspaceAccess'
import { reorderTimeline } from '@/lib/actions/timeline'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { TimelineItem } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'

/** A note on the timeline, as the timeline route answers it (GET /api/w/[id]/timeline). */
export type TimelineNote = TimelineItem

interface Props {
  initialNotes: TimelineNote[]
  workspaceId: string
}

/** Tags shown on a row; the rest are counted. */
const SHOWN_TAGS = 2

/** The workspace's timeline, in order. Someone who can't write (a viewer) can't move its rows. */
export default function TimelineView({ initialNotes, workspaceId }: Props) {
  const { canWrite } = useWorkspaceAccess()
  // In order, as the route answers them.
  const [notes, setNotes] = useState(initialNotes)

  // The timeline route, read again whenever the workspace changes.
  const { edited } = useWorkspaceData<{ items: TimelineItem[] }>(workspaceId, 'timeline', ({ items }) => setNotes([...items]))

  /** After a write that landed: this tab's views and the workspace's other tabs read again. */
  function broadcast() {
    notifyWorkspaceChanged(workspaceId)
  }

  // The new order shows at once and is numbered afresh (0, 1000, 2000...), as before.
  function onReorder(event: ReorderEvent) {
    const previous = notes
    const reordered = reorderItems(notes, event)
    edited()
    setNotes(reordered)
    reorderTimeline(workspaceId, reordered.map((n) => n.id)).then((result) => {
      if (result.error) {
        toast({ title: 'The timeline could not be reordered', tone: 'danger' })
        setNotes(previous)
        return
      }
      broadcast()
    })
  }

  const order = useMemo(() => new Map(notes.map((n, i) => [n.id, i + 1])), [notes])

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeader
        title="Timeline"
        description={`${notes.length} ${notes.length === 1 ? 'event' : 'events'}`}
        className="shrink-0 px-4 pt-4 md:px-6 md:pt-6"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 pt-6 md:px-6">
        {notes.length === 0 ? (
          <EmptyState title="Nothing on the timeline yet" size="page">
            {canWrite ? 'Put notes on it with the On the timeline switch on each note, then drag them into order.' : undefined}
          </EmptyState>
        ) : (
          <ListView
            aria-label="Timeline"
            items={notes}
            onReorder={canWrite ? onReorder : undefined}
            dependencies={[order]}
            className="max-w-3xl"
          >
            {(note) => {
              const title = note.title || 'Untitled'
              const ex = note.excerpt
              const more = note.tags.length - SHOWN_TAGS
              return (
                <ListViewItem
                  id={note.id}
                  href={`/workspace/${workspaceId}/note/${note.id}`}
                  textValue={title}
                  start={
                    <span aria-hidden="true" className="w-6 text-right text-small text-muted tabular-nums">
                      {order.get(note.id)}
                    </span>
                  }
                  title={
                    <>
                      {title}
                      {note.restricted && (
                        <span className="ml-1.5 inline-flex align-[-2px] text-muted">
                          <RestrictedIcon />
                          <span className="sr-only">, restricted</span>
                        </span>
                      )}
                    </>
                  }
                  description={ex || undefined}
                  end={
                    note.tags.length > 0 ? (
                      <span className="hidden items-center gap-1 sm:flex">
                        {note.tags.slice(0, SHOWN_TAGS).map((tag) => (
                          <Badge key={tag} size="sm">
                            {tag}
                          </Badge>
                        ))}
                        {more > 0 && <span className="text-label text-muted tabular-nums">+{more}</span>}
                      </span>
                    ) : undefined
                  }
                />
              )
            }}
          </ListView>
        )}
      </div>
    </div>
  )
}
