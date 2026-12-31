'use client'

import { useState } from 'react'
import { Button, Dialog, DialogFooter, TextField } from '@emilirgi/ui'

/** A column's name can be this long; the old board had no limit, the header truncates longer ones. */
export const COLUMN_NAME_MAX = 60

/**
 * Asks for a column's name: a new column's (empty to start) or a column's new one. Saving an empty
 * or unchanged name only closes it.
 */
export function ColumnNameDialog({
  title,
  submitLabel,
  name = '',
  isOpen,
  onOpenChange,
  onSubmit,
}: {
  title: string
  submitLabel: string
  name?: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onSubmit: (name: string) => void
}) {
  const [value, setValue] = useState(name)
  const [shownFor, setShownFor] = useState({ name, isOpen })
  // each opening starts from the column's own name
  if (shownFor.name !== name || shownFor.isOpen !== isOpen) {
    setShownFor({ name, isOpen })
    if (isOpen) setValue(name)
  }

  return (
    <Dialog title={title} size="sm" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (
        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault()
            const next = value.trim()
            if (next && next !== name) onSubmit(next)
            close()
          }}
        >
          <TextField label="Name" value={value} onChange={setValue} maxLength={COLUMN_NAME_MAX} autoFocus />
          <DialogFooter>
            <Button variant="secondary" onPress={close}>
              Cancel
            </Button>
            <Button type="submit" isDisabled={!value.trim() || value.trim() === name}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

/** Confirms deleting a column: an alert dialog, so a click outside doesn't close it. */
export function ConfirmDeleteColumnDialog({
  name,
  cardCount,
  isOpen,
  onOpenChange,
  onDelete,
}: {
  name: string
  cardCount: number
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onDelete: () => void
}) {
  return (
    <Dialog title={`Delete “${name}”?`} role="alertdialog" size="sm" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (
        <div className="flex flex-col gap-6">
          <p className="text-body text-muted">
            {cardCount === 0
              ? 'It has no cards.'
              : `Its ${cardCount === 1 ? 'card leaves' : `${cardCount} cards leave`} the board. The notes stay.`}
          </p>
          <DialogFooter>
            <Button variant="secondary" onPress={close} autoFocus>
              Cancel
            </Button>
            <Button
              variant="danger"
              onPress={() => {
                onDelete()
                close()
              }}
            >
              Delete
            </Button>
          </DialogFooter>
        </div>
      )}
    </Dialog>
  )
}
