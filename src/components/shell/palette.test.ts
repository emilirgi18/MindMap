import { describe, expect, it } from 'vitest'
import type { NoteListItem, WorkspaceWithRole } from '@/lib/types'
import { FOUND_NOTES, RECENT_NOTES, paletteGroups, searchNotes, type PaletteGroup } from './palette'
import { workspacePlaces } from './places'

const note = (id: string, title = id, tags: string[] = []): NoteListItem => ({
  id,
  title,
  folder_id: null,
  restricted: false,
  tags,
  updated_at: '2026-12-31T00:00:00Z',
})
const workspace = (id: string, name: string, type: 'personal' | 'shared' = 'shared'): WorkspaceWithRole => ({
  id,
  name,
  type,
  owner_id: null,
  role: 'owner',
})

/** Groups as titles and entry names, for short assertions. */
const names = (groups: PaletteGroup[]) =>
  groups.map((g) => [
    g.title,
    g.entries.map((e) =>
      e.kind === 'note' ? e.note.title || 'Untitled' : e.kind === 'place' ? e.place.label : e.kind === 'workspace' ? e.workspace.name : 'New note'
    ),
  ])

describe('searchNotes', () => {
  const notes = [note('a', 'Reading list', ['books']), note('b', 'Weekly plan', ['work', 'Bookings']), note('c', '')]

  it('matches titles and tags, case ignored, and says which tags matched', () => {
    expect(searchNotes(notes, 'BOOK').map((r) => [r.note.id, r.tags])).toEqual([
      ['a', ['books']],
      ['b', ['Bookings']],
    ])
    expect(searchNotes(notes, 'plan').map((r) => [r.note.id, r.tags])).toEqual([['b', []]])
  })

  it('ignores accents both ways', () => {
    const cafe = [note('x', 'Café notes', ['Señora'])]
    expect(searchNotes(cafe, 'cafe').map((r) => r.note.id)).toEqual(['x'])
    expect(searchNotes(cafe, 'senora').map((r) => r.tags)).toEqual([['Señora']])
    expect(searchNotes([note('y', 'Resume')], 'résumé').map((r) => r.note.id)).toEqual(['y'])
  })

  it('finds an untitled note by its shown name, and nothing for blank words', () => {
    expect(searchNotes(notes, 'untitled').map((r) => r.note.id)).toEqual(['c'])
    expect(searchNotes(notes, '   ')).toEqual([])
  })
})

describe('paletteGroups', () => {
  const data = {
    notes: [note('a', 'Reading list', ['books']), note('b', 'Weekly plan'), note('c', 'Board games')],
    places: workspacePlaces('w1', 'shared'),
    workspaces: [workspace('w0', 'My Notes', 'personal'), workspace('w1', 'Test fixtures'), workspace('w2', 'Book club')],
    currentWorkspaceId: 'w1',
    canCreate: true,
  }

  it('offers the latest notes, every page, the other workspaces and New note before anything is typed', () => {
    expect(names(paletteGroups('', data))).toEqual([
      ['Recent notes', ['Reading list', 'Weekly plan', 'Board games']],
      ['Pages', ['Graph', 'Board', 'Timeline', 'Members']],
      ['Workspaces', ['My Notes', 'Book club']],
      ['Actions', ['New note']],
    ])
  })

  it('narrows every group and leaves out the empty ones', () => {
    expect(names(paletteGroups('boo', data))).toEqual([
      ['Notes', ['Reading list']],
      ['Workspaces', ['Book club']],
    ])
    expect(names(paletteGroups('board', data))).toEqual([
      ['Notes', ['Board games']],
      ['Pages', ['Board']],
    ])
    expect(names(paletteGroups('kanban', data))).toEqual([['Pages', ['Board']]])
    expect(names(paletteGroups('new', data))).toEqual([['Actions', ['New note']]])
    expect(paletteGroups('zzz', data)).toEqual([])
  })

  it('offers no New note to someone who can’t write (DL-T27)', () => {
    const reader = { ...data, canCreate: false }
    expect(names(paletteGroups('', reader)).map(([group]) => group)).toEqual(['Recent notes', 'Pages', 'Workspaces'])
    expect(paletteGroups('new', reader)).toEqual([])
  })

  it('lists a few recent notes, and more for a query', () => {
    const many = { ...data, notes: Array.from({ length: 80 }, (_, i) => note(`n${i}`, `Note ${i}`)) }
    expect(paletteGroups('', many)[0].entries).toHaveLength(RECENT_NOTES)
    expect(paletteGroups('note', many)[0].entries).toHaveLength(FOUND_NOTES)
  })
})
