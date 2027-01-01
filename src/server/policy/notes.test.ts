import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testNote, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { toDbBool, toDbTime } from '@/server/db/values'
import { canEditNote, canViewNote, loadNoteAccess, type NoteAccessFacts } from './notes'

const base: NoteAccessFacts = {
  userId: 'u',
  workspaceId: 'w',
  approved: true,
  role: 'editor',
  workspaceType: 'shared',
  restricted: false,
  deleted: false,
}

describe('canEditNote', () => {
  it.each([
    ['owner', false, true],
    ['admin', false, true],
    ['editor', false, true],
    ['viewer', false, false],
    ['owner', true, true],
    ['admin', true, true],
    ['editor', true, false],
    ['viewer', true, false],
  ] as const)('role %s, restricted %s → %s', (role, restricted, expected) => {
    expect(canEditNote({ ...base, role, restricted })).toBe(expected)
  })

  it('denies non-members, unapproved users, deleted notes and unknown roles', () => {
    expect(canEditNote({ ...base, role: null })).toBe(false)
    expect(canEditNote({ ...base, approved: false })).toBe(false)
    expect(canEditNote({ ...base, role: 'owner', deleted: true })).toBe(false)
    expect(canEditNote({ ...base, role: 'superuser' })).toBe(false)
    expect(canEditNote({ ...base, workspaceType: null })).toBe(false)
  })

  it('denies the names the switch retired', () => {
    expect(canEditNote({ ...base, role: 'dm' })).toBe(false)
    expect(canEditNote({ ...base, role: 'player' })).toBe(false)
    expect(canEditNote({ ...base, workspaceType: 'campaign' })).toBe(false)
  })
})

describe('canViewNote', () => {
  it.each([
    ['owner', false, true],
    ['admin', false, true],
    ['editor', false, true],
    ['viewer', false, true],
    ['owner', true, true],
    ['admin', true, true],
    ['editor', true, false],
    ['viewer', true, false],
  ] as const)('role %s, restricted %s → %s', (role, restricted, expected) => {
    expect(canViewNote({ ...base, role, restricted })).toBe(expected)
  })

  it('denies non-members, unapproved users, notes in the trash and retired names', () => {
    expect(canViewNote({ ...base, role: null })).toBe(false)
    expect(canViewNote({ ...base, approved: false })).toBe(false)
    expect(canViewNote({ ...base, role: 'owner', deleted: true })).toBe(false)
    expect(canViewNote({ ...base, role: 'viewer', deleted: true })).toBe(false)
    expect(canViewNote({ ...base, role: 'player' })).toBe(false)
  })
})

const U = { owner: testId('u-owner'), editor: testId('u-editor'), fresh: testId('u-new'), nobody: testId('nobody') }
const W1 = testId('w1')
const W2 = testId('w2')
const N = { open: testId('open'), secret: testId('secret'), trashed: testId('trashed'), elsewhere: testId('elsewhere') }

for (const engine of testEngines()) {
  describe(`loadNoteAccess on ${engine.name}`, () => {
    let t: TestDb

    beforeAll(async () => {
      t = await engine.open()
      await t.db
        .insertInto('profiles')
        .values([testProfile(U.owner, true), testProfile(U.editor, true), testProfile(U.fresh, false)])
        .execute()
      await t.db.insertInto('workspaces').values([testWorkspace(W1, U.owner), testWorkspace(W2, null)]).execute()
      await t.db
        .insertInto('workspace_members')
        .values([testMember(W1, U.owner, 'owner'), testMember(W1, U.editor, 'editor')])
        .execute()
      await t.db
        .insertInto('notes')
        .values([
          testNote({ id: N.open, workspace_id: W1, restricted: toDbBool(false) }),
          testNote({ id: N.secret, workspace_id: W1, restricted: toDbBool(true) }),
          testNote({ id: N.trashed, workspace_id: W1, restricted: toDbBool(false), deleted_at: toDbTime('2026-12-01T00:00:00Z') }),
          testNote({ id: N.elsewhere, workspace_id: W2, restricted: toDbBool(false) }),
        ])
        .execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('returns null for a note that does not exist', async () => {
      expect(await loadNoteAccess(t.db, U.owner, testId('missing'))).toBeNull()
    })

    it('reads role, approval, restriction and deletion', async () => {
      expect(await loadNoteAccess(t.db, U.editor, N.secret)).toEqual({
        userId: U.editor,
        workspaceId: W1,
        approved: true,
        role: 'editor',
        workspaceType: 'shared',
        restricted: true,
        deleted: false,
      })
      expect(await loadNoteAccess(t.db, U.owner, N.trashed)).toMatchObject({ deleted: true })
    })

    it('gives non-members a null role and unknown users no approval', async () => {
      expect(await loadNoteAccess(t.db, U.owner, N.elsewhere)).toMatchObject({ role: null })
      expect(await loadNoteAccess(t.db, U.nobody, N.open)).toMatchObject({ approved: false, role: null })
    })

    it('combines the facts with the rule', async () => {
      const decide = async (user: string, note: string) => {
        const facts = await loadNoteAccess(t.db, user, note)
        return facts !== null && canEditNote(facts)
      }
      expect(await decide(U.editor, N.open)).toBe(true)
      expect(await decide(U.editor, N.secret)).toBe(false)
      expect(await decide(U.owner, N.secret)).toBe(true)
      expect(await decide(U.owner, N.trashed)).toBe(false)
      expect(await decide(U.owner, N.elsewhere)).toBe(false)
      expect(await decide(U.fresh, N.open)).toBe(false)
    })
  })
}
