import 'server-only'
import { parseAssignableRole, parseInviteRole, parseRole, parseWorkspaceType, type Role } from '@/lib/data/roles'

// Who may do what (spec §7), as one pure function. Every action is denied
// unless a rule below allows it, and so is anything can() doesn't recognise:
// an unknown or retired role or workspace type, an unapproved user, a
// non-member, a missing fact. Callers load the facts (DL-T9's scopes) and
// still scope their SQL; can() is the first of the two checks, not the only one.

export const ACTIONS = [
  'workspace.view',
  'workspace.rename',
  'workspace.delete',
  'note.view',
  'note.create',
  'note.edit',
  'note.delete',
  'note.restrict',
  'folder.write',
  'tag.write',
  'link.write',
  'board.write',
  'timeline.write',
  'image.upload',
  'image.delete',
  'invite.manage',
  'member.manage',
  'member.leave',
  'collab.receive',
  'collab.send',
  'site.admin',
] as const
export type Action = (typeof ACTIONS)[number]

/** A user in one workspace, with the facts as stored. */
export interface MemberActor {
  readonly userId: string
  readonly workspaceId: string
  readonly approved: boolean
  /** The stored role, or null when the user isn't a member. */
  readonly role: string | null
  /** The stored type, or null when the workspace is unknown. */
  readonly workspaceType: string | null
}

/** The site admin on the site pages (`openSite` checks `ADMIN_USER_ID`). Not a member of anything through this. */
export interface SiteActor {
  readonly userId: string
  readonly site: true
}

export type Actor = MemberActor | SiteActor

/** A note-scoped action's note. For a link, restricted when either end is. */
export interface NoteFacts {
  readonly restricted: boolean
}

/** member.manage: the member being changed or removed, and the role being given (absent for a removal). */
export interface MemberTarget {
  readonly targetUserId: string
  readonly targetRole: string | null
  readonly newRole?: string
}

/** invite.manage when creating: the role the invite carries. Absent for a revoke. */
export interface InviteFacts {
  readonly inviteRole: string
}

/** workspace.delete by the site admin: the workspace's stored type. */
export interface WorkspaceFacts {
  readonly workspaceType: string | null
}

// What each action needs to know. `undefined` alone: nothing. `X | undefined`:
// optional. `X`: required, so a caller can't forget it.
interface ResourceOf {
  'workspace.view': undefined
  'workspace.rename': undefined
  'workspace.delete': WorkspaceFacts | undefined
  'note.view': NoteFacts
  'note.create': NoteFacts | undefined
  'note.edit': NoteFacts
  'note.delete': NoteFacts
  'note.restrict': undefined
  'folder.write': undefined
  'tag.write': NoteFacts
  'link.write': NoteFacts
  /** The card's note when one moves; nothing for the columns. */
  'board.write': NoteFacts | undefined
  'timeline.write': NoteFacts
  'image.upload': undefined
  'image.delete': undefined
  'invite.manage': InviteFacts | undefined
  'member.manage': MemberTarget
  'member.leave': undefined
  'collab.receive': NoteFacts
  'collab.send': NoteFacts
  'site.admin': undefined
}

/** can()'s resource argument for an action: required, optional or none. */
export type ResourceArgs<A extends Action> = undefined extends ResourceOf[A] ? [resource?: ResourceOf[A]] : [resource: ResourceOf[A]]
type AnyResource = Partial<NoteFacts & MemberTarget & InviteFacts & WorkspaceFacts>

/** May do it on every note, restricted ones included. */
const MANAGERS: ReadonlySet<Role> = new Set(['owner', 'admin'])
/** May write. Viewers only read. */
const WRITERS: ReadonlySet<Role> = new Set(['owner', 'admin', 'editor'])

const isSite = (actor: Actor): actor is SiteActor => 'site' in actor && actor.site === true

/** The member's role, or null unless approved, a member with a known role, in a workspace of a known type. */
function memberRole(actor: MemberActor): Role | null {
  if (actor.approved !== true || parseWorkspaceType(actor.workspaceType) === null) return null
  return parseRole(actor.role)
}

// The rule families.

/** Sees the note: everyone, but restricted notes only for owners and admins. */
const seesNote = (role: Role, restricted: boolean) => !restricted || MANAGERS.has(role)

/** Writes the note: a writer who can see it. */
const writesNote = (role: Role, restricted: boolean) => WRITERS.has(role) && seesNote(role, restricted)

/** Invites: owners and admins of a shared workspace, for a role an invite may carry. */
function managesInvites(role: Role, shared: boolean, r: AnyResource | undefined): boolean {
  if (!MANAGERS.has(role) || !shared) return false
  return r?.inviteRole === undefined || parseInviteRole(r.inviteRole) !== null
}

/** Members: the owner of a shared workspace, on anyone but themselves, giving only a role a change may give. */
function managesMember(actor: MemberActor, role: Role, shared: boolean, r: AnyResource | undefined): boolean {
  if (role !== 'owner' || !shared || r?.targetUserId === undefined || r.targetUserId === actor.userId) return false
  const target = parseRole(r.targetRole)
  if (target === null || target === 'owner') return false
  return r.newRole === undefined || parseAssignableRole(r.newRole) !== null
}

/** The site admin: the site pages, and deleting a shared workspace from them. */
function siteMay(action: Action, r: AnyResource | undefined): boolean {
  if (action === 'site.admin') return true
  if (action === 'workspace.delete') return parseWorkspaceType(r?.workspaceType) === 'shared'
  return false
}

/** May this actor do this? False for anything not allowed below. */
export function can<A extends Action>(actor: Actor, action: A, ...[resource]: ResourceArgs<A>): boolean {
  const r = resource as AnyResource | undefined
  const act: Action = action
  if (isSite(actor)) return siteMay(act, r)
  const role = memberRole(actor)
  if (role === null) return false
  const shared = actor.workspaceType === 'shared'
  // A required note fact that is missing counts as restricted; an optional one as not.
  const restricted = r?.restricted !== false
  const optionallyRestricted = r?.restricted === true

  switch (act) {
    case 'workspace.view':
      return true
    case 'note.view':
    case 'collab.receive':
      return seesNote(role, restricted)
    case 'note.edit':
    case 'note.delete':
    case 'tag.write':
    case 'link.write':
    case 'timeline.write':
    case 'collab.send':
      return writesNote(role, restricted)
    case 'note.create':
    case 'board.write':
      return writesNote(role, optionallyRestricted)
    case 'folder.write':
    case 'image.upload':
      return WRITERS.has(role)
    case 'note.restrict':
    case 'image.delete':
      return MANAGERS.has(role)
    case 'invite.manage':
      return managesInvites(role, shared, r)
    case 'member.manage':
      return managesMember(actor, role, shared, r)
    case 'member.leave':
      return role !== 'owner'
    case 'workspace.rename':
      return role === 'owner'
    case 'workspace.delete':
      return role === 'owner' && shared
    case 'site.admin':
      return false
    default: {
      // Every action has a case: this fails to compile when one is added without.
      const unhandled: never = act
      void unhandled
      return false
    }
  }
}
