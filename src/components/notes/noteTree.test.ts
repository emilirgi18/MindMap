import { describe, expect, it } from 'vitest'
import type { FolderItem, NoteListItem } from '@/lib/types'
import { buildNoteTree, folderKey, folderPath, noteKey, parseKey, searchNotes, type NoteTreeNode } from './noteTree'

const note = (id: string, folder_id: string | null, title = id, tags: string[] = [], dm_only = false): NoteListItem => ({
  id,
  title,
  folder_id,
  dm_only,
  tags,
  updated_at: '2026-12-31T00:00:00Z',
  kanban_column_id: null,
  kanban_position: null,
  timeline_position: null,
})
const folder = (id: string, parent_id: string | null = null, name = id): FolderItem => ({ id, name, parent_id })

/** The tree as nested keys, for short assertions. */
const shape = (nodes: NoteTreeNode[]): unknown[] =>
  nodes.map((n) => (n.kind === 'folder' ? { [n.key]: shape(n.children) } : n.key))

describe('buildNoteTree', () => {
  it('nests folders and notes, folders first, keeping the given order', () => {
    const folders = [folder('a'), folder('b'), folder('a1', 'a')]
    const notes = [note('n1', null), note('n2', 'a'), note('n3', 'a1'), note('n4', null)]
    expect(shape(buildNoteTree(folders, notes))).toEqual([
      { 'folder:a': [{ 'folder:a1': ['note:n3'] }, 'note:n2'] },
      { 'folder:b': [] },
      'note:n1',
      'note:n4',
    ])
  })

  it('puts what was in a deleted folder at the top level', () => {
    // folder "gone" was soft-deleted, so the layout no longer loads it
    const folders = [folder('kept'), folder('child', 'gone')]
    const notes = [note('orphan', 'gone'), note('inside', 'kept')]
    expect(shape(buildNoteTree(folders, notes))).toEqual([
      { 'folder:kept': ['note:inside'] },
      { 'folder:child': [] },
      'note:orphan',
    ])
  })

  it('draws folders in a stored loop at the top level, once each, without hanging', () => {
    const folders = [folder('x', 'y'), folder('y', 'x'), folder('top')]
    expect(shape(buildNoteTree(folders, [note('n', null)]))).toEqual([
      { 'folder:top': [] },
      { 'folder:x': [{ 'folder:y': [] }] },
      'note:n',
    ])
  })

  it('names an untitled note and marks a restricted one', () => {
    const [n] = buildNoteTree([], [note('n', null, '', [], true)])
    expect(n).toMatchObject({ kind: 'note', name: 'Untitled', restricted: true })
  })
})

describe('keys', () => {
  it('round-trips folder and note keys', () => {
    expect(parseKey(folderKey('f1'))).toEqual({ kind: 'folder', id: 'f1' })
    expect(parseKey(noteKey('n1'))).toEqual({ kind: 'note', id: 'n1' })
    expect(parseKey('other')).toBeNull()
  })
})

describe('searchNotes', () => {
  const notes = [note('a', null, 'Reading list', ['books']), note('b', null, 'Weekly plan', ['work', 'Bookings']), note('c', null, '')]

  it('matches titles and tags, case ignored, and says which tags matched', () => {
    expect(searchNotes(notes, 'BOOK').map((r) => [r.note.id, r.tags])).toEqual([
      ['a', ['books']],
      ['b', ['Bookings']],
    ])
    expect(searchNotes(notes, 'plan').map((r) => [r.note.id, r.tags])).toEqual([['b', []]])
  })

  it('finds an untitled note by its shown name, and nothing for blank words', () => {
    expect(searchNotes(notes, 'untitled').map((r) => r.note.id)).toEqual(['c'])
    expect(searchNotes(notes, '   ')).toEqual([])
  })
})

describe('folderPath', () => {
  it('names a folder with the folders above it, and stops at a loop', () => {
    const folders = [folder('r', null, 'Research'), folder('b', 'r', 'Books'), folder('x', 'y', 'X'), folder('y', 'x', 'Y')]
    expect(folderPath(folders, 'b')).toBe('Research / Books')
    expect(folderPath(folders, 'r')).toBe('Research')
    expect(folderPath(folders, 'x')).toBe('Y / X')
    expect(folderPath(folders, 'missing')).toBe('')
  })
})
