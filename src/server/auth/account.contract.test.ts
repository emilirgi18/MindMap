import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testProfile, type TestDb } from '@/server/db/testing'
import { toDbBool } from '@/server/db/values'
import { accountOf } from './account'

for (const engine of testEngines()) {
  describe(`accountOf on ${engine.name}`, () => {
    let t: TestDb
    const U = testId('account-of-user')

    beforeAll(async () => {
      t = await engine.open()
      await t.db.insertInto('profiles').values({ ...testProfile(U, false), full_name: 'Una' }).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('reads the profile as it is now, a blank name as none', async () => {
      expect(await accountOf(t.db, U)).toEqual({ id: U, email: `${U}@example.test`, name: 'Una', approved: false })
      await t.db.updateTable('profiles').set({ approved: toDbBool(true), full_name: '  ' }).where('id', '=', U).execute()
      expect(await accountOf(t.db, U)).toEqual({ id: U, email: `${U}@example.test`, name: null, approved: true })
    })

    it('is null for a profile that is gone', async () => {
      expect(await accountOf(t.db, testId('account-of-nobody'))).toBeNull()
    })
  })
}
