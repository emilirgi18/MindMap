import 'server-only'
import { parseId } from '@/lib/data/ids'
import type { SiteInvite, SiteUser, SiteWorkspace } from '@/lib/data/types'
import { fromDbBool, fromDbTime, toDbBool, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import type { SiteScope } from './scope'
import { expectOne } from './shared'

// The site admin's pages (DL-T13): users and approval, shared workspaces
// with their counts, and invites. openSite lets in only ADMIN_USER_ID, and
// every function checks site.admin again. Deleting a workspace is a service
// (DL-T14), because it removes stored images after the commit.

/** As today's invites page: the latest 200. */
export const SITE_INVITE_LIMIT = 200

/** Every user, newest first. */
export async function users(s: SiteScope): Promise<SiteUser[]> {
  s.require('site.admin')
  const rows = await s.db
    .selectFrom('profiles')
    .select(['id', 'full_name', 'email', 'approved', 'created_at'])
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .execute()
  return rows.map((r) => ({ ...r, approved: fromDbBool(r.approved), created_at: fromDbTime(r.created_at) }))
}

/** Lets a user in, or takes it back. The site admin never takes their own access away. */
export async function setApproved(s: SiteScope, userId: string, approved: boolean): Promise<void> {
  s.require('site.admin')
  const id = parseId(userId)
  if (id === null) throw new NotFound()
  if (id === s.actor.userId.toLowerCase() && !approved) throw new BadRequest('The site admin keeps their access.')
  await s.db.transaction().execute(async (trx) => {
    expectOne(
      await trx
        .updateTable('profiles')
        .set({ approved: toDbBool(approved), updated_at: toDbTime() })
        .where('id', '=', id)
        .executeTakeFirst(),
    )
  })
}

/** Every shared workspace, newest first, with its owner, its members and its notes (the trash included, as today). */
export async function workspaces(s: SiteScope): Promise<SiteWorkspace[]> {
  s.require('site.admin')
  const rows = await s.db
    .selectFrom('workspaces as w')
    .leftJoin('profiles as p', 'p.id', 'w.owner_id')
    .select((eb) => [
      'w.id',
      'w.name',
      'w.created_at',
      'p.full_name as owner_name',
      'p.email as owner_email',
      eb
        .selectFrom('workspace_members as m')
        .select((e) => e.fn.countAll().as('c'))
        .whereRef('m.workspace_id', '=', 'w.id')
        .as('members'),
      eb
        .selectFrom('notes as n')
        .select((e) => e.fn.countAll().as('c'))
        .whereRef('n.workspace_id', '=', 'w.id')
        .as('notes'),
    ])
    .where('w.type', '=', 'shared')
    .orderBy('w.created_at', 'desc')
    .orderBy('w.id')
    .execute()
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    created_at: fromDbTime(r.created_at),
    owner_name: r.owner_name,
    owner_email: r.owner_email,
    members: Number(r.members ?? 0),
    notes: Number(r.notes ?? 0),
  }))
}

/** The latest 200 invites of every workspace, with the workspace and who made each. */
export async function invites(s: SiteScope): Promise<SiteInvite[]> {
  s.require('site.admin')
  const rows = await s.db
    .selectFrom('invites as i')
    .leftJoin('workspaces as w', 'w.id', 'i.workspace_id')
    .leftJoin('profiles as p', 'p.id', 'i.created_by')
    .select([
      'i.id',
      'i.role',
      'i.expires_at',
      'i.used_at',
      'i.created_at',
      'w.name as workspace_name',
      'p.full_name as creator_name',
      'p.email as creator_email',
    ])
    .orderBy('i.created_at', 'desc')
    .orderBy('i.id')
    .limit(SITE_INVITE_LIMIT)
    .execute()
  return rows.map((r) => ({
    ...r,
    expires_at: fromDbTime(r.expires_at),
    used_at: r.used_at === null ? null : fromDbTime(r.used_at),
    created_at: fromDbTime(r.created_at),
  }))
}

/** Deletes any workspace's invite. */
export async function revokeInvite(s: SiteScope, inviteId: string): Promise<void> {
  s.require('site.admin')
  const id = parseId(inviteId)
  if (id === null) throw new NotFound()
  await s.db.transaction().execute(async (trx) => {
    expectOne(await trx.deleteFrom('invites').where('id', '=', id).executeTakeFirst())
  })
}
