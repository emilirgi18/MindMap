import { describe, expect, it, vi } from 'vitest'

const requestHeaders = new Headers({ cookie: 'better-auth.session_token=x' })
const signOutApi = vi.fn(async (_: { headers: Headers }) => ({ success: true }))

vi.mock('next/headers', () => ({ headers: async () => requestHeaders }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock('@/server/auth/betterAuth', () => ({ getAuth: () => ({ api: { signOut: signOutApi } }) }))

const { signOut } = await import('./auth')

describe('signOut', () => {
  it('ends the session for this request, then goes to sign-in', async () => {
    await expect(signOut()).rejects.toThrow('redirect:/login')
    expect(signOutApi).toHaveBeenCalledWith({ headers: requestHeaders })
  })
})
