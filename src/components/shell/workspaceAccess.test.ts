// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { READ_ONLY, type WorkspaceAccess } from '@/lib/data/access'
import { OWNER_ACCESS, cleanUpViews, render, resetViews, withAccess } from '@/lib/data/testing/views'

vi.mock('@/lib/data/revision', async (original) => (await import('@/lib/data/testing/views')).fakeRevisionModule(original))

const { useWorkspaceAccess } = await import('./workspaceAccess')

let seen: WorkspaceAccess | null = null
function Probe() {
  seen = useWorkspaceAccess()
  return null
}

beforeEach(() => {
  resetViews()
  seen = null
})
afterEach(cleanUpViews)

describe('useWorkspaceAccess', () => {
  it('outside the workspace layout, or given nothing, a screen is read-only', async () => {
    await render(createElement(Probe))
    expect(seen).toEqual(READ_ONLY)
    expect(Object.values(seen!).every((flag) => flag === false)).toBe(true)
  })

  it('inside it, the access the layout gives', async () => {
    await render(withAccess(OWNER_ACCESS, createElement(Probe)))
    expect(seen).toEqual(OWNER_ACCESS)
  })
})
