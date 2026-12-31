import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { loadWorkspaceFacts } from '@/server/repos/facts'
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

/**
 * The scopes' facts query (`repos/facts.ts`). A user without a profile is
 * not approved and a non-member has no role; a workspace that doesn't exist,
 * or an id that isn't one, gives neither.
 */
export async function loadWorkspaceAccess(
  db: Kysely<Database>,
  userId: string,
  workspaceId: string,
): Promise<WorkspaceAccessFacts> {
  const facts = await loadWorkspaceFacts(db, userId, workspaceId)
  return facts?.actor ?? { userId, workspaceId, approved: false, role: null, workspaceType: null }
}
