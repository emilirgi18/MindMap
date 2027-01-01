import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account } from '@/server/auth/account'

let account: Account | null

vi.mock('@/server/auth/account', () => ({ currentAccount: async () => account }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock('@/components/auth/SignOutButton', () => ({ SignOutButton: () => null }))

const { default: PendingPage } = await import('./page')

beforeEach(() => {
  account = { id: 'u1', email: 'una@example.test', name: 'Una', approved: false }
})

describe('pending page', () => {
  it('shows who is waiting', async () => {
    expect((await PendingPage()).props.footer).toBe('Signed in as Una (una@example.test)')
    account = { ...account!, name: null }
    expect((await PendingPage()).props.footer).toBe('Signed in as una@example.test')
  })

  it('sends an approved user home, and anyone signed out to sign in', async () => {
    account = { ...account!, approved: true }
    await expect(PendingPage()).rejects.toThrow('redirect:/')
    account = null
    await expect(PendingPage()).rejects.toThrow('redirect:/login')
  })
})
