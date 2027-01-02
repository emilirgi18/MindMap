// What the search palette (⌘K) lists for a query: pure, so it is tested apart from the screen.
// Empty, it offers the latest notes and every page; typed into, it narrows all of them down.

import type { NoteListItem, WorkspaceWithRole } from '@/lib/types'
import type { Place, PlaceId } from './places'

/** Notes listed before anything is typed: the latest edited (the layout sorts them so). */
export const RECENT_NOTES = 8
/** At most this many notes for a query; more words narrow it. */
export const FOUND_NOTES = 50

/** Text as it is matched: lower case and without accents, so "cafe" finds "Café". */
export const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/** Notes whose title or a tag contains the query (case and accents ignored), with the tags that matched. */
export function searchNotes(notes: NoteListItem[], query: string): { note: NoteListItem; tags: string[] }[] {
  const q = fold(query.trim())
  if (!q) return []
  return notes.flatMap((note) => {
    const tags = note.tags.filter((t) => fold(t).includes(q))
    const inTitle = fold(note.title || 'Untitled').includes(q)
    return inTitle || tags.length > 0 ? [{ note, tags }] : []
  })
}

// Other words a page goes by: the board was called Kanban before.
const PLACE_WORDS: Partial<Record<PlaceId, string[]>> = { board: ['kanban'] }
const NEW_NOTE_WORDS = ['create', 'add']

export type PaletteEntry =
  | { kind: 'note'; note: NoteListItem }
  | { kind: 'place'; place: Place }
  | { kind: 'workspace'; workspace: WorkspaceWithRole }
  | { kind: 'new-note' }

export type PaletteGroup = {
  id: 'notes' | 'places' | 'workspaces' | 'actions'
  title: string
  entries: PaletteEntry[]
}

/** The palette's groups for `query`, in the order shown, leaving out the empty ones. */
export function paletteGroups(
  query: string,
  data: {
    notes: NoteListItem[]
    places: Place[]
    workspaces: WorkspaceWithRole[]
    currentWorkspaceId: string
    /** Offer New note: false for someone who can't write (a viewer). */
    canCreate: boolean
  }
): PaletteGroup[] {
  const q = fold(query.trim())
  const matches = (...words: string[]) => !q || words.some((w) => fold(w).includes(q))

  const notes: PaletteEntry[] = (
    q ? searchNotes(data.notes, query).slice(0, FOUND_NOTES).map((r) => r.note) : data.notes.slice(0, RECENT_NOTES)
  ).map((note) => ({ kind: 'note', note }))
  const places: PaletteEntry[] = data.places
    .filter((p) => matches(p.label, ...(PLACE_WORDS[p.id] ?? [])))
    .map((place) => ({ kind: 'place', place }))
  const workspaces: PaletteEntry[] = data.workspaces
    .filter((w) => w.id !== data.currentWorkspaceId && matches(w.name))
    .map((workspace) => ({ kind: 'workspace', workspace }))
  const actions: PaletteEntry[] = data.canCreate && matches('New note', ...NEW_NOTE_WORDS) ? [{ kind: 'new-note' }] : []

  const groups: PaletteGroup[] = [
    { id: 'notes', title: q ? 'Notes' : 'Recent notes', entries: notes },
    { id: 'places', title: 'Pages', entries: places },
    { id: 'workspaces', title: 'Workspaces', entries: workspaces },
    { id: 'actions', title: 'Actions', entries: actions },
  ]
  return groups.filter((g) => g.entries.length > 0)
}
