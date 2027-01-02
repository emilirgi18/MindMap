'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { Button, EmptyState, MenuItem, PageHeader, reorderItems, toast, type ReorderEvent } from '@emilirgi/ui'
import { Board, type BoardCardMove, type BoardColumn } from '@/components/board/Board'
import { applyCardMove } from '@/components/board/boardMoves'
import { createDragHold } from '@/components/board/dragHold'
import { useFocusLater, WATCH_DIALOG_MS } from '@/components/useFocusLater'
import { AddIcon, RestrictedIcon } from '@/components/icons'
import { useWorkspaceAccess } from '@/components/shell/workspaceAccess'
import {
  createKanbanColumn,
  deleteKanbanColumn,
  placeKanbanCards,
  renameKanbanColumn,
  reorderKanbanColumns,
} from '@/lib/actions/board'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { Board as BoardData, BoardCard } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'
import type { KanbanColumnItem } from '@/lib/types'
import { ColumnNameDialog, ConfirmDeleteColumnDialog } from './ColumnDialogs'

/** A card on the board, as the board route answers it (GET /api/w/[id]/board). */
export type BoardNote = BoardCard

interface Props {
  initialColumns: KanbanColumnItem[]
  initialNotes: BoardNote[]
  workspaceId: string
}

/** The column a dialog is about, kept as it was when the dialog opened, so it reads the same while it fades out. */
type DialogColumn = { id: string; name: string; cardCount: number }
type OpenDialog = 'add' | 'rename' | 'delete' | null

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * The workspace's board. Someone who can't write (a viewer) sees it as it is: no Add column, no
 * column menus, and cards that can't be dragged or moved from their menus.
 */
export default function KanbanView({ initialColumns, initialNotes, workspaceId }: Props) {
  const { canWrite } = useWorkspaceAccess()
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

  // The board route, read again whenever the workspace changes; a change lands after any drag.
  const { refetch: fetchBoard, edited } = useWorkspaceData<BoardData>(
    workspaceId,
    'board',
    (board) => {
      setColumns([...board.columns])
      setNotes([...board.cards])
    },
    { hold: whenIdle },
  )

  // A new column is added at the end: bring it into view, the board may be wider than the screen.
  useEffect(() => {
    if (!revealColumn.current) return
    rootRef.current
      ?.querySelector(`[data-column="${revealColumn.current}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    revealColumn.current = null
  }, [columns])

  /** After a write that landed: this tab's views and the workspace's other tabs read again. */
  function broadcast() {
    notifyWorkspaceChanged(workspaceId)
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
    edited()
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
    edited()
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
    edited()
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
    edited()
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
    edited()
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
          canWrite ? (
            <Button variant="secondary" onPress={() => setOpenDialog('add')} data-add-column="">
              <AddIcon />
              Add column
            </Button>
          ) : undefined
        }
        className="shrink-0 px-4 pt-4 md:px-6 md:pt-6"
      />
      <div className="min-h-0 flex-1">
        {columns.length === 0 ? (
          <EmptyState title="No columns yet" size="page">
            {canWrite ? 'Add a column, then put notes on the board from the Board column field on each note.' : undefined}
          </EmptyState>
        ) : (
          <Board
            aria-label="Columns"
            columns={boardColumns}
            cardText={(note) => note.title || 'Untitled'}
            cardHref={(note) => `/workspace/${workspaceId}/note/${note.id}`}
            renderCard={(note) => {
              const ex = note.excerpt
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
            onMoveCard={canWrite ? onMoveCard : undefined}
            onReorderColumns={canWrite ? onReorderColumns : undefined}
            onDraggingChange={canWrite ? onDraggingChange : undefined}
            columnMenu={!canWrite ? undefined : (column) => (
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
