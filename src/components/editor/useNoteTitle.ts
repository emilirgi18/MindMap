'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { renameNote } from '@/lib/actions/notes'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import { createTitleSaver, type TitleSaveStatus } from './titleSaver'

/** How long typing rests before the title is saved. */
export const TITLE_SAVE_DELAY_MS = 500

/**
 * The note's title field (DL-T26). Saved through renameNote once typing rests and on leaving the
 * field, in order, and not again once stored; each save that lands tells the workspace. A title
 * the page brings shows unless the field is being edited. A save still waiting when the note is
 * left still runs.
 */
export function useNoteTitle({
  noteId,
  workspaceId,
  title: pageTitle,
  onStatus,
}: {
  noteId: string
  workspaceId: string
  title: string
  onStatus: (status: TitleSaveStatus) => void
}) {
  const [title, setTitle] = useState(pageTitle)
  const editing = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const status = useRef(onStatus)
  useLayoutEffect(() => {
    status.current = onStatus
  })
  const [saver] = useState(() =>
    createTitleSaver(pageTitle, (next) => renameNote(noteId, workspaceId, next), {
      status: (s) => status.current(s),
      saved: () => notifyWorkspaceChanged(workspaceId),
    }),
  )

  useEffect(() => {
    saver.stored(pageTitle)
    if (!editing.current) setTitle(pageTitle)
  }, [pageTitle, saver])

  return {
    title,
    onChange(value: string) {
      setTitle(value)
      status.current('unsaved')
      clearTimeout(timer.current)
      timer.current = setTimeout(() => void saver.save(value), TITLE_SAVE_DELAY_MS)
    },
    onFocus() {
      editing.current = true
    },
    onBlur() {
      editing.current = false
      clearTimeout(timer.current)
      void saver.save(title)
    },
  }
}
