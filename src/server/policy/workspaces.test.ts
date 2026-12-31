import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { canViewWorkspaceFiles, loadWorkspaceAccess } from './workspaces'

describe('canViewWorkspaceFiles', () => {
  it.each(['owner', 'dm', 'player'])('lets an approved %s in', (role) => {
    expect(canViewWorkspaceFiles({ approved: true, role })).toBe(true)
  })

  it('denies unapproved users, non-members and unknown roles', () => {
    expect(canViewWorkspaceFiles({ approved: false, role: 'owner' })).toBe(false)
    expect(canViewWorkspaceFiles({ approved: true, role: null })).toBe(false)
    expect(canViewWorkspaceFiles({ approved: true, role: 'superuser' })).toBe(false)
    expect(canViewWorkspaceFiles({ approved: true, role: '' })).toBe(false)
  })
})

const PLAYER = testId('u-player')
const NEW = testId('u-new')
const OTHER = testId('u-other')
const W1 = testId('w1')
const W2 = testId('w2')

for (const engine of testEngines()) {
  describe(`loadWorkspaceAccess on ${engine.name}`, () => {
    let t: TestDb

    beforeAll(async () => {
      t = await engine.open()
      await t.db.insertInto('profiles').values([testProfile(PLAYER, true), testProfile(NEW, false), testProfile(OTHER, true)]).execute()
      await t.db.insertInto('workspaces').values([testWorkspace(W1, OTHER), testWorkspace(W2, OTHER)]).execute()
      await t.db
        .insertInto('workspace_members')
        .values([testMember(W1, PLAYER, 'player'), testMember(W1, NEW, 'player'), testMember(W2, OTHER, 'owner')])
        .execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('reads approval and the role in that workspace only', async () => {
      expect(await loadWorkspaceAccess(t.db, PLAYER, W1)).toEqual({ approved: true, role: 'player' })
      expect(await loadWorkspaceAccess(t.db, PLAYER, W2)).toEqual({ approved: true, role: null })
      expect(await loadWorkspaceAccess(t.db, NEW, W1)).toEqual({ approved: false, role: 'player' })
    })

    // A membership can't outlive its profile: the foreign key cascades. So
    // the case left to cover is a user the database has never seen.
    it('treats a user without a profile as not approved and not a member', async () => {
      expect(await loadWorkspaceAccess(t.db, testId('u-ghost'), W2)).toEqual({ approved: false, role: null })
    })
  })
}
