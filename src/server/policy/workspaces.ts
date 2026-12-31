import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { fromDbBool } from '@/server/db/values'
import { can, type MemberActor } from './can'

/** What the rules need to know about one user and one workspace. */
export type WorkspaceAccessFacts = MemberActor

/**
 * Can this user open the workspace's files (note images)? `can(…,
 * 'workspace.view')`: any approved member, viewers included. A thin wrapper
 * until DL-T23 moves the image route onto the scopes.
 */
export function canViewWorkspaceFiles(facts: WorkspaceAccessFacts): boolean {
  return can(facts, 'workspace.view')
}

/** Loads the facts in one query. A user without a profile is not approved; a non-member has no role and no type. */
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
    .leftJoin('workspaces as w', 'w.id', 'm.workspace_id')
    .select(['p.approved', 'm.role', 'w.type'])
    .where('p.id', '=', userId)
    .executeTakeFirst()
  return {
    userId,
    workspaceId,
    approved: fromDbBool(row?.approved),
    role: row?.role ?? null,
    workspaceType: row?.type ?? null,
  }
}
