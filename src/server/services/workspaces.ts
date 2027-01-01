import 'server-only'
import type { Kysely } from 'kysely'
import { parseId } from '@/lib/data/ids'
import { PERSONAL_WORKSPACE_NAME, WORKSPACE_NAME_MAX, parseName } from '@/lib/data/names'
import { parseRole, parseWorkspaceType } from '@/lib/data/roles'
import type { MemberWorkspace } from '@/lib/data/types'
import { requireUser, type CurrentUser } from '@/server/auth'
import { getDb, type Database, type Executor } from '@/server/db'
import { forUpdate } from '@/server/db/sql'
import { fromDbBool, newId, toDbTime } from '@/server/db/values'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import { expectOne } from '@/server/repos/shared'
import { isSiteAdmin, openSite, writeWorkspace, type WorkspaceReader, type WorkspaceWriter } from '@/server/repos/scope'
import { getStorage, removeWorkspaceFiles, type RemovedFiles, type StoragePort } from '@/server/storage'

// Making, renaming and deleting workspaces (spec §8): what handle_new_user,
// create_campaign_workspace, renameWorkspace and the admin page's
// service-role delete did. Each runs in one transaction of its own.

/** Inserts a workspace and its owner's membership. */
async function insertWorkspace(trx: Executor, ownerId: string, type: 'personal' | 'shared', name: string): Promise<string> {
  const id = newId()
  const at = toDbTime()
  await trx.insertInto('workspaces').values({ id, owner_id: ownerId, type, name, created_at: at }).execute()
  await trx.insertInto('workspace_members').values({ workspace_id: id, user_id: ownerId, role: 'owner', joined_at: at }).execute()
  return id
}

/**
 * The user's own workspace, "My Notes", made the first time and found after
 * that, so the sign-up hook and the home page's healing can both call it.
 * The profile's row lock makes two calls at once wait for each other, so
 * they make one workspace. NotFound when the user has no profile.
 */
export async function createPersonalWorkspace(db: Kysely<Database>, userId: string): Promise<string> {
  const id = parseId(userId)
  if (id === null) throw new NotFound()
  return db.transaction().execute(async (trx) => {
    const profile = await forUpdate(trx, trx.selectFrom('profiles').select('id').where('id', '=', id)).executeTakeFirst()
    if (!profile) throw new NotFound()
    const existing = await trx
      .selectFrom('workspaces')
      .select('id')
      .where('owner_id', '=', id)
      .where('type', '=', 'personal')
      .orderBy('created_at')
      .orderBy('id')
      .executeTakeFirst()
    return existing ? existing.id : insertWorkspace(trx, id, 'personal', PERSONAL_WORKSPACE_NAME)
  })
}

/** A new shared workspace owned by the user. BadRequest for a bad name, Forbidden unless the user is approved. */
export async function createSharedWorkspace(db: Kysely<Database>, user: CurrentUser, name: string): Promise<string> {
  const parsed = workspaceName(name)
  return db.transaction().execute(async (trx) => {
    const profile = await trx.selectFrom('profiles').select('approved').where('id', '=', user.id).executeTakeFirst()
    if (!profile || !fromDbBool(profile.approved)) throw new Forbidden()
    return insertWorkspace(trx, user.id, 'shared', parsed)
  })
}

/** The same, for the signed-in user (the createSharedWorkspace action). Answers its id. */
export async function createSharedWorkspaceForCurrentUser(name: unknown): Promise<string> {
  return createSharedWorkspace(getDb(), await requireUser(), name as string)
}

function workspaceName(name: unknown): string {
  const parsed = parseName(name, WORKSPACE_NAME_MAX)
  if (parsed === null) throw new BadRequest(`A workspace needs a name of up to ${WORKSPACE_NAME_MAX} characters.`)
  return parsed
}

/** Renames the workspace: its owner only (`workspace.rename`). */
export async function renameWorkspace(w: WorkspaceWriter, name: unknown): Promise<void> {
  w.require('workspace.rename')
  const text = workspaceName(name)
  expectOne(await w.db.updateTable('workspaces').set({ name: text }).where('id', '=', w.workspaceId).executeTakeFirst())
}

/** What deleting a workspace reports: its images, removed after the commit. */
export interface WorkspaceDeleted {
  readonly images: RemovedFiles
}

/** Deletes the row. Its members, folders, board, notes (with their links and tags) and invites go by cascade. */
async function deleteRow(trx: Executor, id: string): Promise<void> {
  expectOne(await trx.deleteFrom('workspaces').where('id', '=', id).where('type', '=', 'shared').executeTakeFirst())
}

/**
 * Deletes a shared workspace, never a personal one, then its images. Allowed
 * for its owner, and for the site admin from the admin pages
 * (`workspace.delete`). Both paths lock the workspace row first, as every
 * write does. NotFound for a workspace the user can't see, Forbidden for a
 * member who may not delete it.
 */
export async function deleteWorkspace(
  db: Kysely<Database>,
  user: CurrentUser,
  workspaceId: string,
  storage: StoragePort,
  adminUserId = process.env.ADMIN_USER_ID,
): Promise<WorkspaceDeleted> {
  const id = parseId(workspaceId)
  if (id === null) throw new NotFound()
  if (isSiteAdmin(user, adminUserId)) {
    const s = await openSite(db, user, adminUserId)
    await db.transaction().execute(async (trx) => {
      const row = await forUpdate(trx, trx.selectFrom('workspaces').select('type').where('id', '=', id)).executeTakeFirst()
      if (!row) throw new NotFound()
      s.require('workspace.delete', { workspaceType: row.type })
      await deleteRow(trx, id)
    })
  } else {
    await writeWorkspace(db, user, id, async (w) => {
      w.require('workspace.delete')
      await deleteRow(w.db, id)
    })
  }
  return { images: await removeWorkspaceFiles(storage, id) }
}

/** deleteWorkspace as the signed-in user, on the app's store (DL-T21): the admin pages' delete. */
export async function deleteWorkspaceForCurrentUser(workspaceId: unknown): Promise<WorkspaceDeleted> {
  const user = await requireUser()
  return deleteWorkspace(getDb(), user, typeof workspaceId === 'string' ? workspaceId : '', getStorage())
}

/**
 * The workspaces the user is a member of, with their role, for the workspace
 * switcher: the personal one first, then by name. Rows with a role or type
 * this code doesn't know are left out, as can() refuses them.
 */
export async function memberWorkspaces(db: Kysely<Database>, userId: string): Promise<MemberWorkspace[]> {
  const rows = await db
    .selectFrom('workspace_members as m')
    .innerJoin('workspaces as w', 'w.id', 'm.workspace_id')
    .select(['w.id', 'w.name', 'w.type', 'w.owner_id', 'm.role'])
    .where('m.user_id', '=', userId)
    .execute()
  const known: MemberWorkspace[] = []
  for (const r of rows) {
    const type = parseWorkspaceType(r.type)
    const role = parseRole(r.role)
    if (type !== null && role !== null) known.push({ id: r.id, name: r.name, type, owner_id: r.owner_id, role })
  }
  return known.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'personal' ? -1 : 1))
}

/** memberWorkspaces for a page, which gets no database (staff file). */
export async function memberWorkspacesOf(user: CurrentUser): Promise<MemberWorkspace[]> {
  return memberWorkspaces(getDb(), user.id)
}

/** The workspace's name, for a page's heading. */
export async function workspaceNameOf(r: WorkspaceReader): Promise<string> {
  const row = await r.db.selectFrom('workspaces').select('name').where('id', '=', r.workspaceId).executeTakeFirst()
  if (!row) throw new NotFound()
  return row.name
}
