'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { Badge, EmptyState, ListView, ListViewItem, PageHeader, reorderItems, toast, type ReorderEvent } from '@emilirgi/ui'
import { RestrictedIcon } from '@/components/icons'
import { reorderTimeline } from '@/lib/actions/timeline'
import { createClient } from '@/lib/supabase/client'
import { freshChannelName, broadcastRefresh, onWorkspaceRefresh } from '@/lib/workspaceSync'
import { excerpt } from '@/lib/utils'
/**
 * A note on the timeline, as this view keeps it. The page sends `excerpt`;
 * the browser's own reads send `body` until they move onto the timeline
 * route (DL-T25).
 */
export interface TimelineNote {
  id: string
  title: string
  body?: string
  excerpt?: string
  restricted: boolean
  tags: string[]
  timeline_position: number | null
}

interface Props {
  initialNotes: TimelineNote[]
  workspaceId: string
}

/** Tags shown on a row; the rest are counted. */
const SHOWN_TAGS = 2

export default function TimelineView({ initialNotes, workspaceId }: Props) {
  const [notes, setNotes] = useState(
    [...initialNotes]
      .filter((n) => n.timeline_position !== null)
      .sort((a, b) => (a.timeline_position ?? 0) - (b.timeline_position ?? 0)),
  )

  const fetchNotes = useCallback(async () => {
    const supabase = createClient()
    const { data } = await supabase
      .from('notes')
      .select('id, title, body, dm_only, updated_at, kanban_column_id, kanban_position, timeline_position, folder_id')
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null)
      .not('timeline_position', 'is', null)
      .order('timeline_position', { ascending: true })
    if (!data) return
    if (data.length === 0) { setNotes([]); return }
    const noteIds = data.map((n) => n.id)
    const { data: tagData } = await supabase.from('tags').select('note_id, name').in('note_id', noteIds)
    const tagsMap = new Map<string, string[]>()
    for (const t of tagData ?? []) {
      const arr = tagsMap.get(t.note_id) ?? []
      arr.push(t.name)
      tagsMap.set(t.note_id, arr)
    }
    setNotes(
      data.map(
        (n): TimelineNote => ({
          id: n.id,
          title: n.title,
          body: n.body,
          restricted: n.dm_only,
          timeline_position: n.timeline_position,
          tags: tagsMap.get(n.id) ?? [],
        }),
      ),
    )
  }, [workspaceId])

  useEffect(() => {
    fetchNotes()
    const timer = setTimeout(fetchNotes, 2000)
    return () => clearTimeout(timer)
  }, [workspaceId, fetchNotes])

  useEffect(() => {
    const supabase = createClient()

    // Database changes on a channel of this view's own. Refresh broadcasts
    // use the workspace's shared channel (onWorkspaceRefresh above or below).
    const channel = supabase
      .channel(freshChannelName(`timeline-db-${workspaceId}`))
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notes', filter: `workspace_id=eq.${workspaceId}` },
        (payload) => {
          const { eventType } = payload
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const row = (payload.new ?? {}) as any
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const oldRow = (payload.old ?? {}) as any

          if (eventType === 'DELETE') {
            setNotes((prev) => prev.filter((n) => n.id !== oldRow.id))
            return
          }

          if (row.deleted_at || row.timeline_position === null) {
            setNotes((prev) => prev.filter((n) => n.id !== row.id))
            return
          }

          setNotes((prev) => {
            const exists = prev.some((n) => n.id === row.id)
            const patched: TimelineNote = exists
              ? { ...prev.find((n) => n.id === row.id)!, title: row.title, body: row.body, excerpt: undefined, restricted: row.dm_only, timeline_position: row.timeline_position }
              : { id: row.id, title: row.title, body: row.body, restricted: row.dm_only, timeline_position: row.timeline_position, tags: [] }
            const next = exists ? prev.map((n) => n.id === row.id ? patched : n) : [...prev, patched]
            return next.sort((a, b) => (a.timeline_position ?? 0) - (b.timeline_position ?? 0))
          })

          // Re-fetch tags for this note
          supabase.from('tags').select('name').eq('note_id', row.id).then(({ data }) => {
            if (!data) return
            const tagNames = data.map((t) => t.name).sort()
            setNotes((prev) => prev.map((n) => n.id === row.id ? { ...n, tags: tagNames } : n))
          })
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'tags' },
        (payload) => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const row = ((payload.new && (payload.new as any).note_id) ? payload.new : payload.old) as any
          const noteId: string | undefined = row?.note_id
          if (!noteId) return
          supabase.from('tags').select('name').eq('note_id', noteId).then(({ data }) => {
            if (!data) return
            const tagNames = data.map((t) => t.name).sort()
            setNotes((prev) => {
              if (!prev.some((n) => n.id === noteId)) return prev
              return prev.map((n) => n.id === noteId ? { ...n, tags: tagNames } : n)
            })
          })
        },
      )
      .subscribe()

    return () => { void supabase.removeChannel(channel) }
  }, [workspaceId])

  useEffect(() => onWorkspaceRefresh(workspaceId, () => fetchNotes()), [workspaceId, fetchNotes])

  function broadcast() {
    broadcastRefresh(workspaceId)
  }

  // The new order shows at once and is numbered afresh (0, 1000, 2000...), as before.
  function onReorder(event: ReorderEvent) {
    const previous = notes
    const reordered = reorderItems(notes, event)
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
            Put notes on it with the On the timeline switch on each note, then drag them into order.
          </EmptyState>
        ) : (
          <ListView
            aria-label="Timeline"
            items={notes}
            onReorder={onReorder}
            dependencies={[order]}
            className="max-w-3xl"
          >
            {(note) => {
              const title = note.title || 'Untitled'
              const ex = note.excerpt ?? excerpt(note.body)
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
