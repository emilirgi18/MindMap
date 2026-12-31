import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { IMAGE_BUCKET, isWorkspaceId } from '@/lib/images'

// Not in a 'use server' file on purpose: every function exported from one is
// a Server Action that anyone can POST to. This one deletes with the
// service-role client and checks nobody, so only server code may call it.

/** list() returns at most this many entries a call, and remove() is sent the same number at a time. */
const PAGE_SIZE = 100

/** What became of a deleted workspace's images. With `error`, some or all of them are still stored. */
export type ImageCleanup = { removed: number; error?: string }

/**
 * Deletes every object under `<workspace id>/images/` in the image bucket
 * (ADR-007's layout). Call it with the service-role client, and only after
 * the workspace row is gone: then nobody is a member, so the storage policy
 * refuses new uploads there while this runs. Never throws.
 */
export async function removeWorkspaceImages(
  client: Pick<SupabaseClient, 'storage'>,
  workspaceId: string,
): Promise<ImageCleanup> {
  // Anything but a UUID could name the bucket's root or someone else's folder.
  if (!isWorkspaceId(workspaceId)) return { removed: 0, error: 'Not a workspace id' }

  const folder = `${workspaceId}/images`
  let removed = 0
  try {
    const bucket = client.storage.from(IMAGE_BUCKET)
    // List every page first, then remove. Removing between pages would
    // shift the later ones down, and paging by offset would skip files.
    const paths: string[] = []
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data, error } = await bucket.list(folder, {
        limit: PAGE_SIZE,
        offset,
        sortBy: { column: 'name', order: 'asc' },
      })
      if (error) return { removed, error: error.message }
      // Entries without an id are folders. The app makes none under images/.
      for (const item of data) if (item.id) paths.push(`${folder}/${item.name}`)
      if (data.length < PAGE_SIZE) break
    }

    for (let i = 0; i < paths.length; i += PAGE_SIZE) {
      const { data, error } = await bucket.remove(paths.slice(i, i + PAGE_SIZE))
      if (error) return { removed, error: error.message }
      removed += data.length
    }
    if (removed < paths.length) {
      return { removed, error: `${paths.length - removed} of ${paths.length} images were not removed` }
    }
    return { removed }
  } catch (error) {
    // storage-js returns its own errors but rethrows others, a network failure for one.
    return { removed, error: error instanceof Error ? error.message : String(error) }
  }
}
