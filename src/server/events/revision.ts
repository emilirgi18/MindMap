import 'server-only'
import type { Transaction } from 'kysely'
import type { CurrentUser } from '@/server/auth'
import type { Database, Executor } from '@/server/db'
import { NotFound } from '@/server/errors'
import { can } from '@/server/policy/can'
import { loadWorkspaceFacts } from '@/server/repos/facts'

// The workspace revision (spec §4): every write bumps it, open tabs poll it
// and refetch when it moves. Yjs document saves don't bump it.

/**
 * Adds one to the workspace's revision, in the caller's transaction. False
 * when there is no such workspace. Only writeWorkspace calls it, as its first
 * statement: on Postgres and MySQL that takes the workspace's row lock, so
 * writes to one workspace commit one after another.
 */
export async function bumpRevision(trx: Transaction<Database>, workspaceId: string): Promise<boolean> {
  const result = await trx
    .updateTable('workspaces')
    .set((eb) => ({ revision: eb('revision', '+', 1) }))
    .where('id', '=', workspaceId)
    .executeTakeFirst()
  return Number(result.numUpdatedRows) === 1
}

/** The workspace's revision, for anyone who may see the workspace. NotFound for everyone else. One query. */
export async function readRevision(db: Executor, user: CurrentUser, workspaceId: string): Promise<number> {
  const facts = await loadWorkspaceFacts(db, user.id, workspaceId)
  if (facts === null || !can(facts.actor, 'workspace.view')) throw new NotFound()
  return facts.revision
}
