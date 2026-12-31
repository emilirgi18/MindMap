'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { reorderItems, toast, type ReorderEvent } from '@emilirgi/ui'
import { Board, type BoardCardMove } from '@/components/board/Board'
import { applyCardMove } from '@/components/board/boardMoves'
import { RestrictedIcon } from '@/components/icons'
import { createKanbanColumn, reorderKanbanColumns, reorderKanbanNotes } from '@/lib/actions/kanban'
import { createClient } from '@/lib/supabase/client'
import { excerpt } from '@/lib/utils'
import { freshChannelName, broadcastRefresh, onWorkspaceRefresh } from '@/lib/workspaceSync'
import type { NoteListItem, KanbanColumnItem } from '@/lib/types'

interface Props {
  initialColumns: KanbanColumnItem[]
  initialNotes: NoteListItem[]
  workspaceId: string
}

export default function KanbanView({ initialColumns, initialNotes, workspaceId }: Props) {
  const [columns, setColumns] = useState(
    [...initialColumns].sort((a, b) => a.position - b.position),
  )
  const [notes, setNotes] = useState(initialNotes)
  const [newColName, setNewColName] = useState('')
  const [addingCol, setAddingCol] = useState(false)

  // Fetch fresh notes directly from Supabase (bypasses all Next.js caches)
  const fetchNotes = useCallback(async () => {
    const supabase = createClient()
    const { data } = await supabase
      .from('notes')
      .select('id, title, body, dm_only, updated_at, kanban_column_id, kanban_position, timeline_position, folder_id')
      .eq('workspace_id', workspaceId)
      .is('deleted_at', null)
      .not('kanban_column_id', 'is', null)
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
    setNotes(data.map((n) => ({ ...n, tags: tagsMap.get(n.id) ?? [] }) as NoteListItem))
  }, [workspaceId])

  useEffect(() => {
    fetchNotes()
    const timer = setTimeout(fetchNotes, 2000)
    return () => clearTimeout(timer)
  }, [workspaceId, fetchNotes])

  // Realtime: postgres_changes + broadcast (cross-tab)
  useEffect(() => {
    const supabase = createClient()

    // Database changes on a channel of this view's own. Refresh broadcasts
    // use the workspace's shared channel (onWorkspaceRefresh above or below).
    const channel = supabase
      .channel(freshChannelName(`kanban-db-${workspaceId}`))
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
          if (row.deleted_at || !row.kanban_column_id) {
            setNotes((prev) => prev.filter((n) => n.id !== row.id))
            return
          }

          setNotes((prev) => {
            const exists = prev.some((n) => n.id === row.id)
            const patched: NoteListItem = exists
              ? { ...prev.find((n) => n.id === row.id)!, title: row.title, body: row.body, dm_only: row.dm_only, updated_at: row.updated_at, kanban_column_id: row.kanban_column_id, kanban_position: row.kanban_position }
              : { id: row.id, title: row.title, body: row.body, dm_only: row.dm_only, updated_at: row.updated_at, kanban_column_id: row.kanban_column_id, kanban_position: row.kanban_position, timeline_position: row.timeline_position, folder_id: null, tags: [] }
            return exists ? prev.map((n) => n.id === row.id ? patched : n) : [...prev, patched]
          })

          supabase.from('tags').select('name').eq('note_id', row.id).then(({ data }) => {
            if (!data) return
            setNotes((prev) => prev.map((n) => n.id === row.id ? { ...n, tags: data.map((t) => t.name).sort() } : n))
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

  const boardColumns = useMemo(
    () =>
      columns.map((column) => ({
        id: column.id,
        name: column.name,
        cards: notes
          .filter((n) => n.kanban_column_id === column.id)
          .sort((a, b) => (a.kanban_position ?? 0) - (b.kanban_position ?? 0)),
      })),
    [columns, notes]
  )

  // A move lands at once; the column it lands in is numbered afresh (0, 1000, 2000...), as before.
  function onMoveCard(move: BoardCardMove) {
    const target = applyCardMove(boardColumns, move).find((c) => c.id === move.toColumn)
    if (!target) return
    const updates = target.cards.map((n, i) => ({ noteId: n.id, columnId: target.id, position: i * 1000 }))
    const byId = new Map(updates.map((u) => [u.noteId, u]))
    setNotes((prev) =>
      prev.map((n) => {
        const u = byId.get(n.id)
        return u ? { ...n, kanban_column_id: u.columnId, kanban_position: u.position } : n
      })
    )
    reorderKanbanNotes(workspaceId, updates).then((result) => {
      if (result.error) {
        toast({ title: 'The card could not be moved', tone: 'danger' })
        void fetchNotes()
        return
      }
      broadcast()
    })
  }

  function onReorderColumns(event: ReorderEvent) {
    const previous = columns
    const reordered = reorderItems(columns, event)
    setColumns(reordered)
    reorderKanbanColumns(workspaceId, reordered.map((c) => c.id)).then((result) => {
      if (result.error) {
        toast({ title: 'The columns could not be reordered', tone: 'danger' })
        setColumns(previous)
        return
      }
      broadcast()
    })
  }

  async function handleAddColumn() {
    const name = newColName.trim()
    if (!name) return
    setNewColName('')
    setAddingCol(false)
    const result = await createKanbanColumn(workspaceId, name)
    if ('id' in result) {
      setColumns((prev) => [
        ...prev,
        { id: result.id, name, position: prev.length * 1000, color: null },
      ])
      broadcast()
    }
  }

  return (
    <Board
      aria-label="Board"
      columns={boardColumns}
      cardText={(note) => note.title || 'Untitled'}
      cardHref={(note) => `/workspace/${workspaceId}/note/${note.id}`}
      renderCard={(note) => {
        const ex = excerpt(note.body)
        return (
          <>
            <span className="flex items-start gap-1.5 text-small text-ink">
              <span className="line-clamp-2 min-w-0 break-words">{note.title || 'Untitled'}</span>
              {note.dm_only && (
                <span className="mt-0.5 shrink-0 text-muted">
                  <RestrictedIcon />
                  <span className="sr-only">, restricted</span>
                </span>
              )}
            </span>
            {ex && <span className="mt-0.5 line-clamp-2 text-label text-muted">{ex}</span>}
          </>
        )
      }}
      onMoveCard={onMoveCard}
      onReorderColumns={onReorderColumns}
    >
      {/* Add column (restyled with the column menus in R2-T10) */}
      <div className="w-72 shrink-0">
        {addingCol ? (
          <div className="bg-[#1e293b] border border-[#334155] rounded-lg p-3 flex flex-col gap-2">
            <input
              value={newColName}
              onChange={(e) => setNewColName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddColumn()
                if (e.key === 'Escape') { setAddingCol(false); setNewColName('') }
              }}
              placeholder="Column name…"
              className="bg-[#0f172a] border border-[#334155] rounded-sm px-2 py-1.5 text-sm text-slate-200 placeholder-slate-600 focus:outline-hidden focus:border-orange-500"
              autoFocus
            />
            <div className="flex gap-2">
              <button
                onClick={handleAddColumn}
                className="flex-1 px-2 py-1 rounded-sm bg-orange-500 hover:bg-orange-400 text-white text-xs font-semibold transition-colors"
              >
                Add
              </button>
              <button
                onClick={() => { setAddingCol(false); setNewColName('') }}
                className="px-2 py-1 rounded-sm text-slate-500 hover:text-slate-200 text-xs transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setAddingCol(true)}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-[#334155] text-slate-500 hover:text-orange-400 hover:border-orange-500/40 text-sm transition-colors"
          >
            <PlusIcon />
            Add column
          </button>
        )}
      </div>
    </Board>
  )
}

function PlusIcon() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path d="M10.75 4.75a.75.75 0 00-1.5 0v4.5h-4.5a.75.75 0 000 1.5h4.5v4.5a.75.75 0 001.5 0v-4.5h4.5a.75.75 0 000-1.5h-4.5v-4.5z" />
    </svg>
  )
}
