import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import { createDb, type Database } from '@/server/db'
import { createTestSchema } from '@/server/db/testing'
import { toDbBool } from '@/server/db/values'
import { canEditNote, loadNoteAccess, type NoteAccessFacts } from './notes'

const base: NoteAccessFacts = { approved: true, role: 'player', restricted: false, deleted: false }

describe('canEditNote', () => {
  it.each([
    ['owner', false, true],
    ['dm', false, true],
    ['player', false, true],
    ['owner', true, true],
    ['dm', true, true],
    ['player', true, false],
  ] as const)('role %s, restricted %s → %s', (role, restricted, expected) => {
    expect(canEditNote({ ...base, role, restricted })).toBe(expected)
  })

  it('denies non-members, unapproved users, deleted notes and unknown roles', () => {
    expect(canEditNote({ ...base, role: null })).toBe(false)
    expect(canEditNote({ ...base, approved: false })).toBe(false)
    expect(canEditNote({ ...base, role: 'owner', deleted: true })).toBe(false)
    expect(canEditNote({ ...base, role: 'superuser' })).toBe(false)
  })
})

describe('loadNoteAccess on sqlite', () => {
  let db: Kysely<Database>

  beforeAll(async () => {
    db = createDb({ dialect: 'sqlite', url: ':memory:' })
    await createTestSchema(db)
    await db
      .insertInto('profiles')
      .values([
        { id: 'u-owner', approved: toDbBool(true) },
        { id: 'u-player', approved: toDbBool(true) },
        { id: 'u-new', approved: toDbBool(false) },
      ])
      .execute()
    await db
      .insertInto('workspace_members')
      .values([
        { workspace_id: 'w1', user_id: 'u-owner', role: 'owner' },
        { workspace_id: 'w1', user_id: 'u-player', role: 'player' },
      ])
      .execute()
    await db
      .insertInto('notes')
      .values([
        { id: 'open', workspace_id: 'w1', dm_only: toDbBool(false) },
        { id: 'secret', workspace_id: 'w1', dm_only: toDbBool(true) },
        { id: 'trashed', workspace_id: 'w1', dm_only: toDbBool(false), deleted_at: '2026-12-01T00:00:00Z' },
        { id: 'elsewhere', workspace_id: 'w2', dm_only: toDbBool(false) },
      ])
      .execute()
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('returns null for a note that does not exist', async () => {
    expect(await loadNoteAccess(db, 'u-owner', 'missing')).toBeNull()
  })

  it('reads role, approval, restriction and deletion', async () => {
    expect(await loadNoteAccess(db, 'u-player', 'secret')).toEqual({
      approved: true,
      role: 'player',
      restricted: true,
      deleted: false,
    })
    expect(await loadNoteAccess(db, 'u-owner', 'trashed')).toMatchObject({ deleted: true })
  })

  it('gives non-members a null role and unknown users no approval', async () => {
    expect(await loadNoteAccess(db, 'u-owner', 'elsewhere')).toMatchObject({ role: null })
    expect(await loadNoteAccess(db, 'nobody', 'open')).toMatchObject({ approved: false, role: null })
  })

  it('combines with the rule as the RLS policies would', async () => {
    const decide = async (user: string, note: string) => {
      const facts = await loadNoteAccess(db, user, note)
      return facts !== null && canEditNote(facts)
    }
    expect(await decide('u-player', 'open')).toBe(true)
    expect(await decide('u-player', 'secret')).toBe(false)
    expect(await decide('u-owner', 'secret')).toBe(true)
    expect(await decide('u-owner', 'trashed')).toBe(false)
    expect(await decide('u-owner', 'elsewhere')).toBe(false)
    expect(await decide('u-new', 'open')).toBe(false)
  })
})
