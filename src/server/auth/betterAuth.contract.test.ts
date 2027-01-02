import type { AuthContext } from 'better-auth'
import { testUtils, type TestHelpers } from 'better-auth/plugins'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { safeNext } from '@/lib/safeNext'
import { testEngines, type TestDb } from '@/server/db/testing'
import { fromDbBool, toDbBool } from '@/server/db/values'
import { createAuth, type Auth } from './betterAuth'
import { userFromHeaders } from './currentUser.betterAuth'

const ORIGIN = 'http://localhost:3000'
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

for (const engine of testEngines()) {
  describe(`Better Auth on ${engine.name}`, () => {
    let t: TestDb
    let auth: Auth
    let ctx: AuthContext & { test: TestHelpers }
    let n = 0
    const profile = (id: string) => t.db.selectFrom('profiles').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
    const signUp = async (name = 'New Person') => {
      const user = await ctx.internalAdapter.createUser({ email: `Person.${n++}@Example.test`, name, emailVerified: true }, { method: 'test' })
      return { user, headers: await ctx.test.getAuthHeaders({ userId: user.id }) }
    }
    const post = (path: string, body: unknown, headers: Headers = new Headers()) => {
      const h = new Headers(headers)
      h.set('content-type', 'application/json')
      h.set('origin', ORIGIN)
      return auth.handler(new Request(`${ORIGIN}/api/auth${path}`, { method: 'POST', headers: h, body: JSON.stringify(body) }))
    }

    beforeAll(async () => {
      t = await engine.open()
      auth = createAuth({
        db: t.db,
        secret: 'a-test-secret-that-is-only-for-these-tests',
        baseURL: ORIGIN,
        google: { clientId: 'test-client-id', clientSecret: 'test-client-secret' },
        plugins: [testUtils()],
      })
      ctx = (await auth.$context) as unknown as AuthContext & { test: TestHelpers }
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('signs a new user up into profiles, not approved, with a UUIDv7 id and "My Notes"', async () => {
      const { user } = await signUp('Ada Lovelace')
      expect(user.id).toMatch(UUID_V7)
      const row = await profile(user.id)
      expect({ email: row.email, full_name: row.full_name, approved: fromDbBool(row.approved), email_verified: fromDbBool(row.email_verified) }).toEqual({
        email: user.email,
        full_name: 'Ada Lovelace',
        approved: false,
        email_verified: true,
      })
      expect(user.email).toBe(user.email.toLowerCase())
      const personal = await t.db
        .selectFrom('workspaces as w')
        .innerJoin('workspace_members as m', 'm.workspace_id', 'w.id')
        .select(['w.name', 'w.type', 'm.role', 'm.user_id'])
        .where('w.owner_id', '=', user.id)
        .execute()
      expect(personal).toEqual([{ name: 'My Notes', type: 'personal', role: 'owner', user_id: user.id }])
    })

    it('keeps sessions in the session table, tied to the profile', async () => {
      const { user } = await signUp()
      const sessions = await t.db.selectFrom('session').select(['id', 'user_id', 'expires_at']).where('user_id', '=', user.id).execute()
      expect(sessions).toHaveLength(1)
      expect(sessions[0].id).toMatch(UUID_V7)
      expect(new Date(sessions[0].expires_at as string | Date).getTime()).toBeGreaterThan(Date.now())
    })

    it('never lets a request set approved', async () => {
      const { user, headers } = await signUp('Before')
      // The endpoint works: a name change lands.
      const renamed = await post('/update-user', { name: 'After' }, headers)
      expect(renamed.status).toBe(200)
      expect((await profile(user.id)).full_name).toBe('After')

      await post('/update-user', { approved: true }, headers)
      await post('/update-user', { name: 'Again', approved: true }, headers)
      await auth.api.updateUser({ body: { approved: true } as never, headers }).catch(() => undefined)
      expect(fromDbBool((await profile(user.id)).approved)).toBe(false)
    })

    it('keeps a name to 1–80 characters and a picture to an https address, through update-user (S-DL-3)', async () => {
      const { user, headers } = await signUp('Kept')
      for (const body of [{ name: 'n'.repeat(81) }, { name: 42 }, { name: '' }, { name: 'Tab\tName' }, { image: 'javascript:alert(1)' }]) {
        const answer = await post('/update-user', body, headers)
        expect(answer.status).toBe(400)
      }
      expect(await profile(user.id)).toMatchObject({ full_name: 'Kept', image: null })

      expect((await post('/update-user', { name: `  ${'n'.repeat(80)}  ` }, headers)).status).toBe(200)
      expect((await profile(user.id)).full_name).toBe('n'.repeat(80))
      expect((await post('/update-user', { image: 'https://img.example/me.png' }, headers)).status).toBe(200)
      expect((await profile(user.id)).image).toBe('https://img.example/me.png')
    })

    it('has no email and password sign-up', async () => {
      const email = `nobody.${n++}@example.test`
      const response = await post('/sign-up/email', { email, password: 'a-long-enough-password', name: 'Nobody', approved: true })
      expect(response.status).not.toBe(200)
      expect(await t.db.selectFrom('profiles').select('id').where('email', '=', email).executeTakeFirst()).toBeUndefined()
    })

    it('answers the AuthPort from the session, with approval as the database has it', async () => {
      const { user, headers } = await signUp('Grace Hopper')
      expect(await userFromHeaders(auth, headers)).toEqual({ id: user.id, email: user.email, name: 'Grace Hopper', approved: false })
      await t.db.updateTable('profiles').set({ approved: toDbBool(true) }).where('id', '=', user.id).execute()
      expect((await userFromHeaders(auth, headers))?.approved).toBe(true)
      await t.db.updateTable('profiles').set({ full_name: '   ' }).where('id', '=', user.id).execute()
      expect((await userFromHeaders(auth, headers))?.name).toBeNull()
      expect(await userFromHeaders(auth, new Headers())).toBeNull()
      expect(await userFromHeaders(auth, new Headers({ cookie: 'better-auth.session_token=forged.value' }))).toBeNull()
    })

    it('starts a Google sign-in that comes back to this site', async () => {
      const response = await post('/sign-in/social', { provider: 'google', callbackURL: '/' })
      expect(response.status).toBe(200)
      const url = new URL(((await response.json()) as { url: string }).url)
      expect(url.origin).toBe('https://accounts.google.com')
      expect(url.searchParams.get('client_id')).toBe('test-client-id')
      expect(url.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`)
      expect(url.searchParams.get('state')).toBeTruthy()
    })

    it('refuses a sign-in that would send the user to another site', async () => {
      for (const callbackURL of ['https://evil.example/', '//evil.example', '/\\evil.example']) {
        const response = await post('/sign-in/social', { provider: 'google', callbackURL })
        expect(response.status, callbackURL).toBe(403)
      }
      const onSite = await post('/sign-in/social', { provider: 'google', callbackURL: '/invite/abc?x=1' })
      expect(onSite.status).toBe(200)
    })

    it('accepts every return path safeNext lets through, and refuses what it turns away (they must agree)', async () => {
      for (const path of ['/workspace/abc', '/notes/a%20b', '/invite/7f9c?x=1#top']) {
        expect(safeNext(path)).toBe(path)
        expect((await post('/sign-in/social', { provider: 'google', callbackURL: path })).status, path).toBe(200)
      }
      for (const path of ['/notes\\draft', '/%2f%2fevil.example']) {
        expect(safeNext(path)).toBe('/')
        expect((await post('/sign-in/social', { provider: 'google', callbackURL: path })).status, path).toBe(403)
      }
    })

    it('matches returning users by their Google account, never by email, and sends nothing home', () => {
      expect(auth.options.account.accountLinking.disableImplicitLinking).toBe(true)
      expect(auth.options.telemetry.enabled).toBe(false)
      expect(auth.options.session.cookieCache).toEqual({ enabled: true, maxAge: 300 })
    })
  })
}
