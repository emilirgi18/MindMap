'use client'

import { useState, useRef, useEffect } from 'react'
import { Select, SelectItem, Switch, toast } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/client'
import { notifyBoardUpdate, broadcastRefresh } from '@/lib/boardSync'
import type { KanbanColumnItem } from '@/lib/types'

interface Props {
  noteId: string
  workspaceId: string
  kanbanColumns: KanbanColumnItem[]
  initialKanbanColumnId: string | null
  initialOnTimeline: boolean
}

/** The Select's key for "not on the board": column ids are UUIDs, so it can't clash. */
const OFF_BOARD = 'off-board'

/** Where the note shows besides its own page: a column on the board, and the timeline. */
export default function BoardPanel({ noteId, workspaceId, kanbanColumns, initialKanbanColumnId, initialOnTimeline }: Props) {
  const [kanbanColumnId, setKanbanColumnId] = useState(initialKanbanColumnId)
  const [onTimeline, setOnTimeline] = useState(initialOnTimeline)
  const [pending, setPending] = useState(false)
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])

  async function handleTimelineToggle() {
    if (pending) return
    const removing = onTimeline
    setOnTimeline(!removing)
    setPending(true)

    const supabase = createClient()
    let error: string | null = null

    if (removing) {
      const { error: err } = await supabase
        .from('notes')
        .update({ timeline_position: null })
        .eq('id', noteId)
        .eq('workspace_id', workspaceId)
      error = err?.message ?? null
    } else {
      // Place at the end of the timeline
      const { data: existing } = await supabase
        .from('notes')
        .select('timeline_position')
        .eq('workspace_id', workspaceId)
        .not('timeline_position', 'is', null)
        .order('timeline_position', { ascending: false })
        .limit(1)
      const position = existing?.[0]?.timeline_position != null
        ? existing[0].timeline_position + 1000
        : 0
      const { error: err } = await supabase
        .from('notes')
        .update({ timeline_position: position })
        .eq('id', noteId)
        .eq('workspace_id', workspaceId)
      error = err?.message ?? null
    }

    if (!mounted.current) {
      if (!error) { notifyBoardUpdate(workspaceId, noteId); broadcastRefresh(workspaceId) }
      return
    }
    setPending(false)
    if (error) {
      console.error('[BoardPanel] timeline update error:', error)
      setOnTimeline(removing) // revert
      toast({ title: removing ? 'The note could not be taken off the timeline' : 'The note could not be put on the timeline', tone: 'danger' })
    } else {
      notifyBoardUpdate(workspaceId, noteId)
      broadcastRefresh(workspaceId)
    }
  }

  async function handleColumnSelect(colId: string | null) {
    if (pending || colId === kanbanColumnId) return
    const previous = kanbanColumnId
    setKanbanColumnId(colId)
    setPending(true)

    const supabase = createClient()
    let error: string | null = null

    if (colId === null) {
      const { error: err } = await supabase
        .from('notes')
        .update({ kanban_column_id: null, kanban_position: null })
        .eq('id', noteId)
        .eq('workspace_id', workspaceId)
      error = err?.message ?? null
    } else {
      // Place at the end of the target column
      const { data: existing } = await supabase
        .from('notes')
        .select('kanban_position')
        .eq('kanban_column_id', colId)
        .order('kanban_position', { ascending: false })
        .limit(1)
      const position = existing?.[0]?.kanban_position != null
        ? existing[0].kanban_position + 1000
        : 0
      const { error: err } = await supabase
        .from('notes')
        .update({ kanban_column_id: colId, kanban_position: position })
        .eq('id', noteId)
        .eq('workspace_id', workspaceId)
      error = err?.message ?? null
    }

    if (!mounted.current) {
      if (!error) { notifyBoardUpdate(workspaceId, noteId); broadcastRefresh(workspaceId) }
      return
    }
    setPending(false)
    if (error) {
      console.error('[BoardPanel] column update error:', error)
      setKanbanColumnId(previous) // revert
      toast({ title: colId ? 'The note could not be put in that column' : 'The note could not be taken off the board', tone: 'danger' })
    } else {
      notifyBoardUpdate(workspaceId, noteId)
      broadcastRefresh(workspaceId)
    }
  }

  const noColumns = kanbanColumns.length === 0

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
        {kanbanColumns.map((col) => (
          <SelectItem key={col.id} id={col.id}>{col.name}</SelectItem>
        ))}
      </Select>
      <Switch isSelected={onTimeline} onChange={() => void handleTimelineToggle()}>
        On the timeline
      </Switch>
    </div>
  )
}
