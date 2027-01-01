import 'server-only'

// The start of StoragePort (architect file). DL-T14's deletes need only
// removePrefix; DL-T17 adds the upload and read URLs and the Supabase
// adapter, which takes over today's removeWorkspaceImages.

/** What became of the files under a prefix. With `error`, some or all of them are still stored. */
export interface RemovedFiles {
  readonly removed: number
  readonly error?: string
}

export interface StoragePort {
  /** Deletes every file under `prefix`. Reports a failure in `error` rather than throwing. */
  removePrefix(prefix: string): Promise<RemovedFiles>
}

/** Where a workspace's images live (ADR-007): `<workspace id>/images`. Only for a parsed id. */
export function workspaceImagePrefix(workspaceId: string): string {
  return `${workspaceId}/images`
}

/**
 * Removes a deleted workspace's images. Call it after the commit, so a delete
 * that rolls back keeps them. A failure is logged and reported, never thrown:
 * the workspace stays deleted, and its images stay, unreachable, until someone
 * removes them (as today).
 */
export async function removeWorkspaceFiles(storage: StoragePort, workspaceId: string): Promise<RemovedFiles> {
  let result: RemovedFiles
  try {
    result = await storage.removePrefix(workspaceImagePrefix(workspaceId))
  } catch (err) {
    result = { removed: 0, error: err instanceof Error ? err.name : 'Error' }
  }
  if (result.error !== undefined) {
    console.error('[storage] images left after deleting a workspace', { workspaceId, removed: result.removed, error: result.error })
  }
  return result
}
