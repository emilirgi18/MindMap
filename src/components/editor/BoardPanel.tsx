'use client'

import { useState } from 'react'
import { Select, SelectItem, Switch, toast } from '@emilirgi/ui'
import { setNoteColumn } from '@/lib/actions/board'
import { addNoteToTimeline, removeNoteFromTimeline } from '@/lib/actions/timeline'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { NotePlacement } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'
import type { KanbanColumnItem } from '@/lib/types'

interface Props {
  noteId: string
  workspaceId: string
  kanbanColumns: KanbanColumnItem[]
  initialKanbanColumnId: string | null
  initialOnTimeline: boolean
  /** May put the note on the board and the timeline (the page's note.edit); otherwise it reads where it shows. */
  canEdit: boolean
}

/** The Select's key for "not on the board": column ids are UUIDs, so it can't clash. */
const OFF_BOARD = 'off-board'

/**
 * Where the note shows besides its own page: a column on the board, and the timeline. The page
 * renders it first; then it follows the note's board route (GET /api/w/[id]/notes/[noteId]/board),
 * read again whenever the workspace changes, so a card moved or a column added elsewhere shows here.
 * Someone who can't edit the note sees where it shows, as text.
 */
export default function BoardPanel({ noteId, workspaceId, kanbanColumns, initialKanbanColumnId, initialOnTimeline, canEdit }: Props) {
  const [columns, setColumns] = useState<readonly KanbanColumnItem[]>(kanbanColumns)
  const [kanbanColumnId, setKanbanColumnId] = useState(initialKanbanColumnId)
  const [onTimeline, setOnTimeline] = useState(initialOnTimeline)
  const [pending, setPending] = useState(false)

  const { edited } = useWorkspaceData<NotePlacement>(workspaceId, `notes/${noteId}/board`, (placement) => {
    setColumns(placement.columns)
    setKanbanColumnId(placement.kanban_column_id)
    setOnTimeline(placement.on_timeline)
  })

  async function handleTimelineToggle() {
    if (pending) return
    const removing = onTimeline
    edited()
    setOnTimeline(!removing)
    setPending(true)
    const result = removing ? await removeNoteFromTimeline(noteId, workspaceId) : await addNoteToTimeline(noteId, workspaceId)
    setPending(false)
    if (result.error !== undefined) {
      setOnTimeline(removing)
      toast({ title: removing ? 'The note could not be taken off the timeline' : 'The note could not be put on the timeline', tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  async function handleColumnSelect(colId: string | null) {
    if (pending || colId === kanbanColumnId) return
    const previous = kanbanColumnId
    edited()
    setKanbanColumnId(colId)
    setPending(true)
    // The server puts the card at the end of the column.
    const result = await setNoteColumn(noteId, workspaceId, colId)
    setPending(false)
    if (result.error !== undefined) {
      setKanbanColumnId(previous)
      toast({ title: colId ? 'The note could not be put in that column' : 'The note could not be taken off the board', tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  if (!canEdit) {
    const column = columns.find((c) => c.id === kanbanColumnId)
    return (
      <dl className="flex flex-col gap-4 text-small">
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-ink">Board column</dt>
          <dd className="text-muted">{column ? column.name : 'Not on the board'}</dd>
        </div>
        <div className="flex flex-col gap-1">
          <dt className="font-medium text-ink">Timeline</dt>
          <dd className="text-muted">{onTimeline ? 'On the timeline' : 'Not on the timeline'}</dd>
        </div>
      </dl>
    )
  }

  const noColumns = columns.length === 0

  return (
    <div className="flex flex-col gap-4">
      <Select
        label="Board column"
        selectedKey={kanbanColumnId ?? OFF_BOARD}
        onSelectionChange={(key) => void handleColumnSelect(key === OFF_BOARD || key == null ? null : String(key))}
        isDisabled={noColumns}
        description={noColumns ? 'Add a column on the board first' : undefined}
      >
        <SelectItem id={OFF_BOARD}>Not on the board</SelectItem>
        {columns.map((col) => (
          <SelectItem key={col.id} id={col.id}>{col.name}</SelectItem>
        ))}
      </Select>
      <Switch isSelected={onTimeline} onChange={() => void handleTimelineToggle()}>
        On the timeline
      </Switch>
    </div>
  )
}
