'use client'

import { useState } from 'react'
import { TagInput, toast } from '@emilirgi/ui'
import { changeNoteTags } from '@/lib/actions/tags'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'

interface Props { noteId: string; workspaceId: string; canEdit: boolean }

/** Tags are stored trimmed and in lower case, so "Work" and "work" are one tag. */
const normalise = (tag: string) => tag.trim().toLowerCase()

/**
 * The note's tags, from its tags route (GET /api/w/[id]/notes/[noteId]/tags), read again whenever
 * the workspace changes. Someone who can edit gets the field, with the workspace's tags offered.
 */
export default function TagsPanel({ noteId, workspaceId, canEdit }: Props) {
  const [tags, setTags] = useState<string[]>([])
  const { refetch, edited } = useWorkspaceData<{ names: string[] }>(workspaceId, `notes/${noteId}/tags`, ({ names }) => setTags([...names]))

  if (!canEdit) {
    return (
      <section aria-labelledby={`tags-${noteId}`} className="flex flex-col gap-2">
        <h2 id={`tags-${noteId}`} className="font-sans text-small font-medium text-ink">Tags</h2>
        <p className="text-small text-muted">{tags.length > 0 ? tags.join(', ') : 'No tags'}</p>
      </section>
    )
  }

  async function change(next: string[]) {
    const wanted = Array.from(new Set(next.map(normalise).filter(Boolean))).sort()
    const add = wanted.filter((t) => !tags.includes(t))
    const remove = tags.filter((t) => !wanted.includes(t))
    if (add.length === 0 && remove.length === 0) return
    edited()
    setTags(wanted)
    // Changes merge on the server: a tag another tab added stays. The answer is the note's tags after.
    const result = await changeNoteTags(noteId, workspaceId, { add, remove })
    if (result.error !== undefined) {
      toast({ title: 'The tags could not be saved', description: 'They are shown as they are stored', tone: 'danger' })
      void refetch()
      return
    }
    setTags(result.data)
    notifyWorkspaceChanged(workspaceId)
  }

  return <EditableTags workspaceId={workspaceId} tags={tags} onChange={(next) => void change(next)} />
}

/** The field, offering the workspace's tags (GET /api/w/[id]/tags), read only where someone can edit. */
function EditableTags({ workspaceId, tags, onChange }: { workspaceId: string; tags: string[]; onChange: (next: string[]) => void }) {
  const [pool, setPool] = useState<readonly string[]>([])
  useWorkspaceData<{ names: string[] }>(workspaceId, 'tags', ({ names }) => setPool(names))
  return (
    <TagInput
      label="Tags"
      value={tags}
      onChange={onChange}
      suggestions={pool.filter((t) => !tags.includes(t))}
      placeholder="Add a tag"
    />
  )
}
