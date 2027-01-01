'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { Button, EmptyState, MenuItem, PageHeader, reorderItems, toast, type ReorderEvent } from '@emilirgi/ui'
import { Board, type BoardCardMove, type BoardColumn } from '@/components/board/Board'
import { applyCardMove } from '@/components/board/boardMoves'
import { createDragHold } from '@/components/board/dragHold'
import { useFocusLater, WATCH_DIALOG_MS } from '@/components/useFocusLater'
import { AddIcon, RestrictedIcon } from '@/components/icons'
import {
  createKanbanColumn,
  deleteKanbanColumn,
  placeKanbanCards,
  renameKanbanColumn,
  reorderKanbanColumns,
} from '@/lib/actions/board'
import { createClient } from '@/lib/supabase/client'
import { excerpt } from '@/lib/utils'
import { freshChannelName, broadcastRefresh, onWorkspaceRefresh } from '@/lib/workspaceSync'
import type { KanbanColumnItem } from '@/lib/types'
import { ColumnNameDialog, ConfirmDeleteColumnDialog } from './ColumnDialogs'

/**
 * A note on the board, as this view keeps it. The page sends `excerpt`; the
 * browser's own reads send `body` until they move onto the board route (DL-T25).
 */
export interface BoardNote {
  id: string
  title: string
  body?: string
  excerpt?: string
  restricted: boolean
  tags: string[]
  kanban_column_id: string | null
  kanban_position: number | null
}

interface Props {
  initialColumns: KanbanColumnItem[]
  initialNotes: BoardNote[]
  workspaceId: string
}

