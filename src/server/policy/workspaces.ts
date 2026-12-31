import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'

/** Roles the app knows, as 0003_switch names them. Anything else is denied. */
export const MEMBER_ROLES: ReadonlySet<string> = new Set(['owner', 'admin', 'editor', 'viewer'])

/** What the rules need to know about one user and one workspace. */
export interface WorkspaceAccessFacts {
  approved: boolean
  /** The user's role in the workspace, or null when not a member. */
  role: string | null
}

/**
 * Can this user open the workspace's files (note images)? Approved and a
 * member, viewers included (spec §7). Denies unknown roles.
 */
export function canViewWorkspaceFiles(facts: WorkspaceAccessFacts): boolean {
  return facts.approved && facts.role !== null && MEMBER_ROLES.has(facts.role)
}

/** Loads the facts in one query. A user without a profile is not approved. */
export async function loadWorkspaceAccess(
  db: Kysely<Database>,
  userId: string,
  workspaceId: string,
): Promise<WorkspaceAccessFacts> {
  const row = await db
    .selectFrom('profiles as p')
    .leftJoin('workspace_members as m', (join) =>
      join.on('m.workspace_id', '=', workspaceId).onRef('m.user_id', '=', 'p.id'),
    )
    .select(['p.approved', 'm.role'])
    .where('p.id', '=', userId)
    .executeTakeFirst()
  return { approved: fromDbBool(row?.approved), role: row?.role ?? null }
}
