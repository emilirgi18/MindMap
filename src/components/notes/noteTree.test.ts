import { describe, expect, it } from 'vitest'
import type { FolderItem, NoteListItem } from '@/lib/types'
import { buildNoteTree, folderKey, folderPath, noteKey, parseKey, treeItems, type NoteTreeNode } from './noteTree'

const note = (id: string, folder_id: string | null, title = id, tags: string[] = [], restricted = false): NoteListItem => ({
  id,
  title,
  folder_id,
  restricted,
  tags,
  updated_at: '2026-12-31T00:00:00Z',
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

describe('folderPath', () => {
  it('names a folder with the folders above it, and stops at a loop', () => {
    const folders = [folder('r', null, 'Research'), folder('b', 'r', 'Books'), folder('x', 'y', 'X'), folder('y', 'x', 'Y')]
    expect(folderPath(folders, 'b')).toBe('Research / Books')
    expect(folderPath(folders, 'r')).toBe('Research')
    expect(folderPath(folders, 'x')).toBe('Y / X')
    expect(folderPath(folders, 'missing')).toBe('')
  })
})

describe('treeItems', () => {
  it('gives each note its own tags, in the order the route sent them, and keeps both lists in order', () => {
    const items = treeItems({
      folders: [
        { id: 'f2', name: 'Later', parent_id: 'f1' },
        { id: 'f1', name: 'First', parent_id: null },
      ],
      notes: [
        { id: 'n2', title: 'Two', folder_id: 'f1', restricted: true, updated_at: '2026-12-02T00:00:00Z' },
        { id: 'n1', title: '', folder_id: null, restricted: false, updated_at: '2026-12-01T00:00:00Z' },
        { id: 'n3', title: 'Three', folder_id: null, restricted: false, updated_at: '2026-11-30T00:00:00Z' },
      ],
      tags: [
        { note_id: 'n1', name: 'zeta' },
        { note_id: 'n2', name: 'lore' },
        { note_id: 'n1', name: 'alpha' },
      ],
    })
    expect(items.folders).toEqual([folder('f2', 'f1', 'Later'), folder('f1', null, 'First')])
    expect(items.notes).toEqual([
      { ...note('n2', 'f1', 'Two', ['lore'], true), updated_at: '2026-12-02T00:00:00Z' },
      { ...note('n1', null, '', ['zeta', 'alpha']), updated_at: '2026-12-01T00:00:00Z' },
      { ...note('n3', null, 'Three', []), updated_at: '2026-11-30T00:00:00Z' },
    ])
  })
})