/** The column a dialog is about, kept as it was when the dialog opened, so it reads the same while it fades out. */
type DialogColumn = { id: string; name: string; cardCount: number }
type OpenDialog = 'add' | 'rename' | 'delete' | null

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export default function KanbanView({ initialColumns, initialNotes, workspaceId }: Props) {
  const [columns, setColumns] = useState(
    [...initialColumns].sort((a, b) => a.position - b.position),
  )
  const [notes, setNotes] = useState(initialNotes)
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null)
  const [dialogColumn, setDialogColumn] = useState<DialogColumn>({ id: '', name: '', cardCount: 0 })
  const revealColumn = useRef<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const focusLater = useFocusLater(rootRef)

  // Changes from elsewhere wait while a card or column is being dragged, and land when it ends.
  const [hold] = useState(createDragHold)
  const whenIdle = hold.run
  const onDraggingChange = hold.setDragging

  // Fetch the board directly from Supabase (bypasses all Next.js caches)
  const fetchBoard = useCallback(async () => {
    const supabase = createClient()
    const [{ data: freshColumns }, { data }] = await Promise.all([
      supabase
        .from('kanban_columns')
        .select('id, name, position, color')
        .eq('workspace_id', workspaceId)
        .order('position', { ascending: true }),
      supabase
        .from('notes')
        .select('id, title, body, dm_only, updated_at, kanban_column_id, kanban_position, timeline_position, folder_id')
        .eq('workspace_id', workspaceId)
        .is('deleted_at', null)
        .not('kanban_column_id', 'is', null),
    ])
    if (freshColumns) whenIdle(() => setColumns(freshColumns as KanbanColumnItem[]))
    if (!data) return
    if (data.length === 0) {
      whenIdle(() => setNotes([]))
      return
    }
    const noteIds = data.map((n) => n.id)
    const { data: tagData } = await supabase.from('tags').select('note_id, name').in('note_id', noteIds)
    const tagsMap = new Map<string, string[]>()
    for (const t of tagData ?? []) {
      const arr = tagsMap.get(t.note_id) ?? []
      arr.push(t.name)
      tagsMap.set(t.note_id, arr)
    }
    const fresh = data.map(
      (n): BoardNote => ({
        id: n.id,
        title: n.title,
        body: n.body,
        restricted: n.dm_only,
        kanban_column_id: n.kanban_column_id,
        kanban_position: n.kanban_position,
        tags: tagsMap.get(n.id) ?? [],
      }),
    )
    whenIdle(() => setNotes(fresh))
  }, [workspaceId, whenIdle])

  useEffect(() => {
    fetchBoard()
    const timer = setTimeout(fetchBoard, 2000)
    return () => clearTimeout(timer)
  }, [workspaceId, fetchBoard])

  // Realtime: postgres_changes + broadcast (cross-tab)
  useEffect(() => {
    const supabase = createClient()
    const updateNotes = (update: (prev: BoardNote[]) => BoardNote[]) => whenIdle(() => setNotes(update))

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
            updateNotes((prev) => prev.filter((n) => n.id !== oldRow.id))
            return
          }
          if (row.deleted_at || !row.kanban_column_id) {
            updateNotes((prev) => prev.filter((n) => n.id !== row.id))
            return
          }

          updateNotes((prev) => {
            const exists = prev.some((n) => n.id === row.id)
            const patched: BoardNote = exists
              ? { ...prev.find((n) => n.id === row.id)!, title: row.title, body: row.body, excerpt: undefined, restricted: row.dm_only, kanban_column_id: row.kanban_column_id, kanban_position: row.kanban_position }
              : { id: row.id, title: row.title, body: row.body, restricted: row.dm_only, kanban_column_id: row.kanban_column_id, kanban_position: row.kanban_position, tags: [] }
            return exists ? prev.map((n) => n.id === row.id ? patched : n) : [...prev, patched]
          })

          supabase.from('tags').select('name').eq('note_id', row.id).then(({ data }) => {
            if (!data) return
            updateNotes((prev) => prev.map((n) => n.id === row.id ? { ...n, tags: data.map((t) => t.name).sort() } : n))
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
            updateNotes((prev) => {
              if (!prev.some((n) => n.id === noteId)) return prev
              return prev.map((n) => n.id === noteId ? { ...n, tags: tagNames } : n)
            })
          })
        },
      )
      .subscribe()

    return () => { void supabase.removeChannel(channel) }
  }, [workspaceId, whenIdle])

  // Another tab moved a card or changed a column: fetch the board again.
  useEffect(() => onWorkspaceRefresh(workspaceId, () => fetchBoard()), [workspaceId, fetchBoard])

  // A new column is added at the end: bring it into view, the board may be wider than the screen.
  useEffect(() => {
    if (!revealColumn.current) return
    rootRef.current
      ?.querySelector(`[data-column="${revealColumn.current}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    revealColumn.current = null
  }, [columns])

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
  const cardCount = boardColumns.reduce((sum, c) => sum + c.cards.length, 0)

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
    placeKanbanCards(target.id, workspaceId, updates.map((u) => u.noteId)).then((result) => {
      if (result.error) {
        toast({ title: 'The card could not be moved', tone: 'danger' })
        void fetchBoard()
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

  async function addColumn(name: string) {
    const result = await createKanbanColumn(workspaceId, name)
    if (result.error !== undefined) {
      toast({ title: `The column ${name} could not be added`, tone: 'danger' })
      return
    }
    const id = result.data
    setColumns((prev) => [
      ...prev,
      { id, name, position: (prev.at(-1)?.position ?? -1000) + 1000, color: null },
    ])
    revealColumn.current = id
    broadcast()
  }

  function renameColumn(id: string, name: string) {
    const before = columns.find((c) => c.id === id)?.name
    if (before === undefined) return
    const setName = (to: string) => setColumns((prev) => prev.map((c) => (c.id === id ? { ...c, name: to } : c)))
    setName(name)
    renameKanbanColumn(id, workspaceId, name).then((result) => {
      if (result.error) {
        toast({ title: `The column ${before} could not be renamed`, tone: 'danger' })
        setName(before)
        return
      }
      broadcast()
    })
  }

  function deleteColumn(id: string) {
    const index = columns.findIndex((c) => c.id === id)
    if (index === -1) return
    const { name } = columns[index]
    const neighbour = columns[index + 1] ?? columns[index - 1]
    setColumns((prev) => prev.filter((c) => c.id !== id))
    setNotes((prev) => prev.filter((n) => n.kanban_column_id !== id))
    // the dialog hands focus back to a menu that went with the column: the next column's instead
    focusLater(
      neighbour ? `[data-column="${neighbour.id}"] [data-column-menu]` : '[data-add-column]',
      undefined,
      WATCH_DIALOG_MS
    )
    deleteKanbanColumn(id, workspaceId).then((result) => {
      if (result.error) {
        toast({ title: `The column ${name} could not be deleted`, tone: 'danger' })
        void fetchBoard()
        return
      }
      broadcast()
    })
  }

  const openColumnDialog = (kind: 'rename' | 'delete', column: BoardColumn<BoardNote>) => {
    setDialogColumn({ id: column.id, name: column.name, cardCount: column.cards.length })
    setOpenDialog(kind)
  }
  const closeDialog = (open: boolean) => {
    if (!open) setOpenDialog(null)
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col overflow-hidden">
      <PageHeader
        title="Board"
        description={`${plural(columns.length, 'column', 'columns')} · ${plural(cardCount, 'card', 'cards')}`}
        actions={
          <Button variant="secondary" onPress={() => setOpenDialog('add')} data-add-column="">
            <AddIcon />
            Add column
          </Button>
        }
        className="shrink-0 px-4 pt-4 md:px-6 md:pt-6"
      />
      <div className="min-h-0 flex-1">
        {columns.length === 0 ? (
          <EmptyState title="No columns yet" size="page">
            Add a column, then put notes on the board from the Board column field on each note.
          </EmptyState>
        ) : (
          <Board
            aria-label="Columns"
            columns={boardColumns}
            cardText={(note) => note.title || 'Untitled'}
            cardHref={(note) => `/workspace/${workspaceId}/note/${note.id}`}
            renderCard={(note) => {
              const ex = note.excerpt ?? excerpt(note.body)
              return (
                <>
                  <span className="flex items-start gap-1.5 text-small text-ink">
                    <span className="line-clamp-2 min-w-0 break-words">{note.title || 'Untitled'}</span>
                    {note.restricted && (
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
            onDraggingChange={onDraggingChange}
            columnMenu={(column) => (
              <>
                <MenuItem id="rename" onAction={() => openColumnDialog('rename', column)}>
                  Rename
                </MenuItem>
                <MenuItem id="delete" tone="danger" onAction={() => openColumnDialog('delete', column)}>
                  Delete
                </MenuItem>
              </>
            )}
          />
        )}
      </div>

      <ColumnNameDialog
        title="Add column"
        submitLabel="Add"
        isOpen={openDialog === 'add'}
        onOpenChange={closeDialog}
        onSubmit={(name) => void addColumn(name)}
      />
      <ColumnNameDialog
        title="Rename column"
        submitLabel="Save"
        name={dialogColumn.name}
        isOpen={openDialog === 'rename'}
        onOpenChange={closeDialog}
        onSubmit={(name) => renameColumn(dialogColumn.id, name)}
      />
      <ConfirmDeleteColumnDialog
        name={dialogColumn.name}
        cardCount={dialogColumn.cardCount}
        isOpen={openDialog === 'delete'}
        onOpenChange={closeDialog}
        onDelete={() => deleteColumn(dialogColumn.id)}
      />
    </div>
  )
}
