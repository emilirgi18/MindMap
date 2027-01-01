'use server'

import { redirect } from 'next/navigation'
import { toActionResult, type ActionResult } from '@/server/errors'
import { createSharedWorkspaceForCurrentUser, renameWorkspace as rename } from '@/server/services/workspaces'
import { actionWrite } from '@/server/services/writes'

// Workspace writes (DL-T20). Deleting one is the admin's and the owner's,
// with its images (DL-T21).

/** A new shared workspace owned by the signed-in user, approved users only; then goes to it. `{ error }` when it can't be made. */
export async function createSharedWorkspace(name: unknown): Promise<{ error: string }> {
  const result = await toActionResult(() => createSharedWorkspaceForCurrentUser(name))
  if (result.error !== undefined) return { error: result.error }
  redirect(`/workspace/${result.data}`)
}

/** Renames a workspace: its owner only. */
export async function renameWorkspace(workspaceId: unknown, name: unknown): Promise<ActionResult<void>> {
  return actionWrite(workspaceId, (w) => rename(w, name))
}
