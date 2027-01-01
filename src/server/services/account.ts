import 'server-only'
import type { Kysely } from 'kysely'
import { parseId } from '@/lib/data/ids'
import type { Database } from '@/server/db'
import { forUpdate } from '@/server/db/sql'
import { NotFound } from '@/server/errors'
import { expectOne } from '@/server/repos/shared'
import { removeWorkspaceFiles, type RemovedFiles, type StoragePort } from '@/server/storage'

// Deleting an account (spec §8): what handle_profile_delete did, plus the
// personal workspace's images, which nothing removed before. No screen
// calls it in this release.

/** What deleting an account reports: the personal workspace's images, removed after the commit. */
export interface AccountDeleted {
  readonly images: RemovedFiles
}

/**
 * Deletes the user's personal workspace, then their profile, in one
 * transaction. The rest follows the foreign keys: their memberships, sessions,
 * sign-in accounts and the invites they made go; shared workspaces they own
 * stay, with no owner; notes they wrote stay, with no author. The personal
 * workspace goes first because deleting the profile would leave it ownerless.
 * NotFound when there is no such user.
 */
export async function deleteAccount(db: Kysely<Database>, userId: string, storage: StoragePort): Promise<AccountDeleted> {
  const id = parseId(userId)
  if (id === null) throw new NotFound()
  const personal = await db.transaction().execute(async (trx) => {
    const profile = await forUpdate(trx, trx.selectFrom('profiles').select('id').where('id', '=', id)).executeTakeFirst()
    if (!profile) throw new NotFound()
    const rows = await trx.selectFrom('workspaces').select('id').where('owner_id', '=', id).where('type', '=', 'personal').execute()
    const ids = rows.map((r) => r.id)
    if (ids.length > 0) await trx.deleteFrom('workspaces').where('id', 'in', ids).where('type', '=', 'personal').execute()
    expectOne(await trx.deleteFrom('profiles').where('id', '=', id).executeTakeFirst())
    return ids
  })
  let removed = 0
  let error: string | undefined
  for (const workspaceId of personal) {
    const files = await removeWorkspaceFiles(storage, workspaceId)
    removed += files.removed
    error ??= files.error
  }
  return { images: error === undefined ? { removed } : { removed, error } }
}
