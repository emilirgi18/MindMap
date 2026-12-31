'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'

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

/** Deletes a shared workspace and, by cascade, its notes, folders, board and members. Never a personal one. */
export async function deleteWorkspace(workspaceId: string): Promise<AdminResult> {
  if (!(await siteAdminId())) return { error: 'Forbidden' }
  const { data, error } = await createAdminClient()
    .from('workspaces')
    .delete()
    .eq('id', workspaceId)
    .eq('type', 'campaign')
    .select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Not found' }
  revalidatePath('/admin/workspaces')
  return {}
}

export async function adminRevokeInvite(inviteId: string): Promise<AdminResult> {
  if (!(await siteAdminId())) return { error: 'Forbidden' }
  const { data, error } = await createAdminClient().from('invites').delete().eq('id', inviteId).select('id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: 'Not found' }
  revalidatePath('/admin/invites')
  return {}
}
