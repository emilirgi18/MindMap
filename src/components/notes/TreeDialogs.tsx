'use client'

import { useState } from 'react'
import { Button, Dialog, DialogFooter, TextField } from '@emilirgi/ui'

/** Asks for a folder's new name. Saving an empty or unchanged name only closes it. */
export function RenameFolderDialog({
  name,
  isOpen,
  onOpenChange,
  onRename,
}: {
  name: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onRename: (name: string) => void
}) {
  const [value, setValue] = useState(name)
  const [shownFor, setShownFor] = useState(name)
  // a new folder to rename starts from its own name
  if (shownFor !== name) {
    setShownFor(name)
    setValue(name)
  }

  return (
    <Dialog title="Rename folder" size="sm" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (
        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault()
            const next = value.trim()
            if (next && next !== name) onRename(next)
            close()
          }}
        >
          <TextField label="Name" value={value} onChange={setValue} maxLength={80} autoFocus />
          <DialogFooter>
            <Button variant="secondary" onPress={close}>
              Cancel
            </Button>
            <Button type="submit" isDisabled={!value.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}

/** Confirms deleting a note or a folder: an alert dialog, so a click outside doesn't close it. */
export function ConfirmDeleteDialog({
  kind,
  name,
  isOpen,
  onOpenChange,
  onDelete,
}: {
  kind: 'note' | 'folder'
  name: string
  isOpen: boolean
  onOpenChange: (open: boolean) => void
  onDelete: () => void
}) {
  return (
    <Dialog title={`Delete “${name}”?`} role="alertdialog" size="sm" isOpen={isOpen} onOpenChange={onOpenChange}>
      {({ close }) => (
        <div className="flex flex-col gap-6">
          <p className="text-body text-muted">
            {kind === 'folder'
              ? 'The notes and folders in it move to the top level.'
              : 'It leaves this workspace for everyone. There is no undo.'}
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
