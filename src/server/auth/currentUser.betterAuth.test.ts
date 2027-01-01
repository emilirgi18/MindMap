import { describe, expect, it, vi } from 'vitest'

// While Next prerenders a page at build time, headers() throws to mark the
// page as per-request. getCurrentUser must hit that before it makes the
// Better Auth instance, which needs variables a build doesn't have.
const getAuth = vi.fn(() => {
  throw new Error('[auth] missing BETTER_AUTH_SECRET')
})
vi.mock('next/headers', () => ({
  headers: async () => {
    throw new Error('dynamic usage: headers')
  },
}))
vi.mock('./betterAuth', () => ({ getAuth }))

const { getCurrentUser } = await import('./currentUser.betterAuth')

describe('getCurrentUser', () => {
  it('reads the request before it makes the instance', async () => {
    await expect(getCurrentUser()).rejects.toThrow('dynamic usage: headers')
    expect(getAuth).not.toHaveBeenCalled()
  })
})
