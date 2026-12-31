'use client'

import { useEffect, useState } from 'react'
import { TagInput, toast } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/client'

interface Props { noteId: string; workspaceId: string; canEdit: boolean }

/** Tags are stored trimmed and in lower case, so "Work" and "work" are one tag. */
const normalise = (tag: string) => tag.trim().toLowerCase()

export default function TagsPanel({ noteId, workspaceId, canEdit }: Props) {
  const supabase = createClient()
  const [tags, setTags] = useState<string[]>([])
  const [pool, setPool] = useState<string[]>([])

  async function fetchTags() {
    const { data } = await supabase.from('tags').select('name').eq('note_id', noteId)
    if (data) setTags(data.map((t) => t.name).sort())
  }

  useEffect(() => {
    fetchTags()
  }, [noteId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Every tag in the workspace, offered as you type.
  useEffect(() => {
    async function loadPool() {
      const { data: notesData } = await supabase.from('notes').select('id').eq('workspace_id', workspaceId).is('deleted_at', null)
      const noteIds = (notesData ?? []).map((n) => n.id)
      if (noteIds.length === 0) { setPool([]); return }
      const { data: tagData } = await supabase.from('tags').select('name').in('note_id', noteIds)
      setPool(Array.from(new Set((tagData ?? []).map((t) => t.name))).sort())
    }
    loadPool()
  }, [workspaceId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function change(next: string[]) {
    const wanted = Array.from(new Set(next.map(normalise).filter(Boolean))).sort()
    const added = wanted.filter((t) => !tags.includes(t))
    const removed = tags.filter((t) => !wanted.includes(t))
    setTags(wanted)

    const results = await Promise.all([
      ...added.map((name) =>
        supabase.from('tags').upsert({ note_id: noteId, name }, { onConflict: 'note_id,name', ignoreDuplicates: true }),
      ),
      ...removed.map((name) => supabase.from('tags').delete().eq('note_id', noteId).eq('name', name)),
    ])
    if (results.some((r) => r.error)) {
      toast({ title: 'The tags could not be saved', description: 'They are shown as they are stored', tone: 'danger' })
    } else if (added.length > 0) {
      setPool((prev) => Array.from(new Set([...prev, ...added])).sort())
    }
    fetchTags()
  }

  if (!canEdit) {
    return (
      <section aria-labelledby={`tags-${noteId}`} className="flex flex-col gap-2">
        <h2 id={`tags-${noteId}`} className="font-sans text-small font-medium text-ink">Tags</h2>
        <p className="text-small text-muted">{tags.length > 0 ? tags.join(', ') : 'No tags'}</p>
      </section>
    )
  }

  return (
    <TagInput
      label="Tags"
      value={tags}
      onChange={change}
      suggestions={pool.filter((t) => !tags.includes(t))}
      placeholder="Add a tag"
    />
  )
}
