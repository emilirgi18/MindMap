import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { testEngines, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { newId, toDbTime } from '@/server/db/values'
import { NotFound } from '@/server/errors'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { fakeStorage } from '@/server/storage/testing'
import { deleteAccount } from './account'
import { createPersonalWorkspace, createSharedWorkspace } from './workspaces'

for (const engine of testEngines()) {
  describe(`account service on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const user = async () => {
      const id = testId(`acct-user-${n++}`)
      await t.db.insertInto('profiles').values(testProfile(id, true)).execute()
      return id
    }
    const exists = async (table: 'profiles' | 'workspaces' | 'notes' | 'invites', id: string) =>
      !!(await t.db.selectFrom(table).select('id').where('id', '=', id).executeTakeFirst())

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'acct')
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('deletes the personal workspace, then the profile, and what hangs on them', async () => {
      const u = await user()
      const personal = await createPersonalWorkspace(t.db, u)
      const privateNote = newId()
      await f.addNote({ id: privateNote, workspaceId: personal })
      const owned = await createSharedWorkspace(t.db, { id: u }, 'Theirs')
      await t.db.insertInto('workspace_members').values([testMember(f.W, u, 'editor'), testMember(owned, f.U.editor, 'editor')]).execute()
      const written = newId()
      await t.db.insertInto('notes').values({ ...f.noteRow({ id: written }), user_id: u }).execute()
      const invite = newId()
      await t.db
        .insertInto('invites')
        .values({ id: invite, workspace_id: f.W, token: newId(), created_by: u, role: 'editor', expires_at: toDbTime('2030-01-01T00:00:00.000Z'), used_at: null, created_at: toDbTime() })
        .execute()
      const storage = fakeStorage(async () => ({ removed: 2 }))

      expect(await deleteAccount(t.db, u, storage)).toEqual({ images: { removed: 2 } })
      expect(storage.calls).toEqual([`${personal}/images`])
      expect([await exists('profiles', u), await exists('workspaces', personal), await exists('notes', privateNote), await exists('invites', invite)]).toEqual([false, false, false, false])
      expect(await t.db.selectFrom('workspace_members').select('workspace_id').where('user_id', '=', u).execute()).toEqual([])
      // Shared work stays: the workspace they owned, with no owner, and the note they wrote, with no author.
      expect(await t.db.selectFrom('workspaces').select(['owner_id', 'type']).where('id', '=', owned).executeTakeFirst()).toEqual({ owner_id: null, type: 'shared' })
      expect(await t.db.selectFrom('workspace_members').select('user_id').where('workspace_id', '=', owned).execute()).toEqual([{ user_id: f.U.editor }])
      expect((await f.note(written)).user_id).toBeNull()
      expect(await t.db.selectFrom('workspace_members').select('user_id').where('workspace_id', '=', f.W).execute()).toHaveLength(4)
    })

    it('reports images it couldn’t remove, with the account gone all the same', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const u = await user()
      await createPersonalWorkspace(t.db, u)
      const result = await deleteAccount(t.db, u, fakeStorage(async () => ({ removed: 0, error: 'Storage said no' })))
      expect(result).toEqual({ images: { removed: 0, error: 'Storage said no' } })
      expect(await exists('profiles', u)).toBe(false)
    })

    it('deletes an account that has no personal workspace', async () => {
      const u = await user()
      const storage = fakeStorage()
      expect(await deleteAccount(t.db, u, storage)).toEqual({ images: { removed: 0 } })
      expect(storage.calls).toEqual([])
      expect(await exists('profiles', u)).toBe(false)
    })

    it('is NotFound for a user who isn’t there', async () => {
      const storage = fakeStorage()
      for (const id of [testId('acct-nobody'), 'not-a-uuid']) {
        await expect(deleteAccount(t.db, id, storage)).rejects.toBeInstanceOf(NotFound)
      }
      expect(storage.calls).toEqual([])
    })
  })
}
