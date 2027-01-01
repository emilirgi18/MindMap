import type { AuthContext } from 'better-auth'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { createAuth, type Auth } from './betterAuth'

// When "My Notes" can't be made, the sign-up still stands: the home page
// makes the workspace later.
vi.mock('@/server/services/workspaces', () => ({
  createPersonalWorkspace: vi.fn(async () => {
    throw new Error('the database said no')
  }),
}))

describe('the sign-up hook', () => {
  let t: TestDb
  let auth: Auth

  beforeAll(async () => {
    t = await testEngine('sqlite').open()
    auth = createAuth({ db: t.db, secret: 'a-test-secret-that-is-only-for-these-tests', baseURL: 'http://localhost:3000', google: { clientId: 'id', clientSecret: 'secret' } })
  }, 60_000)

  afterAll(async () => {
    await t?.close()
  })

  it('keeps the new user when their workspace can’t be made, and logs no message', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ctx = (await auth.$context) as unknown as AuthContext
    const user = await ctx.internalAdapter.createUser({ email: 'hook@example.test', name: 'Hook', emailVerified: true }, { method: 'test' })
    expect(await t.db.selectFrom('profiles').select('id').where('id', '=', user.id).executeTakeFirst()).toEqual({ id: user.id })
    expect(await t.db.selectFrom('workspaces').select('id').where('owner_id', '=', user.id).execute()).toEqual([])
    const text = logged.mock.calls.map((c) => String(c[0])).join('\n')
    expect(text).toContain('[auth] unexpected Error')
    expect(text).not.toContain('the database said no')
    logged.mockRestore()
  })
})
