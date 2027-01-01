'use server'

import type { ActionResult } from '@/server/errors'
import * as invites from '@/server/repos/invites'
import { actionWrite } from '@/server/services/writes'

// Invite links (DL-T21), one transaction as the signed-in user, for owners
// and admins (`invite.manage`). A link lets one person join with its role,
// editor unless another is named, for 7 days. Each write refreshes the
// workspace's pages, the members page among them.

/** A new link for this workspace. Its token shows on the members page once it refreshes. */
export async function createInvite(workspaceId: unknown, role?: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, async (w) => {
    await invites.create(w, role === undefined ? undefined : (role as string))
  })
}

/** Deletes one of this workspace's links, so it stops working. */
export async function revokeInvite(inviteId: unknown, workspaceId: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => invites.revoke(w, inviteId as string))
}
