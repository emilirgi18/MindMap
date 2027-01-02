'use client'

import { useState, useTransition } from 'react'
import { CommandPalette, CommandPaletteTrigger, toast, type CommandItem, type CommandSection } from '@emilirgi/ui'
import { NewNoteIcon, NoteIcon, RestrictedIcon, WorkspaceIcon } from '@/components/icons'
import { noteKey } from '@/components/notes/noteTree'
import { createNote } from '@/lib/actions/notes'
import { notifyWorkspaceChanged } from '@/lib/data/revision'
import type { NoteListItem, WorkspaceWithRole } from '@/lib/types'
import { paletteGroups, type PaletteEntry } from './palette'
import { PLACE_ICONS } from './placeIcons'
import { workspacePlaces } from './places'

/**
 * Search, in the header: ⌘K or Ctrl+K anywhere in a workspace, or the field-shaped button. Finds
 * notes by title or tag, the workspace's pages and the other workspaces, and makes a new note.
 */
export function WorkspacePalette({
  notes,
  workspaces,
  currentWorkspaceId,
  currentRole,
}: {
  notes: NoteListItem[]
  workspaces: WorkspaceWithRole[]
  currentWorkspaceId: string
  currentRole: WorkspaceWithRole['role']
}) {
  const [query, setQuery] = useState('')
  const [, startTransition] = useTransition()
  // as in the tree: only owners and admins see restricted notes, so only they see them marked
  const canSeeRestricted = currentRole === 'owner' || currentRole === 'admin'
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
    notes,
    places: workspacePlaces(currentWorkspaceId, type),
    workspaces,
    currentWorkspaceId,
  }).map((group) => ({ id: group.id, title: group.title, items: group.entries.map(item) }))

  return (
    <CommandPalette
      sections={sections}
      inputValue={query}
      onInputChange={setQuery}
      // the groups above are already narrowed to the query
      filter={null}
      onOpenChange={(open) => {
        if (!open) setQuery('')
      }}
      labels={{ title: 'Search', search: 'Search notes and pages' }}
    >
      <CommandPaletteTrigger label="Search" />
    </CommandPalette>
  )
}
