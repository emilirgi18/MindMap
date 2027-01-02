'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ComboBox, ComboBoxItem, IconButton, toast } from '@emilirgi/ui'
import { createClient } from '@/lib/supabase/client'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import { LinkDot } from '@/components/LinkDot'
import { UnlinkIcon } from '@/components/icons'

interface LinkedNote { id: string; title: string }
interface Props { noteId: string; workspaceId: string; canEdit: boolean }

const FOUND_NOTES = 8

/** One note this note links to, or that links here: its title after the rust dot. */
function NoteLinkRow({ note, workspaceId, onRemove }: {
  note: LinkedNote; workspaceId: string; onRemove?: () => void
}) {
  return (
    <li className="flex min-h-9 items-center justify-between gap-2">
      <Link
        href={`/workspace/${workspaceId}/note/${note.id}`}
        className="flex min-w-0 items-center rounded-control text-small text-ink underline decoration-transparent underline-offset-3 transition-[text-decoration-color] duration-(--ui-fast) ease-(--ease-ui) hover:decoration-action focus-ring:outline-solid focus-ring:outline-2 focus-ring:outline-offset-2 focus-ring:outline-focus"
      >
        <LinkDot />
        <span className="truncate">{note.title}</span>
      </Link>
      {onRemove && (
        <IconButton label={`Remove the link to ${note.title}`} size="sm" onPress={onRemove}>
          <UnlinkIcon />
        </IconButton>
      )}
    </li>
  )
}

export default function NoteLinksPanel({ noteId, workspaceId, canEdit }: Props) {
  const supabase = createClient()
  const [links, setLinks] = useState<LinkedNote[]>([])
  const [backlinks, setBacklinks] = useState<LinkedNote[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LinkedNote[]>([])
  // The text the results are for: until they come, the list says "Searching", not "No note by that name".
  // With nothing typed the list stays shut, so it doesn't open again empty after a pick.
  const [searchedFor, setSearchedFor] = useState('')

  useEffect(() => {
    async function load() {
      const [{ data: outRows }, { data: inRows }] = await Promise.all([
        supabase.from('note_links').select('target_id').eq('source_id', noteId),
        supabase.from('note_links').select('source_id').eq('target_id', noteId),
      ])
      const outIds = (outRows ?? []).map((r) => r.target_id)
      const inIds  = (inRows  ?? []).map((r) => r.source_id)
      const allIds = Array.from(new Set([...outIds, ...inIds]))
      if (allIds.length === 0) { setLinks([]); setBacklinks([]); return }
      const { data: notes } = await supabase.from('notes').select('id, title').in('id', allIds)
      const noteMap = Object.fromEntries((notes ?? []).map((n) => [n.id, n.title || 'Untitled']))
      setLinks(outIds.map((id) => ({ id, title: noteMap[id] ?? 'Untitled' })))
      setBacklinks(inIds.map((id) => ({ id, title: noteMap[id] ?? 'Untitled' })))
    }
    load()
  }, [noteId]) // eslint-disable-line react-hooks/exhaustive-deps

  // The notes that match what's typed, from the server, without the ones already linked.
  useEffect(() => {
    const typed = query.trim()
    if (!typed) { setResults([]); setSearchedFor(''); return }
    const timer = setTimeout(async () => {
      const { data } = await supabase
        .from('notes')
        .select('id, title')
        .eq('workspace_id', workspaceId)
        .neq('id', noteId)
        .ilike('title', `%${typed}%`)
        .limit(FOUND_NOTES + links.length)
      const found = (data ?? []).filter((n) => !links.some((l) => l.id === n.id)).slice(0, FOUND_NOTES)
      setResults(found.map((n) => ({ id: n.id, title: n.title || 'Untitled' })))
      setSearchedFor(typed)
    }, 200)
    return () => clearTimeout(timer)
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  async function addLink(target: LinkedNote) {
    setQuery('')
    setResults([])
    setLinks((prev) => [...prev, target])
    const { error } = await supabase
      .from('note_links')
      .upsert({ source_id: noteId, target_id: target.id }, { onConflict: 'source_id,target_id', ignoreDuplicates: true })
    if (error) {
      setLinks((prev) => prev.filter((l) => l.id !== target.id))
      toast({ title: `The link to ${target.title} could not be added`, tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  async function removeLink(target: LinkedNote) {
    setLinks((prev) => prev.filter((l) => l.id !== target.id))
    const { error } = await supabase.from('note_links').delete().eq('source_id', noteId).eq('target_id', target.id)
    if (error) {
      setLinks((prev) => [...prev, target])
      toast({ title: `The link to ${target.title} could not be removed`, tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby={`links-${noteId}`} className="flex flex-col gap-2">
        <h2 id={`links-${noteId}`} className="font-sans text-small font-medium text-ink">Linked notes</h2>
        {links.length > 0 ? (
          <ul className="flex flex-col">
            {links.map((link) => (
              <NoteLinkRow
                key={link.id}
                note={link}
                workspaceId={workspaceId}
                onRemove={canEdit ? () => removeLink(link) : undefined}
              />
            ))}
          </ul>
        ) : (
          <p className="text-small text-muted">No linked notes yet</p>
        )}
        {canEdit && (
          <ComboBox
            aria-label="Link a note"
            placeholder="Link a note"
            className="w-full md:max-w-xs"
            items={results}
            inputValue={query}
            onInputChange={setQuery}
            selectedKey={null}
            onSelectionChange={(key) => {
              const target = results.find((n) => n.id === key)
              if (target) void addLink(target)
            }}
            menuTrigger="input"
            allowsEmptyCollection={query.trim() !== ''}
            emptyLabel={searchedFor === query.trim() ? 'No note by that name' : 'Searching'}
          >
            {(note) => <ComboBoxItem id={note.id}>{note.title}</ComboBoxItem>}
          </ComboBox>
        )}
      </section>

      {backlinks.length > 0 && (
        <section aria-labelledby={`backlinks-${noteId}`} className="flex flex-col gap-2">
          <h2 id={`backlinks-${noteId}`} className="font-sans text-small font-medium text-ink">Mentioned in</h2>
          <ul className="flex flex-col">
            {backlinks.map((link) => (
              <NoteLinkRow key={link.id} note={link} workspaceId={workspaceId} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
