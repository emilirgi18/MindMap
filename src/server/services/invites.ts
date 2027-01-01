import 'server-only'
import type { Kysely } from 'kysely'
import { parseId } from '@/lib/data/ids'
import { parseInviteRole } from '@/lib/data/roles'
import type { InviteState } from '@/lib/data/types'
import type { CurrentUser } from '@/server/auth'
import { getDb, type Database } from '@/server/db'
import { forUpdate, insertIgnore } from '@/server/db/sql'
import { fromDbBool, toDbBool, toDbTime } from '@/server/db/values'
import { NotFound } from '@/server/errors'
import { expectOne } from '@/server/repos/shared'

// Using an invite link (spec §8): what get_invite and redeem_invite did.
// The invite page signs the visitor in first, peeks to say why a link can't
// be used, then redeems. Times are compared with a bound `now`, never the
// database's clock.

/**
 * What the link can do now, or null when it isn't a link to a shared
 * workspace (unknown, revoked, or not a token at all). An invite expiring at
 * exactly `now` has expired, as redeem sees it.
 */
export async function peek(db: Kysely<Database>, token: string, now = new Date()): Promise<InviteState | null> {
  const id = parseId(token)
  if (id === null) return null
  const invite = await db
    .selectFrom('invites as i')
    .innerJoin('workspaces as w', 'w.id', 'i.workspace_id')
    .select(['i.used_at', 'i.expires_at'])
    .where('i.token', '=', id)
    .where('w.type', '=', 'shared')
    .executeTakeFirst()
  if (!invite) return null
  if (invite.used_at !== null) return 'used'
  return new Date(invite.expires_at).getTime() > now.getTime() ? 'open' : 'expired'
}

/**
 * Lets the user in with the invite, in one transaction, and returns the
 * workspace's id:
 * 1. find the invite, then lock its workspace's row and then the invite's,
 *    the order every write takes, so two redemptions of one link wait for
 *    each other and the second finds it used;
 * 2. check the invite is unused and unexpired and the workspace is shared;
 * 3. approve the user: an invite is approval enough (ADR-002);
 * 4. add the membership with the invite's role, leaving an existing member's
 *    role as it is;
 * 5. mark the invite used.
 * NotFound when the link can't be used; peek says why.
 */
export async function redeem(db: Kysely<Database>, user: CurrentUser, token: string, now = new Date()): Promise<string> {
  const id = parseId(token)
  if (id === null) throw new NotFound()
  return db.transaction().execute(async (trx) => {
    const found = await trx.selectFrom('invites').select('workspace_id').where('token', '=', id).executeTakeFirst()
    if (!found) throw new NotFound()
    const workspace = await forUpdate(trx, trx.selectFrom('workspaces').select('type').where('id', '=', found.workspace_id)).executeTakeFirst()
    if (workspace?.type !== 'shared') throw new NotFound()

    const invite = await forUpdate(
      trx,
      trx
        .selectFrom('invites')
        .select(['id', 'workspace_id', 'role'])
        .where('token', '=', id)
        .where('used_at', 'is', null)
        .where('expires_at', '>', toDbTime(now)),
    ).executeTakeFirst()
    const role = parseInviteRole(invite?.role)
    if (!invite || role === null) throw new NotFound()

    const profile = await trx.selectFrom('profiles').select('approved').where('id', '=', user.id).executeTakeFirst()
    if (!profile) throw new NotFound()
    if (!fromDbBool(profile.approved)) {
      expectOne(await trx.updateTable('profiles').set({ approved: toDbBool(true), updated_at: toDbTime(now) }).where('id', '=', user.id).executeTakeFirst())
    }
    await insertIgnore(trx, 'workspace_members', { workspace_id: invite.workspace_id, user_id: user.id, role, joined_at: toDbTime(now) }, ['workspace_id', 'user_id'])
    expectOne(await trx.updateTable('invites').set({ used_at: toDbTime(now) }).where('id', '=', invite.id).executeTakeFirst())
    return invite.workspace_id
  })
}

/** peek for the invite page, which gets no database (staff file). */
export async function peekInvite(token: string): Promise<InviteState | null> {
  return peek(getDb(), token)
}

/** redeem for the invite page, as this user. */
export async function redeemInvite(user: CurrentUser, token: string): Promise<string> {
  return redeem(getDb(), user, token)
}
