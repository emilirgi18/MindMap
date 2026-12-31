import { describe, expect, it } from 'vitest'
import { ACTIONS, can, type Action, type Actor, type MemberActor, type SiteActor } from './can'

// The rule matrix (spec §7), generated from compact tables. Every row is an
// actor, an action, a resource and the verdict. `call` drops can()'s
// per-action resource types, so rows can also feed it what a careless or
// untyped caller might.
const call = can as (actor: Actor, action: Action, resource?: unknown) => boolean

const ME = 'u-me'
const member = (role: string | null, over: Partial<MemberActor> = {}): MemberActor => ({
  userId: ME,
  workspaceId: 'w-1',
  approved: true,
  role,
  workspaceType: 'shared',
  ...over,
})
const site: SiteActor = { userId: 'u-site', site: true }

/** A valid resource for each action, on an unrestricted note where there is one. */
const RESOURCE: Record<Action, unknown> = {
  'workspace.view': undefined,
  'workspace.rename': undefined,
  'workspace.delete': undefined,
  'note.view': { restricted: false },
  'note.create': { restricted: false },
  'note.edit': { restricted: false },
  'note.delete': { restricted: false },
  'note.restrict': undefined,
  'folder.write': undefined,
  'tag.write': { restricted: false },
  'link.write': { restricted: false },
  'board.write': { restricted: false },
  'timeline.write': { restricted: false },
  'image.upload': undefined,
  'image.delete': undefined,
  'invite.manage': { inviteRole: 'editor' },
  'member.manage': { targetUserId: 'u-target', targetRole: 'editor', newRole: 'viewer' },
  'member.leave': undefined,
  'collab.receive': { restricted: false },
  'collab.send': { restricted: false },
  'site.admin': undefined,
}

const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const

// Owner, admin, editor, viewer in a shared workspace: Y may, - may not.
const SHARED: Record<Action, string> = {
  'workspace.view': 'YYYY',
  'workspace.rename': 'Y---',
  'workspace.delete': 'Y---',
  'note.view': 'YYYY',
  'note.create': 'YYY-',
  'note.edit': 'YYY-',
  'note.delete': 'YYY-',
  'note.restrict': 'YY--',
  'folder.write': 'YYY-',
  'tag.write': 'YYY-',
  'link.write': 'YYY-',
  'board.write': 'YYY-',
  'timeline.write': 'YYY-',
  'image.upload': 'YYY-',
  'image.delete': 'YY--',
  'invite.manage': 'YY--',
  'member.manage': 'Y---',
  'member.leave': '-YYY',
  'collab.receive': 'YYYY',
  'collab.send': 'YYY-',
  'site.admin': '----',
}

/** The same actions on a restricted note: the second row of spec §7 for every one. */
const RESTRICTED: Partial<Record<Action, string>> = {
  'note.view': 'YY--',
  'note.create': 'YY--',
  'note.edit': 'YY--',
  'note.delete': 'YY--',
  'tag.write': 'YY--',
  'link.write': 'YY--',
  'board.write': 'YY--',
  'timeline.write': 'YY--',
  'collab.receive': 'YY--',
  'collab.send': 'YY--',
}

/** What the owner, alone in their personal workspace, may not do: invite, manage members, leave, delete it. */
const PERSONAL_DENIED: ReadonlySet<Action> = new Set(['invite.manage', 'member.manage', 'member.leave', 'workspace.delete', 'site.admin'])

type Row = [name: string, actor: Actor, action: Action, resource: unknown, expected: boolean]
const verdict = (expected: boolean) => (expected ? 'may' : 'may not')
const rows: Row[] = []

for (const action of ACTIONS) {
  ROLES.forEach((role, i) => {
    const expected = SHARED[action][i] === 'Y'
    rows.push([`${role} ${verdict(expected)} ${action}`, member(role), action, RESOURCE[action], expected])
  })
}

for (const [action, row] of Object.entries(RESTRICTED) as [Action, string][]) {
  ROLES.forEach((role, i) => {
    const expected = row[i] === 'Y'
    rows.push([`${role} ${verdict(expected)} ${action} on a restricted note`, member(role), action, { ...(RESOURCE[action] as object), restricted: true }, expected])
  })
}

for (const action of ACTIONS) {
  const expected = !PERSONAL_DENIED.has(action)
  rows.push([`the owner ${verdict(expected)} ${action} in their personal workspace`, member('owner', { workspaceType: 'personal' }), action, RESOURCE[action], expected])
}

const NOBODY: [string, MemberActor][] = [
  ['an unapproved owner', member('owner', { approved: false })],
  ['a non-member', member(null)],
  ['an unknown role', member('superuser')],
  ['an empty role', member('')],
  ['the retired role dm', member('dm')],
  ['the retired role player', member('player')],
  ['a role in the wrong case', member('Owner')],
  ['an owner in a retired campaign workspace', member('owner', { workspaceType: 'campaign' })],
  ['an owner in an unknown workspace', member('owner', { workspaceType: null })],
]
for (const [who, actor] of NOBODY) {
  for (const action of ACTIONS) rows.push([`${who} may not ${action}`, actor, action, RESOURCE[action], false])
}

