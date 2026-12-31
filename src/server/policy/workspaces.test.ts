import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import { createDb, type Database } from '@/server/db'
import { createTestSchema } from '@/server/db/testing'
import { toDbBool } from '@/server/db/values'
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
        { id: 'u-player', approved: toDbBool(true) },
        { id: 'u-new', approved: toDbBool(false) },
      ])
      .execute()
    await db
      .insertInto('workspace_members')
      .values([
        { workspace_id: 'w1', user_id: 'u-player', role: 'player' },
        { workspace_id: 'w1', user_id: 'u-new', role: 'player' },
        { workspace_id: 'w2', user_id: 'u-ghost', role: 'owner' },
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
