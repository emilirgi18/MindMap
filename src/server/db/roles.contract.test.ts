import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { INVITE_ROLES, ROLES, WORKSPACE_TYPES } from '@/lib/data/roles'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from './testing'
import { toDbTime } from './values'

// roles.ts lists the stored values once, and the migrations copy them into
// CHECK constraints (staff file). Here the two meet: every listed value is
// stored, and on Postgres and MySQL anything else is refused. SQLite has no
// such CHECKs, which is why parseRole runs on every engine.
const OWNER = testId('roles-owner')

for (const engine of testEngines()) {
  describe(`stored roles and types on ${engine.name}`, () => {
    let t: TestDb
    const checked = engine.name !== 'sqlite'
    let n = 0
    const fresh = (label: string) => testId(`roles-${label}-${n++}`)

    const addWorkspace = async (type: string) => {
      const id = fresh('w')
      await t.db.insertInto('workspaces').values({ ...testWorkspace(id, OWNER), type }).execute()
      return id
    }
    const addMember = async (role: string) => {
      const user = fresh('u')
      await t.db.insertInto('profiles').values(testProfile(user, true)).execute()
      await t.db.insertInto('workspace_members').values(testMember(workspace, user, role)).execute()
    }
    const addInvite = (role: string) =>
      t.db
        .insertInto('invites')
        .values({ id: fresh('i'), workspace_id: workspace, token: fresh('t'), created_by: OWNER, role, created_at: toDbTime(), expires_at: toDbTime() })
        .execute()
    let workspace: string

    beforeAll(async () => {
      t = await engine.open()
      await t.db.insertInto('profiles').values(testProfile(OWNER, true)).execute()
      workspace = await addWorkspace('shared')
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('stores every listed value', async () => {
      for (const type of WORKSPACE_TYPES) await addWorkspace(type)
      for (const role of ROLES) await addMember(role)
      for (const role of INVITE_ROLES) await addInvite(role)
      const roles = await t.db.selectFrom('workspace_members').select('role').distinct().execute()
      expect(roles.map((r) => r.role).sort()).toEqual([...ROLES].sort())
    })

    it(checked ? 'refuses every other value' : 'stores any value, so parseRole is the check', async () => {
      const attempts = [
        () => addWorkspace('campaign'),
        () => addMember('dm'),
        () => addMember('player'),
        () => addMember('superuser'),
        () => addInvite('admin'),
        () => addInvite('owner'),
      ]
      for (const attempt of attempts) {
        if (checked) await expect(attempt()).rejects.toThrow()
        else await attempt()
      }
    })
  })
}
