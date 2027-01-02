// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanUpViews, render, resetViews } from '@/lib/data/testing/views'
import type { MemberRow } from './MembersView'

// The members list's role menu (DL-T27): the kit's MemberList is a stub
// whose props the tests read.
type ListProps = { roles: { id: string; label: string }[]; canEdit: boolean; members: { id: string; role: string; canEdit: boolean; you: boolean }[] }
const h = vi.hoisted(() => ({ list: null as ListProps | null }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('@/lib/actions/members', () => ({ changeMember: vi.fn() }))
vi.mock('@emilirgi/ui', () => ({
  MemberList: (props: ListProps) => {
    h.list = props
    return null
  },
}))

const { default: MembersView } = await import('./MembersView')

const W = 'workspace-w'
const row = (userId: string, role: MemberRow['role']): MemberRow => ({ userId, role, fullName: null, email: `${userId}@example.test` })
const MEMBERS = [row('owner', 'owner'), row('admin-1', 'admin'), row('admin-2', 'admin'), row('editor', 'editor'), row('viewer', 'viewer')]
const mount = (canManage: boolean, currentUserId = 'owner') =>
  render(createElement(MembersView, { members: MEMBERS, workspaceId: W, currentUserId, canManage }))

beforeEach(() => {
  resetViews()
  h.list = null
})
afterEach(cleanUpViews)

describe('MembersView', () => {
  it('offers the owner Admin, Editor and Viewer for everyone but themself, and several admins stay admins', async () => {
    await mount(true)
    expect(h.list!.roles).toEqual([
      { id: 'admin', label: 'Admin' },
      { id: 'editor', label: 'Editor' },
      { id: 'viewer', label: 'Viewer' },
    ])
    expect(h.list!.canEdit).toBe(true)
    expect(h.list!.members.map((m) => [m.id, m.role, m.canEdit])).toEqual([
      ['owner', 'Owner', false],
      ['admin-1', 'admin', true],
      ['admin-2', 'admin', true],
      ['editor', 'editor', true],
      ['viewer', 'viewer', true],
    ])
  })

  it('the owner’s row never gets a role menu, whoever is looking', async () => {
    await mount(true, 'someone-else')
    expect(h.list!.members.find((m) => m.id === 'owner')?.canEdit).toBe(false)
  })

  it('anyone who can’t manage members changes nobody', async () => {
    await mount(false, 'admin-1')
    expect(h.list!.canEdit).toBe(false)
    expect(h.list!.members.every((m) => !m.canEdit)).toBe(true)
    expect(h.list!.members.find((m) => m.you)?.id).toBe('admin-1')
  })
})
