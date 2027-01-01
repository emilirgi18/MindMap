import 'server-only'
import { parseId } from '@/lib/data/ids'
import { DEFAULT_INVITE_ROLE, parseInviteRole } from '@/lib/data/roles'
import type { PendingInvite } from '@/lib/data/types'
import { fromDbTime, newId, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne } from './shared'

// A workspace's invites (DL-T13): the owner and admins of a shared workspace
// list, create and revoke them (invite.manage). Redeeming one is a service
// (DL-T14), because it approves the user and adds a membership together.

/** How long an invite lasts. The page says 7 days; the old database policy allowed 8. */
export const INVITE_DAYS = 7

const DAY_MS = 86_400_000

/** The invites not used and not expired, newest first. */
export async function listPending(w: WorkspaceReader | WorkspaceWriter, now = new Date()): Promise<PendingInvite[]> {
  w.require('invite.manage')
  const rows = await w.db
    .selectFrom('invites')
    .select(['id', 'token', 'role', 'expires_at', 'created_at'])
    .where('workspace_id', '=', w.workspaceId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', toDbTime(now))
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute()
  return rows.map((r) => ({ ...r, expires_at: fromDbTime(r.expires_at), created_at: fromDbTime(r.created_at) }))
}

/** A new invite giving `role` (editor unless said), for 7 days. Returns its id and token. */
export async function create(
  w: WorkspaceWriter,
  role: string = DEFAULT_INVITE_ROLE,
  now = new Date(),
): Promise<{ id: string; token: string }> {
  const inviteRole = parseInviteRole(role)
  if (inviteRole === null) throw new BadRequest('An invite makes an editor or a viewer.')
  w.require('invite.manage', { inviteRole })
  const id = newId()
  // A random v4 UUID: the token is the whole secret, so it isn't time-ordered like newId().
  const token = crypto.randomUUID()
  await w.db
    .insertInto('invites')
    .values({
      id,
      workspace_id: w.workspaceId,
      token,
      created_by: w.actor.userId,
      role: inviteRole,
      expires_at: toDbTime(new Date(now.getTime() + INVITE_DAYS * DAY_MS)),
      used_at: null,
      created_at: toDbTime(now),
    })
    .execute()
  return { id, token }
}

/** Deletes an invite of this workspace, so its link stops working. */
export async function revoke(w: WorkspaceWriter, inviteId: string): Promise<void> {
  w.require('invite.manage')
  const id = parseId(inviteId)
  if (id === null) throw new NotFound()
  expectOne(await w.db.deleteFrom('invites').where('id', '=', id).where('workspace_id', '=', w.workspaceId).executeTakeFirst())
}
