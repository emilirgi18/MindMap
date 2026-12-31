'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { removeWorkspaceImages, type ImageCleanup } from '@/server/storage/workspaceImages'

// Guard: all admin actions verify the caller is the admin user
async function assertAdmin() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const adminId = process.env.ADMIN_USER_ID
  if (!user || !adminId || user.id !== adminId) {
    throw new Error('Forbidden')
  }
}

export async function setUserApproved(userId: string, approved: boolean) {
  await assertAdmin()
  const admin = createAdminClient()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (admin.from('profiles') as any).update({ approved }).eq('id', userId)
  revalidatePath('/admin/users')
}

/** What deleting a workspace reports. `images` is set once the row is gone. */
export type DeleteWorkspaceResult = { error?: string; images?: ImageCleanup }

/** Deletes a workspace: its notes, folders, board and members by cascade, then its stored images. */
export async function deleteWorkspace(workspaceId: string): Promise<DeleteWorkspaceResult> {
  await assertAdmin()
  const admin = createAdminClient()
  const { data, error } = await admin.from('workspaces').delete().eq('id', workspaceId).select('id')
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

export async function adminRevokeInvite(inviteId: string) {
  await assertAdmin()
  const admin = createAdminClient()
  await admin.from('invites').delete().eq('id', inviteId)
  revalidatePath('/admin/invites')
}
