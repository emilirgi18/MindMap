import 'server-only'
import { parseId } from '@/lib/data/ids'
import { parseAssignableRole, ROLES } from '@/lib/data/roles'
import type { Member } from '@/lib/data/types'
import { BadRequest, NotFound } from '@/server/errors'
import type { WorkspaceReader, WorkspaceWriter } from './scope'
import { expectOne } from './shared'

// Members (DL-T13). Every member sees the list, names and emails included,
// as today. Only the owner changes roles or removes members, never their own
// row or another owner's (member.manage); anyone but the owner may leave.

type Reader = WorkspaceReader | WorkspaceWriter

const rank = (role: string) => {
  const i = (ROLES as readonly string[]).indexOf(role)
  return i === -1 ? ROLES.length : i
}

/** The members: owner first, then admins, editors and viewers, each by name. A role that isn't known sorts last. */
export async function list(w: Reader): Promise<Member[]> {
  const rows = await w.db
    .selectFrom('workspace_members as m')
    .innerJoin('profiles as p', 'p.id', 'm.user_id')
    .select(['m.user_id', 'm.role', 'p.full_name', 'p.email'])
    .where('m.workspace_id', '=', w.workspaceId)
    .execute()
  const name = (m: Member) => (m.full_name ?? m.email).toLowerCase()
  return rows.sort(
    (a, b) => rank(a.role) - rank(b.role) || name(a).localeCompare(name(b)) || (a.user_id < b.user_id ? -1 : 1),
  )
}

/** The target's parsed id and stored role, when they are a member here. NotFound otherwise. */
async function target(w: WorkspaceWriter, userId: string): Promise<{ id: string; role: string }> {
  const id = parseId(userId)
  if (id === null) throw new NotFound()
  const row = await w.db
    .selectFrom('workspace_members')
    .select('role')
    .where('workspace_id', '=', w.workspaceId)
    .where('user_id', '=', id)
    .executeTakeFirst()
  if (!row) throw new NotFound()
  return { id, role: row.role }
}

/** Gives a member another role: admin, editor or viewer. */
export async function changeRole(w: WorkspaceWriter, userId: string, newRole: string): Promise<void> {
  const role = parseAssignableRole(newRole)
  if (role === null) throw new BadRequest('A member can be an admin, an editor or a viewer.')
  const member = await target(w, userId)
  w.require('member.manage', { targetUserId: member.id, targetRole: member.role, newRole: role })
  expectOne(
    await w.db
      .updateTable('workspace_members')
      .set({ role })
      .where('workspace_id', '=', w.workspaceId)
      .where('user_id', '=', member.id)
      .executeTakeFirst(),
  )
}

/** Removes a member from the workspace. */
export async function remove(w: WorkspaceWriter, userId: string): Promise<void> {
  const member = await target(w, userId)
  w.require('member.manage', { targetUserId: member.id, targetRole: member.role })
  expectOne(
    await w.db
      .deleteFrom('workspace_members')
      .where('workspace_id', '=', w.workspaceId)
      .where('user_id', '=', member.id)
      .executeTakeFirst(),
  )
}

/** The actor leaves the workspace. The owner can't: nobody would own it. */
export async function leave(w: WorkspaceWriter): Promise<void> {
  w.require('member.leave')
  expectOne(
    await w.db
      .deleteFrom('workspace_members')
      .where('workspace_id', '=', w.workspaceId)
      .where('user_id', '=', w.actor.userId)
      .executeTakeFirst(),
  )
}
