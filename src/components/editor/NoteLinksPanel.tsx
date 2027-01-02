'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ComboBox, ComboBoxItem, IconButton, toast } from '@emilirgi/ui'
import { addLink as saveLink, removeLink as deleteLink } from '@/lib/actions/links'
import { fetchJson } from '@/lib/data/fetchJson'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { NoteLinks, NoteTitle } from '@/lib/data/types'
import { useWorkspaceData, workspaceRoute } from '@/lib/data/useWorkspaceData'
import { LinkDot } from '@/components/LinkDot'
import { UnlinkIcon } from '@/components/icons'

interface LinkedNote { id: string; title: string }
interface Props { noteId: string; workspaceId: string; canEdit: boolean }

const FOUND_NOTES = 8
/** The most notes a search leaves out (TREE_NOTE_LIMIT on the server); more linked ones are left out here. */
const MAX_EXCLUDED = 200

/** A note as a list shows it: "Untitled" for an empty title. */
const titled = (note: NoteTitle): LinkedNote => ({ id: note.id, title: note.title || 'Untitled' })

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
  const [links, setLinks] = useState<LinkedNote[]>([])
  const [backlinks, setBacklinks] = useState<LinkedNote[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LinkedNote[]>([])
  // The text the results are for: until they come, the list says "Searching", not "No note by that name".
  // With nothing typed the list stays shut, so it doesn't open again empty after a pick.
  const [searchedFor, setSearchedFor] = useState('')
  const [searchFailed, setSearchFailed] = useState(false)

  // The note's links both ways (GET /api/w/[id]/notes/[noteId]/links), read again whenever the workspace changes.
  const { edited } = useWorkspaceData<NoteLinks>(workspaceId, `notes/${noteId}/links`, (answer) => {
    setLinks(answer.links.map(titled))
    setBacklinks(answer.backlinks.map(titled))
  })

  // The notes whose titles hold what's typed (GET /api/w/[id]/notes/search), without this one or those
  // already linked. A newer search replaces one in flight.
  const linkedIds = links.map((l) => l.id).join(',')
  useEffect(() => {
    const typed = query.trim()
    if (!typed) { setResults([]); setSearchedFor(''); setSearchFailed(false); return }
    const request = new AbortController()
    const timer = setTimeout(async () => {
      const exclude = [noteId, ...linkedIds.split(',').filter(Boolean)].slice(0, MAX_EXCLUDED).join(',')
      const path = workspaceRoute(workspaceId, `notes/search?q=${encodeURIComponent(typed)}&exclude=${encodeURIComponent(exclude)}`)
      try {
        const { notes } = await fetchJson<{ notes: NoteTitle[] }>(path, { signal: request.signal })
        // a newer search took its place: its answer, late, is dropped
        if (request.signal.aborted) return
        // past MAX_EXCLUDED the route may send linked ones back
        const linked = new Set(linkedIds.split(','))
        setResults(notes.filter((n) => n.id !== noteId && !linked.has(n.id)).slice(0, FOUND_NOTES).map(titled))
        setSearchFailed(false)
      } catch {
        if (request.signal.aborted) return
        setResults([])
        setSearchFailed(true)
      }
      setSearchedFor(typed)
    }, 200)
    return () => {
      clearTimeout(timer)
      request.abort()
    }
  }, [query, noteId, workspaceId, linkedIds])

  async function addLink(target: LinkedNote) {
    setQuery('')
    setResults([])
    edited()
    setLinks((prev) => [...prev, target])
    const result = await saveLink(noteId, workspaceId, target.id)
    if (result.error !== undefined) {
      setLinks((prev) => prev.filter((l) => l.id !== target.id))
      toast({ title: `The link to ${target.title} could not be added`, tone: 'danger' })
      return
    }
    notifyWorkspaceChanged(workspaceId)
  }

  async function removeLink(target: LinkedNote) {
    edited()
    setLinks((prev) => prev.filter((l) => l.id !== target.id))
    const result = await deleteLink(noteId, workspaceId, target.id)
    if (result.error !== undefined) {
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
            emptyLabel={searchedFor !== query.trim() ? 'Searching' : searchFailed ? 'The notes could not be searched' : 'No note by that name'}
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
