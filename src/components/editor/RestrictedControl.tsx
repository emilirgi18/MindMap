'use client'

import { useId, useState } from 'react'
import { Switch, toast } from '@emilirgi/ui'
import { RestrictedIcon } from '@/components/icons'
import { setNoteRestricted } from '@/lib/actions/notes'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import { RESTRICTED_HELP } from '@/lib/labels'

/**
 * The note's restricted switch, for owners and admins (note.restrict); for anyone else a mark on a
 * restricted note. The switch shows at once, is saved through setNoteRestricted, and goes back when
 * that is refused.
 */
export function RestrictedControl({
  noteId,
  workspaceId,
  canRestrict,
  initialRestricted,
}: {
  noteId: string
  workspaceId: string
  canRestrict: boolean
  initialRestricted: boolean
}) {
  const [restricted, setRestricted] = useState(initialRestricted)
  const helpId = useId()

  async function toggle() {
    const next = !restricted
    setRestricted(next)
    const result = await setNoteRestricted(noteId, workspaceId, next)
    if (result.error !== undefined) {
      setRestricted(!next)
      toast({ title: next ? 'The note could not be restricted' : 'The note could not be shown to everyone again', tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  if (!canRestrict && !restricted) return null
  return (
    <>
      {canRestrict ? (
        <span title={RESTRICTED_HELP}>
          <Switch isSelected={restricted} onChange={() => void toggle()} aria-describedby={helpId}>
            Restricted
          </Switch>
        </span>
      ) : (
        <span className="flex items-center gap-1.5 text-small text-muted" title={RESTRICTED_HELP} aria-describedby={helpId}>
          <RestrictedIcon />
          Restricted
        </span>
      )}
      <span id={helpId} className="sr-only">
        {RESTRICTED_HELP}
      </span>
    </>
  )
}
