import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { canViewWorkspaceFiles, loadWorkspaceAccess, type WorkspaceAccessFacts } from './workspaces'

const base: WorkspaceAccessFacts = { userId: 'u', workspaceId: 'w', approved: true, role: 'editor', workspaceType: 'shared' }

describe('canViewWorkspaceFiles', () => {
  it.each(['owner', 'admin', 'editor', 'viewer'])('lets an approved %s in', (role) => {
    expect(canViewWorkspaceFiles({ ...base, role })).toBe(true)
    expect(canViewWorkspaceFiles({ ...base, role, workspaceType: 'personal' })).toBe(true)
  })

  it('denies unapproved users, non-members, unknown roles and unknown workspace types', () => {
    expect(canViewWorkspaceFiles({ ...base, approved: false, role: 'owner' })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, role: null })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, role: 'superuser' })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, role: '' })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, role: 'dm' })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, workspaceType: 'campaign' })).toBe(false)
    expect(canViewWorkspaceFiles({ ...base, workspaceType: null })).toBe(false)
  })
})

const EDITOR = testId('u-editor')
const NEW = testId('u-new')
const OTHER = testId('u-other')
const W1 = testId('w1')
const W2 = testId('w2')

for (const engine of testEngines()) {
  describe(`loadWorkspaceAccess on ${engine.name}`, () => {
    let t: TestDb

    beforeAll(async () => {
      t = await engine.open()
      await t.db.insertInto('profiles').values([testProfile(EDITOR, true), testProfile(NEW, false), testProfile(OTHER, true)]).execute()
      await t.db.insertInto('workspaces').values([testWorkspace(W1, OTHER), testWorkspace(W2, OTHER)]).execute()
      await t.db
        .insertInto('workspace_members')
        .values([testMember(W1, EDITOR, 'editor'), testMember(W1, NEW, 'viewer'), testMember(W2, OTHER, 'owner')])
        .execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('reads approval and the role in that workspace only', async () => {
      const facts = (userId: string, workspaceId: string, approved: boolean, role: string | null, workspaceType: string | null) => ({
        userId,
        workspaceId,
        approved,
        role,
        workspaceType,
      })
      expect(await loadWorkspaceAccess(t.db, EDITOR, W1)).toEqual(facts(EDITOR, W1, true, 'editor', 'shared'))
      expect(await loadWorkspaceAccess(t.db, EDITOR, W2)).toEqual(facts(EDITOR, W2, true, null, 'shared'))
      expect(await loadWorkspaceAccess(t.db, NEW, W1)).toEqual(facts(NEW, W1, false, 'viewer', 'shared'))
    })

    // A membership can't outlive its profile: the foreign key cascades. So
    // the case left to cover is a user the database has never seen.
    it('treats a user without a profile as not approved and not a member', async () => {
      expect(await loadWorkspaceAccess(t.db, testId('u-ghost'), W2)).toMatchObject({ approved: false, role: null })
    })

    it('gives nothing for a workspace that does not exist, or an id that is not one', async () => {
      expect(await loadWorkspaceAccess(t.db, EDITOR, testId('w-missing'))).toMatchObject({ approved: false, role: null, workspaceType: null })
      expect(await loadWorkspaceAccess(t.db, EDITOR, 'not-a-uuid')).toMatchObject({ approved: false, role: null, workspaceType: null })
      expect(canViewWorkspaceFiles(await loadWorkspaceAccess(t.db, EDITOR, 'not-a-uuid'))).toBe(false)
    })
  })
}