for (const action of ACTIONS) {
  const expected = action === 'site.admin'
  rows.push([`the site admin ${verdict(expected)} ${action}`, site, action, RESOURCE[action], expected])
}

const owner = member('owner')
const admin = member('admin')
const editor = member('editor')
const target = (targetRole: string | null, newRole?: string, targetUserId = 'u-target') => ({ targetUserId, targetRole, newRole })

rows.push(
  // The owner and the members (spec §7: the owner can't change their own role or remove themselves).
  ['the owner may remove an editor', owner, 'member.manage', target('editor'), true],
  ['the owner may make a viewer an admin', owner, 'member.manage', target('viewer', 'admin'), true],
  ['the owner may make an admin an editor', owner, 'member.manage', target('admin', 'editor'), true],
  ['the owner may not change their own role', owner, 'member.manage', target('owner', 'admin', ME), false],
  ['the owner may not remove themselves', owner, 'member.manage', target('owner', undefined, ME), false],
  ['the owner may not change their own role, whatever role it claims', owner, 'member.manage', target('editor', 'admin', ME), false],
  ['the owner may not change another owner', owner, 'member.manage', target('owner', 'editor'), false],
  ['the owner may not hand over ownership', owner, 'member.manage', target('admin', 'owner'), false],
  ['the owner may not give a retired role', owner, 'member.manage', target('editor', 'dm'), false],
  ['the owner may not give an unknown role', owner, 'member.manage', target('editor', 'superuser'), false],
  ['the owner may not change a member whose role is unknown', owner, 'member.manage', target('player', 'viewer'), false],
  ['the owner may not change a non-member', owner, 'member.manage', target(null, 'viewer'), false],
  ['the owner may not manage without naming the member', owner, 'member.manage', undefined, false],
  ['an admin may not make an editor a viewer', admin, 'member.manage', target('editor', 'viewer'), false],

  // Invites carry editor or viewer (spec §7: admin only by a role change).
  ['an admin may create a viewer invite', admin, 'invite.manage', { inviteRole: 'viewer' }, true],
  ['an admin may revoke an invite', admin, 'invite.manage', undefined, true],
  ['the owner may not create an admin invite', owner, 'invite.manage', { inviteRole: 'admin' }, false],
  ['the owner may not create an owner invite', owner, 'invite.manage', { inviteRole: 'owner' }, false],
  ['an admin may not create a retired player invite', admin, 'invite.manage', { inviteRole: 'player' }, false],

  // A missing fact: required ones count as restricted, optional ones as not.
  ['an editor may not edit a note when restricted is missing', editor, 'note.edit', {}, false],
  ['an editor may not view a note when restricted is missing', editor, 'note.view', undefined, false],
  ['the owner may edit a note when restricted is missing', owner, 'note.edit', undefined, true],
  ['an editor may create an unrestricted note without saying so', editor, 'note.create', undefined, true],
  ['an editor may move board columns', editor, 'board.write', undefined, true],
  ['an editor may not send edits when restricted is not a boolean', editor, 'collab.send', { restricted: 'false' }, false],

  // The site admin deletes shared workspaces only.
  ['the site admin may delete a shared workspace', site, 'workspace.delete', { workspaceType: 'shared' }, true],
  ['the site admin may not delete a personal workspace', site, 'workspace.delete', { workspaceType: 'personal' }, false],
  ['the site admin may not delete a retired campaign workspace', site, 'workspace.delete', { workspaceType: 'campaign' }, false],

  // Whatever can't be read as an actor or action.
  ['an approved flag that is not true is not approval', member('owner', { approved: 1 as unknown as boolean }), 'workspace.view', undefined, false],
  ['an actor that only says site: false is no site admin', { userId: 'u-site', site: false } as unknown as Actor, 'site.admin', undefined, false],
  ['an unknown action is denied', owner, 'workspace.transfer' as Action, undefined, false],
)

describe('can()', () => {
  it.each(rows)('%s', (_name, actor, action, resource, expected) => {
    expect(call(actor, action, resource)).toBe(expected)
  })

  it('has a row for every action and role in each table', () => {
    expect(Object.keys(SHARED).sort()).toEqual([...ACTIONS].sort())
    for (const pattern of [...Object.values(SHARED), ...Object.values(RESTRICTED)]) expect(pattern).toMatch(/^[Y-]{4}$/)
    expect(rows.length).toBeGreaterThan(300)
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length)
  })

  it('makes callers name the facts a rule needs', () => {
    // @ts-expect-error note.edit must say whether the note is restricted
    expect(can(owner, 'note.edit')).toBe(true)
    // @ts-expect-error member.manage must name the member
    expect(can(owner, 'member.manage')).toBe(false)
    // @ts-expect-error workspace.view takes nothing
    expect(can(owner, 'workspace.view', { restricted: true })).toBe(true)
    expect(can(owner, 'note.edit', { restricted: true })).toBe(true)
    expect(can(admin, 'invite.manage')).toBe(true)
    expect(can(editor, 'board.write')).toBe(true)
  })
})
