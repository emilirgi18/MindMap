import { describe, expect, it } from 'vitest'
import {
  ASSIGNABLE_ROLES,
  DEFAULT_INVITE_ROLE,
  INVITE_ROLES,
  ROLES,
  WORKSPACE_TYPES,
  parseAssignableRole,
  parseInviteRole,
  parseRole,
  parseWorkspaceType,
} from './roles'

const NOT_VALUES: unknown[] = ['', ' owner', 'Owner', 'OWNER', 'owner ', 'superuser', '__proto__', 'toString', null, undefined, 0, 1, true, {}, ['owner']]

describe('roles', () => {
  it('lists the values 0003_switch leaves', () => {
    expect(ROLES).toEqual(['owner', 'admin', 'editor', 'viewer'])
    expect(WORKSPACE_TYPES).toEqual(['personal', 'shared'])
    expect(INVITE_ROLES).toEqual(['editor', 'viewer'])
    expect(ASSIGNABLE_ROLES).toEqual(['admin', 'editor', 'viewer'])
    expect(DEFAULT_INVITE_ROLE).toBe('editor')
  })

  it('parses each value to itself', () => {
    for (const role of ROLES) expect(parseRole(role)).toBe(role)
    for (const role of ASSIGNABLE_ROLES) expect(parseAssignableRole(role)).toBe(role)
    for (const role of INVITE_ROLES) expect(parseInviteRole(role)).toBe(role)
    for (const type of WORKSPACE_TYPES) expect(parseWorkspaceType(type)).toBe(type)
  })

  it('refuses the retired names', () => {
    for (const value of ['dm', 'player']) {
      expect(parseRole(value)).toBeNull()
      expect(parseAssignableRole(value)).toBeNull()
      expect(parseInviteRole(value)).toBeNull()
    }
    expect(parseWorkspaceType('campaign')).toBeNull()
  })

  it('refuses the roles each narrower list leaves out', () => {
    expect(parseAssignableRole('owner')).toBeNull()
    expect(parseInviteRole('owner')).toBeNull()
    expect(parseInviteRole('admin')).toBeNull()
  })

  it.each(NOT_VALUES)('refuses %j', (value) => {
    expect(parseRole(value)).toBeNull()
    expect(parseAssignableRole(value)).toBeNull()
    expect(parseInviteRole(value)).toBeNull()
    expect(parseWorkspaceType(value)).toBeNull()
  })
})
