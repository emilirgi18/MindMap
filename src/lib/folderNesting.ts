// Where a folder may go: never inside itself or a folder inside it. Shared by the sidebar's menus
// and the server action that stores the move, so both refuse the same moves.

export type FolderLink = { id: string; parent_id: string | null }

/**
 * Whether putting `folderId` inside `parentId` would put it inside itself: `parentId` is the folder
 * or one of the folders inside it. The top level (null) is always fine. A loop already stored
 * above `parentId` stops the walk instead of hanging it.
 */
export function wouldNestInItself(folders: FolderLink[], folderId: string, parentId: string | null): boolean {
  const parentOf = new Map(folders.map((f) => [f.id, f.parent_id]))
  const seen = new Set<string>()
  for (let at = parentId; at && !seen.has(at); at = parentOf.get(at) ?? null) {
    if (at === folderId) return true
    seen.add(at)
  }
  return false
}
