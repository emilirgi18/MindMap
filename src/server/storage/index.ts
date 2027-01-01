import 'server-only'
import { IMAGE_BUCKET } from '@/lib/images'
import { readSupabaseStorageConfig, serviceRoleStorageClient, supabaseStorage } from '@/server/adapters/supabase/storage.supabase'

// StoragePort (architect file): where note images are kept. The app decides
// who may upload or read a file before it asks for a URL; the store only
// signs one. Supabase Storage answers today (adapters/supabase).

/** What became of the files under a prefix. With `error`, some or all of them are still stored. */
export interface RemovedFiles {
  readonly removed: number
  readonly error?: string
}

/** Where the browser sends one file: a PUT of the raw file to `url`, with these headers. */
export interface UploadUrl {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
}

export interface StoragePort {
  /** A URL the browser can PUT this one file to, for a while. It never replaces a file already there. */
  createUploadUrl(path: string, contentType: string): Promise<UploadUrl>
  /** A URL that reads the file for `seconds`, or null when there is no such file. */
  createReadUrl(path: string, seconds: number): Promise<string | null>
  /** Deletes every file under `prefix`. Reports a failure in `error` rather than throwing. */
  removePrefix(prefix: string): Promise<RemovedFiles>
}

declare global {
  var __mindmapStorage: StoragePort | undefined
}

/**
 * The app's store, made on first use like the auth instance, so a build
 * needs no storage settings. A missing one is named when a file is asked for.
 */
export function getStorage(): StoragePort {
  globalThis.__mindmapStorage ??= supabaseStorage(serviceRoleStorageClient(readSupabaseStorageConfig()), IMAGE_BUCKET)
  return globalThis.__mindmapStorage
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
