import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account } from '@/server/auth/account'

// Where sign-in lands: it heals the personal workspace, then sends the user
// on. redirect() throws, as the real one does.
let account: Account | null
const homeWorkspaceOf = vi.fn<(user: { id: string }) => Promise<string>>()

vi.mock('@/server/auth/account', () => ({
  currentAccount: async () => account,
  homeWorkspaceOf: (user: { id: string }) => homeWorkspaceOf(user),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock('@/components/auth/SignOutButton', () => ({ SignOutButton: () => null }))

const { default: HomePage } = await import('./page')

beforeEach(() => {
  account = { id: 'u1', email: 'u1@example.test', name: 'U', approved: true }
  homeWorkspaceOf.mockReset().mockResolvedValue('w1')
})

describe('home page', () => {
  it('opens an approved user’s personal workspace', async () => {
    await expect(HomePage()).rejects.toThrow('redirect:/workspace/w1')
    expect(homeWorkspaceOf).toHaveBeenCalledWith(account)
  })

  it('makes the workspace for a user still waiting, then sends them to wait', async () => {
    account = { ...account!, approved: false }
    await expect(HomePage()).rejects.toThrow('redirect:/pending')
    expect(homeWorkspaceOf).toHaveBeenCalledOnce()
  })

  it('sends someone who isn’t signed in to sign in', async () => {
    account = null
    await expect(HomePage()).rejects.toThrow('redirect:/login')
    expect(homeWorkspaceOf).not.toHaveBeenCalled()
  })

  it('says so when the workspace can’t be found or made, and logs no message', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    homeWorkspaceOf.mockRejectedValue(new Error('the database said no'))
    const page = await HomePage()
    expect(page.props.title).toBe('Your notes couldn’t be found')
    expect(logged.mock.calls.join('\n')).not.toContain('the database said no')
    account = { ...account!, approved: false }
    await expect(HomePage()).rejects.toThrow('redirect:/pending')
    logged.mockRestore()
  })
})
