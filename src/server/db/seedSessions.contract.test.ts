import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth, type Auth } from '@/server/auth/betterAuth'
import { userFromHeaders } from '@/server/auth/currentUser.betterAuth'
import { seedLocal } from './seedLocal'
import { SESSION_COOKIE, seedSessions } from './seedSessions'
import { testEngines, testId, testProfile, type TestDb } from './testing'

const SECRET = 'a-test-secret-that-is-only-for-these-tests'

for (const engine of testEngines()) {
  describe(`seedSessions on ${engine.name}`, () => {
    let t: TestDb
    let auth: Auth
    const REAL = testId('seed-sessions-real-person')

    beforeAll(async () => {
      t = await engine.open()
      await seedLocal(t.db)
      await t.db.insertInto('profiles').values({ ...testProfile(REAL, true), email: 'someone@gmail.example' }).execute()
      auth = createAuth({ db: t.db, secret: SECRET, baseURL: 'http://localhost:3000', google: { clientId: 'id', clientSecret: 'secret' } })
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('signs in every seeded user with a cookie Better Auth accepts, and nobody else', async () => {
      const sessions = await seedSessions(t.db, SECRET)
      const seeded = await t.db.selectFrom('profiles').select(['id', 'email']).where('email', 'like', '%@example.test').execute()
      expect(sessions.map((s) => s.userId).sort()).toEqual(seeded.map((u) => u.id).sort())
      expect(sessions.some((s) => s.userId === REAL)).toBe(false)
      for (const s of sessions) {
        expect(s.cookie.startsWith(`${SESSION_COOKIE}=`)).toBe(true)
        expect((await userFromHeaders(auth, new Headers({ cookie: s.cookie })))?.id).toBe(s.userId)
      }
    })

    it('makes cookies only the same secret accepts', async () => {
      const [first] = await seedSessions(t.db, 'another-secret-that-is-at-least-32-chars')
      expect(await userFromHeaders(auth, new Headers({ cookie: first.cookie }))).toBeNull()
    })
  })
}
