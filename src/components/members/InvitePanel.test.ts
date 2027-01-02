// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { cleanUpViews, render, resetViews, settle } from '@/lib/data/testing/views'

// The invite panel's role choice (DL-T27): the kit's SegmentedControl is a
// stub whose props the tests read and drive; the rest of the kit is real.
type ChoiceProps = { items: { id: string; label: string }[]; selectedKey: string; onSelectionChange: (key: string) => void }
const h = vi.hoisted(() => ({ choice: null as ChoiceProps | null, toast: vi.fn(), createInvite: vi.fn(), revokeInvite: vi.fn() }))
vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))
vi.mock('@/lib/actions/invites', () => ({ createInvite: h.createInvite, revokeInvite: h.revokeInvite }))
vi.mock('@emilirgi/ui', async (original) => ({
  ...(await original<object>()),
  toast: h.toast,
  SegmentedControl: (props: ChoiceProps) => {
    h.choice = props
    return null
  },
}))

const { default: InvitePanel } = await import('./InvitePanel')

const W = 'workspace-w'
const invite = (id: string, role: string) => ({ id, token: `token-${id}`, role, daysLeft: 7 })
const newLink = (container: HTMLElement) =>
  act(async () => container.querySelector<HTMLButtonElement>('button[data-new-invite]')!.click())

beforeEach(() => {
  resetViews()
  h.choice = null
  h.toast.mockClear()
  h.createInvite.mockReset().mockResolvedValue({ data: undefined })
})
afterEach(cleanUpViews)

describe('InvitePanel', () => {
  it('offers Editor and Viewer, Editor first and chosen', async () => {
    await render(createElement(InvitePanel, { invites: [], workspaceId: W }))
    expect(h.choice!.items).toEqual([
      { id: 'editor', label: 'Editor' },
      { id: 'viewer', label: 'Viewer' },
    ])
    expect(h.choice!.selectedKey).toBe('editor')
  })

  it('a new link carries the role chosen', async () => {
    const view = await render(createElement(InvitePanel, { invites: [], workspaceId: W }))
    await newLink(view.container)
    await settle()
    expect(h.createInvite).toHaveBeenLastCalledWith(W, 'editor')
    await act(async () => h.choice!.onSelectionChange('viewer'))
    expect(h.choice!.selectedKey).toBe('viewer')
    await newLink(view.container)
    await settle()
    expect(h.createInvite).toHaveBeenLastCalledWith(W, 'viewer')
  })

  it('a role it doesn’t know goes back to Editor', async () => {
    await render(createElement(InvitePanel, { invites: [], workspaceId: W }))
    await act(async () => h.choice!.onSelectionChange('viewer'))
    await act(async () => h.choice!.onSelectionChange('admin'))
    expect(h.choice!.selectedKey).toBe('editor')
  })

  it('each open link says the role it gives', async () => {
    const view = await render(createElement(InvitePanel, { invites: [invite('a', 'viewer'), invite('b', 'editor')], workspaceId: W }))
    const rows = [...view.container.querySelectorAll('[data-invite]')].map((r) => r.textContent)
    expect(rows[0]).toContain('Viewer · Expires')
    expect(rows[1]).toContain('Editor · Expires')
  })

  it('a link that can’t be made says so', async () => {
    h.createInvite.mockResolvedValue({ error: 'No' })
    const view = await render(createElement(InvitePanel, { invites: [], workspaceId: W }))
    await newLink(view.container)
    await settle()
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'The invite link could not be made' }))
  })
})
