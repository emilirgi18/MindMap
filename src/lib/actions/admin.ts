'use server'

import { revalidatePath } from 'next/cache'
import { toActionResult, type ActionResult } from '@/server/errors'
import * as site from '@/server/repos/site'
import { deleteWorkspaceForCurrentUser, type WorkspaceDeleted } from '@/server/services/workspaces'
import { flagArg, siteAsCurrentUser } from '@/server/services/writes'

// The site admin's writes (DL-T21). openSite lets in only ADMIN_USER_ID:
// anyone else is told the item doesn't exist, and nothing changes. Each
// refreshes its admin page once the write has landed.

async function siteWrite<T>(page: string, fn: () => Promise<T>): Promise<ActionResult<T>> {
  const result = await toActionResult(fn)
  if (result.error === undefined) revalidatePath(page)
  return result
}

/** Lets someone in, or takes it back. The site admin never takes their own access away. */
export async function setUserApproved(userId: unknown, approved: unknown): Promise<ActionResult<void>> {
  return siteWrite('/admin/users', () => siteAsCurrentUser((s) => site.setApproved(s, userId as string, flagArg(approved))))
}

/**
 * Deletes a shared workspace, never a personal one: its members, folders,
 * board, notes and invites by cascade, then its stored images once the
 * delete has committed (services/workspaces.ts). A storage failure keeps the
 * delete and is reported in `images.error`.
 */
export async function deleteWorkspace(workspaceId: unknown): Promise<ActionResult<WorkspaceDeleted>> {
  return siteWrite('/admin/workspaces', () => deleteWorkspaceForCurrentUser(workspaceId))
}

/** Deletes any workspace's invite link. */
export async function adminRevokeInvite(inviteId: unknown): Promise<ActionResult<void>> {
  return siteWrite('/admin/invites', () => siteAsCurrentUser((s) => site.revokeInvite(s, inviteId as string)))
}
