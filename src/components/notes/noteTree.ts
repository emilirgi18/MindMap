// The sidebar's notes as a tree: pure, so the shape is tested apart from the screen.
// Order, as today: notes by last edited (the layout sorts them), folders by creation. Within a
// folder its folders come first, then its notes, as in a file list. No position is stored for
// either, so nothing here reorders.

import type { FolderItem, NoteListItem } from '@/lib/types'

export type NoteTreeNode =
  | { kind: 'folder'; key: string; id: string; name: string; children: NoteTreeNode[] }
  | { kind: 'note'; key: string; id: string; name: string; restricted: boolean }

export const folderKey = (id: string) => `folder:${id}`
export const noteKey = (id: string) => `note:${id}`

/** A tree key back to its kind and id; null for anything else. */
export function parseKey(key: React.Key): { kind: 'folder' | 'note'; id: string } | null {
  const text = String(key)
  if (text.startsWith('folder:')) return { kind: 'folder', id: text.slice(7) }
  if (text.startsWith('note:')) return { kind: 'note', id: text.slice(5) }
  return null
}

/**
 * Folders and notes nested by `parent_id` and `folder_id`. A folder or note whose folder isn't in
 * the list sits at the top level: deleting a folder hides it (soft delete) but keeps what was in
 * it, and those notes would otherwise vanish from the sidebar.
 */
export function buildNoteTree(folders: FolderItem[], notes: NoteListItem[]): NoteTreeNode[] {
  const known = new Set(folders.map((f) => f.id))
  const parentOf = (f: FolderItem) => (f.parent_id && known.has(f.parent_id) ? f.parent_id : null)
  const folderOf = (n: NoteListItem) => (n.folder_id && known.has(n.folder_id) ? n.folder_id : null)

  const seen = new Set<string>()
  const level = (parentId: string | null): NoteTreeNode[] => {
    const subfolders: NoteTreeNode[] = []
    for (const f of folders) {
      // a loop in the stored parents can't be reached from the top, and is never drawn twice
      if (parentOf(f) !== parentId || seen.has(f.id)) continue
      seen.add(f.id)
      subfolders.push({ kind: 'folder', key: folderKey(f.id), id: f.id, name: f.name, children: level(f.id) })
    }
    const own: NoteTreeNode[] = notes
      .filter((n) => folderOf(n) === parentId)
      .map((n) => ({ kind: 'note', key: noteKey(n.id), id: n.id, name: n.title || 'Untitled', restricted: n.dm_only }))
    return [...subfolders, ...own]
  }
  return level(null)
}

/** Notes whose title or a tag contains the query (case ignored), with the tags that matched. */
export function searchNotes(notes: NoteListItem[], query: string): { note: NoteListItem; tags: string[] }[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  return notes.flatMap((note) => {
    const tags = note.tags.filter((t) => t.toLowerCase().includes(q))
    const inTitle = (note.title || 'Untitled').toLowerCase().includes(q)
    return inTitle || tags.length > 0 ? [{ note, tags }] : []
  })
}

/** A folder's name with the names above it, "Research / Books", for menus that list every folder. */
export function folderPath(folders: FolderItem[], id: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]))
  const names: string[] = []
  const seen = new Set<string>()
  for (let f = byId.get(id); f && !seen.has(f.id); f = f.parent_id ? byId.get(f.parent_id) : undefined) {
    seen.add(f.id)
    names.unshift(f.name)
  }
  return names.join(' / ')
}
