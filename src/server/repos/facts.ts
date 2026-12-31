import 'server-only'
import { parseId } from '@/lib/data/ids'
import type { Executor } from '@/server/db'
import { fromDbBool } from '@/server/db/values'
import type { MemberActor } from '@/server/policy/can'

/** What every scope starts from: the user as an actor in the workspace, its owner, and its revision. */
export interface WorkspaceFacts {
  readonly actor: MemberActor
  readonly ownerId: string | null
  readonly revision: number
}

/**
 * The facts query (DL-T9): `profiles.approved`, `workspace_members.role`,
 * and `workspaces.type`, `owner_id` and `revision`, in one statement. Null
 * when either id isn't a UUID or the workspace doesn't exist. The actor's
 * role is null for a non-member and approval false for a user without a
 * profile; deciding what that allows is can()'s job.
 */
export async function loadWorkspaceFacts(db: Executor, userId: string, workspaceId: string): Promise<WorkspaceFacts | null> {
  const id = parseId(workspaceId)
  const user = parseId(userId)
  if (id === null || user === null) return null
  const row = await db
    .selectFrom('workspaces as w')
    .leftJoin('workspace_members as m', (join) => join.onRef('m.workspace_id', '=', 'w.id').on('m.user_id', '=', user))
    .leftJoin('profiles as p', (join) => join.on('p.id', '=', user))
    .select(['w.type', 'w.owner_id', 'w.revision', 'm.role', 'p.approved'])
    .where('w.id', '=', id)
    .executeTakeFirst()
  if (!row) return null
  return {
    actor: { userId: user, workspaceId: id, approved: fromDbBool(row.approved), role: row.role ?? null, workspaceType: row.type },
    ownerId: row.owner_id,
    revision: Number(row.revision),
  }
}
