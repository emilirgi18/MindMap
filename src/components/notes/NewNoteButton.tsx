'use client'

import { useTransition } from 'react'
import { Button, toast } from '@emilirgi/ui'
import { NewNoteIcon } from '@/components/icons'
import { createNote } from '@/lib/actions/notes'

/** Makes a note in the workspace and opens it (createNote goes there itself). */
export function NewNoteButton({ workspaceId }: { workspaceId: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button
      isPending={pending}
      onPress={() =>
        startTransition(async () => {
          try {
            const result = await createNote(workspaceId)
            if (result?.error) toast({ title: 'The note could not be made', description: result.error, tone: 'danger' })
          } catch {
            toast({ title: 'The note could not be made', tone: 'danger' })
          }
        })
      }
    >
      <NewNoteIcon />
      New note
    </Button>
  )
}
