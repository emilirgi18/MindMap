'use client'

import { useState, useTransition } from 'react'
import { CommandPalette, CommandPaletteTrigger, toast, type CommandItem, type CommandSection } from '@emilirgi/ui'
import { NewNoteIcon, NoteIcon, RestrictedIcon, WorkspaceIcon } from '@/components/icons'
import { noteKey, treeItems } from '@/components/notes/noteTree'
import { createNote } from '@/lib/actions/notes'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { WorkspaceTree } from '@/lib/data/types'
import { useWorkspaceData } from '@/lib/data/useWorkspaceData'
import type { NoteListItem, WorkspaceWithRole } from '@/lib/types'
import { paletteGroups, type PaletteEntry } from './palette'
import { useWorkspaceAccess } from './workspaceAccess'
import { PLACE_ICONS } from './placeIcons'
import { workspacePlaces } from './places'

/** While the palette is open: the workspace's notes from the tree route, read on opening and on each change. */
function LiveNotes({ workspaceId, onNotes }: { workspaceId: string; onNotes: (notes: NoteListItem[]) => void }) {
  useWorkspaceData<WorkspaceTree>(workspaceId, 'tree', (tree) => onNotes(treeItems(tree).notes))
  return null
}

/**
 * Search, in the header: ⌘K or Ctrl+K anywhere in a workspace, or the field-shaped button. Finds
 * notes by title or tag, the workspace's pages and the other workspaces, and makes a new note.
 * The notes are the layout's, and while it is open the tree route's, so a note made or renamed
 * elsewhere is found; closed, it asks nothing.
 */
export function WorkspacePalette({
  notes,
  workspaces,
  currentWorkspaceId,
}: {
  notes: NoteListItem[]
  workspaces: WorkspaceWithRole[]
  currentWorkspaceId: string
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  // The latest read while open, until the layout renders again with notes of its own.
  const [liveNotes, setLiveNotes] = useState<NoteListItem[] | null>(null)
  const [renderedNotes, setRenderedNotes] = useState(notes)
  if (renderedNotes !== notes) {
    setRenderedNotes(notes)
    setLiveNotes(null)
  }
  const [, startTransition] = useTransition()
  // as in the tree: only those who can see restricted notes see them marked, and only writers get New note
  const { canSeeRestricted, canWrite } = useWorkspaceAccess()
  const type = workspaces.find((w) => w.id === currentWorkspaceId)?.type ?? 'personal'

  const item = (entry: PaletteEntry): CommandItem => {
    switch (entry.kind) {
      case 'note':
        return {
          id: noteKey(entry.note.id),
          label: entry.note.title || 'Untitled',
          icon: canSeeRestricted && entry.note.restricted ? <RestrictedIcon /> : <NoteIcon />,
          href: `/workspace/${currentWorkspaceId}/note/${entry.note.id}`,
        }
      case 'place':
        return { id: `place:${entry.place.id}`, label: entry.place.label, icon: PLACE_ICONS[entry.place.id], href: entry.place.href }
      case 'workspace':
        return {
          id: `workspace:${entry.workspace.id}`,
          label: entry.workspace.name,
          icon: <WorkspaceIcon />,
          href: `/workspace/${entry.workspace.id}`,
        }
      case 'new-note':
        return {
          id: 'new-note',
          label: 'New note',
          icon: <NewNoteIcon />,
          // createNote goes to the new note itself
          onAction: () =>
            startTransition(async () => {
              const result = await createNote(currentWorkspaceId)
              if (result?.error) {
                toast({ title: 'The note could not be made', description: result.error, tone: 'danger' })
                return
              }
              notifyWorkspaceChanged(currentWorkspaceId)
            }),
        }
    }
  }

  const sections: CommandSection[] = paletteGroups(query, {
    notes: liveNotes ?? notes,
    places: workspacePlaces(currentWorkspaceId, type),
    workspaces,
    currentWorkspaceId,
    canCreate: canWrite,
  }).map((group) => ({ id: group.id, title: group.title, items: group.entries.map(item) }))

  return (
    <>
      {open && <LiveNotes workspaceId={currentWorkspaceId} onNotes={setLiveNotes} />}
      <CommandPalette
        sections={sections}
        inputValue={query}
        onInputChange={setQuery}
        // the groups above are already narrowed to the query
        filter={null}
        onOpenChange={(isOpen) => {
          setOpen(isOpen)
          if (!isOpen) setQuery('')
        }}
        labels={{ title: 'Search', search: 'Search notes and pages' }}
      >
        <CommandPaletteTrigger label="Search" />
      </CommandPalette>
    </>
  )
}
