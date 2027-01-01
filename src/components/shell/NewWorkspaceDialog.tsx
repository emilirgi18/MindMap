'use client'

import { useState, useTransition } from 'react'
import { Button, Dialog, DialogFooter, TextField } from '@emilirgi/ui'
import { createSharedWorkspace } from '@/lib/actions/workspaces'

/** Starts a shared workspace (stored as `campaign`) and goes to it. */
export function NewWorkspaceDialog({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  function openChange(open: boolean) {
    if (!open) {
      setName('')
      setError(null)
    }
    onOpenChange(open)
  }

  function create(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setError(null)
    startTransition(async () => {
      try {
        // Goes to the new workspace on success.
        const result = await createSharedWorkspace(trimmed)
        if (result?.error) setError(result.error)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The workspace could not be created')
      }
    })
  }

  return (
    <Dialog title="New shared workspace" size="sm" isOpen={isOpen} onOpenChange={openChange}>
      {({ close }) => (
        <form onSubmit={create} className="flex flex-col gap-6">
          <TextField
            label="Name"
            description="You can invite people to it from Members"
            value={name}
            onChange={setName}
            maxLength={80}
            autoFocus
            isRequired
            isInvalid={!!error}
            errorMessage={error ?? undefined}
          />
          <DialogFooter>
            <Button variant="secondary" onPress={close}>
              Cancel
            </Button>
            <Button type="submit" isPending={isPending} isDisabled={!name.trim()}>
              Create
            </Button>
          </DialogFooter>
        </form>
      )}
    </Dialog>
  )
}
