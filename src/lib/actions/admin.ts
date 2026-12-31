'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { removeWorkspaceImages, type ImageCleanup } from '@/server/storage/workspaceImages'

/** What a site-admin action reports: nothing when it worked. */
export type AdminResult = { error?: string }

/** The caller's id when they are the site's admin, or null. Every action below asks first. */
async function siteAdminId(): Promise<string | null> {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const adminId = process.env.ADMIN_USER_ID
  return user && adminId && user.id === adminId ? user.id : null
}

/** Lets someone in (or takes it back). The site admin never takes their own access away. */
export async function setUserApproved(userId: string, approved: boolean): Promise<AdminResult> {
  const adminId = await siteAdminId()
  if (!adminId) return { error: 'Forbidden' }
  if (userId === adminId && !approved) return { error: 'The site admin keeps their access' }
  const { data, error } = await createAdminClient()
    .from('profiles')
    .update({ approved })
    .eq('id', userId)
    .select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Not found' }
  revalidatePath('/admin/users')
  return {}
}

/** What deleting a workspace reports. `images` is set once the row is gone. */
export type DeleteWorkspaceResult = AdminResult & { images?: ImageCleanup }

/**
 * Deletes a shared workspace: its notes, folders, board and members by cascade, then its
 * stored images. Never a personal one.
 */
export async function deleteWorkspace(workspaceId: string): Promise<DeleteWorkspaceResult> {
  if (!(await siteAdminId())) return { error: 'Forbidden' }
  const admin = createAdminClient()
  const { data, error } = await admin
    .from('workspaces')
    .delete()
    .eq('id', workspaceId)
    .eq('type', 'campaign')
    .select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Not found' }

  // Storage has no cascade. Only now that the row is gone, so a failed delete
  // keeps its images. A storage failure doesn't bring the workspace back:
  // the images stay, unreachable, until someone removes them.
  const images = await removeWorkspaceImages(admin, workspaceId)
  if (images.error) {
    console.error('[deleteWorkspace] images left in storage', { workspaceId, removed: images.removed, error: images.error })
  }
  revalidatePath('/admin/workspaces')
  return { images }
}

export async function adminRevokeInvite(inviteId: string): Promise<AdminResult> {
  if (!(await siteAdminId())) return { error: 'Forbidden' }
  const { data, error } = await createAdminClient().from('invites').delete().eq('id', inviteId).select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Not found' }
  revalidatePath('/admin/invites')
  return {}
}
