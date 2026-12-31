import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import { createDb, type Database } from '@/server/db'
import { createTestSchema, testProfile, testMember } from '@/server/db/testing'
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

describe('loadWorkspaceAccess on sqlite', () => {
  let db: Kysely<Database>

  beforeAll(async () => {
    db = createDb({ dialect: 'sqlite', url: ':memory:' })
    await createTestSchema(db)
    await db
      .insertInto('profiles')
      .values([
        testProfile('u-player', true),
        testProfile('u-new', false),
      ])
      .execute()
    await db
      .insertInto('workspace_members')
      .values([
        testMember('w1', 'u-player', 'player'),
        testMember('w1', 'u-new', 'player'),
        testMember('w2', 'u-ghost', 'owner'),
      ])
      .execute()
  })

  afterAll(async () => {
    await db.destroy()
  })

  it("reads approval and the role in that workspace only", async () => {
    expect(await loadWorkspaceAccess(db, 'u-player', 'w1')).toEqual({ approved: true, role: 'player' })
    expect(await loadWorkspaceAccess(db, 'u-player', 'w2')).toEqual({ approved: true, role: null })
    expect(await loadWorkspaceAccess(db, 'u-new', 'w1')).toEqual({ approved: false, role: 'player' })
  })

  it('treats a user without a profile as not approved, even with a membership', async () => {
    expect(await loadWorkspaceAccess(db, 'u-ghost', 'w2')).toEqual({ approved: false, role: null })
  })
})
