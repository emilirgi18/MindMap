import 'server-only'
import type { Kysely, Transaction } from 'kysely'
import { parseId } from '@/lib/data/ids'
import { parseRole, parseWorkspaceType, type Role, type WorkspaceType } from '@/lib/data/roles'
import type { CurrentUser } from '@/server/auth'
import type { Database } from '@/server/db'
import { Forbidden, NotFound } from '@/server/errors'
import { bumpRevision } from '@/server/events/revision'
import { can, type Action, type MemberActor, type ResourceArgs, type SiteActor } from '@/server/policy/can'
import { loadWorkspaceFacts, type WorkspaceFacts } from './facts'

// Scopes (spec §3, architect file): everything a page, route or action does
// with a workspace starts here, for one signed-in user. openWorkspace reads,
// writeWorkspace writes in one transaction that bumps the revision, openSite
// serves the site admin's pages. Approval and role are read from the
// database every time, never from the session cookie. Repositories (DL-T10
// on) take a scope and use its `db`: inside writeWorkspace's `fn` that is the
// transaction, and the database itself must not be used there (SQLite and
// PGlite have one connection, which the transaction holds).

/** A member let in by a scope: approved, with a known role in a workspace of a known type. */
export interface WorkspaceActor extends MemberActor {
  readonly approved: true
  readonly role: Role
  readonly workspaceType: WorkspaceType
}

interface Checks {
  /** can() for this scope's actor. */
  can<A extends Action>(action: A, ...resource: ResourceArgs<A>): boolean
  /** Throws Forbidden unless can(). Routes answer Forbidden as 404 too. */
  require<A extends Action>(action: A, ...resource: ResourceArgs<A>): void
}

export interface WorkspaceScope<E extends Kysely<Database> | Transaction<Database>> extends Checks {
  readonly db: E
  readonly actor: WorkspaceActor
  readonly workspaceId: string
  readonly ownerId: string | null
}

/** What openWorkspace gives: reads, outside any transaction. */
export type WorkspaceReader = WorkspaceScope<Kysely<Database>>
/** What writeWorkspace gives its `fn`: the same, on the write's transaction. */
export type WorkspaceWriter = WorkspaceScope<Transaction<Database>>

export interface SiteScope extends Checks {
  readonly db: Kysely<Database>
  readonly actor: SiteActor
}

function checksFor(actor: WorkspaceActor | SiteActor): Checks {
  const allowed = (action: Action, resource: unknown) => (can as (a: typeof actor, x: Action, r?: unknown) => boolean)(actor, action, resource)
  return {
    can: (action, ...[resource]) => allowed(action, resource),
    require: (action, ...[resource]) => {
      if (!allowed(action, resource)) throw new Forbidden()
    },
  }
}

/** The scope for these facts, or NotFound unless the user may see the workspace. */
function enter<E extends Kysely<Database> | Transaction<Database>>(db: E, facts: WorkspaceFacts | null): WorkspaceScope<E> {
  if (facts === null || !can(facts.actor, 'workspace.view')) throw new NotFound()
  const role = parseRole(facts.actor.role)
  const workspaceType = parseWorkspaceType(facts.actor.workspaceType)
  if (role === null || workspaceType === null) throw new NotFound() // can() refuses these already
  const actor: WorkspaceActor = { ...facts.actor, approved: true, role, workspaceType }
  return { db, actor, workspaceId: actor.workspaceId, ownerId: facts.ownerId, ...checksFor(actor) }
}

/** Opens a workspace for reading. NotFound unless the user is an approved member with a known role. */
export async function openWorkspace(db: Kysely<Database>, user: CurrentUser, workspaceId: string): Promise<WorkspaceReader> {
  return enter(db, await loadWorkspaceFacts(db, user.id, workspaceId))
}

/**
 * Runs `fn` in one transaction for an approved member, and returns what it
 * returns. In order (senior-engineer file, DL-T9):
 * 1. bump the revision (zero rows: NotFound). On Postgres and MySQL this
 *    takes the workspace's row lock, so a second write waits here and then
 *    sees the first one's changes;
 * 2. load the facts, inside the transaction;
 * 3. run `fn`.
 * Any error, NotFound for a non-member included, rolls everything back, the
 * revision too.
 */
export async function writeWorkspace<T>(
  db: Kysely<Database>,
  user: CurrentUser,
  workspaceId: string,
  fn: (w: WorkspaceWriter) => Promise<T>,
): Promise<T> {
  const id = parseId(workspaceId)
  if (id === null) throw new NotFound()
  return db.transaction().execute(async (trx) => {
    if (!(await bumpRevision(trx, id))) throw new NotFound()
    return fn(enter(trx, await loadWorkspaceFacts(trx, user.id, id)))
  })
}

/** True when the user is ADMIN_USER_ID. Nobody is when it is unset. */
export function isSiteAdmin(user: CurrentUser, adminUserId = process.env.ADMIN_USER_ID): boolean {
  const admin = adminUserId?.trim()
  return !!admin && user.id === admin
}

/** Opens the site admin's pages. NotFound unless the user is ADMIN_USER_ID; nobody when it is unset. */
export async function openSite(db: Kysely<Database>, user: CurrentUser, adminUserId = process.env.ADMIN_USER_ID): Promise<SiteScope> {
  if (!isSiteAdmin(user, adminUserId)) throw new NotFound()
  const actor: SiteActor = { userId: user.id, site: true }
  return { db, actor, ...checksFor(actor) }
}
