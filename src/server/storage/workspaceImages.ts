import 'server-only'
import { IMAGE_BUCKET, isWorkspaceId } from '@/lib/images'
import { supabaseStorage, type StorageClient } from '@/server/adapters/supabase/storage.supabase'
import { workspaceImagePrefix, type RemovedFiles } from './index'

// Not in a 'use server' file on purpose: every function exported from one is
// a Server Action that anyone can POST to. This one deletes with the
// service-role client and checks nobody, so only server code may call it.
// The site admin's delete action still calls it with its own client, until
// the admin pages move onto deleteWorkspace and removeWorkspaceFiles (DL-T22).

/** What became of a deleted workspace's images. With `error`, some or all of them are still stored. */
export type ImageCleanup = RemovedFiles

/**
 * Deletes every object under `<workspace id>/images/` in the image bucket
 * (ADR-007's layout). Call it only after the workspace row is gone. Never throws.
 */
export async function removeWorkspaceImages(client: StorageClient, workspaceId: string): Promise<ImageCleanup> {
  // Anything but a UUID could name the bucket's root or someone else's folder.
  if (!isWorkspaceId(workspaceId)) return { removed: 0, error: 'Not a workspace id' }
  return supabaseStorage(client, IMAGE_BUCKET).removePrefix(workspaceImagePrefix(workspaceId))
}
