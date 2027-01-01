import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { testEngines, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { newId, toDbTime } from '@/server/db/values'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import { openWorkspace } from '@/server/repos/scope'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { fakeStorage } from '@/server/storage/testing'
import { createPersonalWorkspace, createSharedWorkspace, deleteWorkspace, memberWorkspaces, renameWorkspace, workspaceNameOf } from './workspaces'

for (const engine of testEngines()) {
  describe(`workspace services on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const SITE = testId('wss-the-site-admin')
    const personalOf = (user: string) =>
      t.db.selectFrom('workspaces').select(['id', 'name', 'type']).where('owner_id', '=', user).where('type', '=', 'personal').execute()
    const membersOf = (workspaceId: string) =>
      t.db.selectFrom('workspace_members').select(['user_id', 'role']).where('workspace_id', '=', workspaceId).orderBy('role').execute()
    const exists = async (workspaceId: string) => !!(await t.db.selectFrom('workspaces').select('id').where('id', '=', workspaceId).executeTakeFirst())
    const countWorkspaces = async () => (await t.db.selectFrom('workspaces').select('id').execute()).length
    const user = async (approved = true) => {
      const id = testId(`wss-user-${n++}`)
      await t.db.insertInto('profiles').values(testProfile(id, approved)).execute()
      return id
    }
    /** A shared workspace of the owner's with every kind of row in it. */
    const team = async () => {
      const ws = await createSharedWorkspace(t.db, { id: f.U.owner }, 'Doomed')
      await t.db
        .insertInto('workspace_members')
        .values([testMember(ws, f.U.admin, 'admin'), testMember(ws, f.U.editor, 'editor'), testMember(ws, f.U.viewer, 'viewer')])
        .execute()
      const folder = newId()
      const column = newId()
      const [a, b] = [newId(), newId()]
      await f.addFolder({ id: folder, workspaceId: ws })
      await f.addColumn({ id: column, workspaceId: ws, position: 0 })
      await f.addNote({ id: a, workspaceId: ws, folderId: folder, columnId: column, kanbanPosition: 0 })
      await f.addNote({ id: b, workspaceId: ws, timelinePosition: 0 })
      await f.addLink(a, b)
      await f.addTags(a, ['lore'])
      await t.db
        .insertInto('invites')
        .values({ id: newId(), workspace_id: ws, token: newId(), created_by: f.U.owner, role: 'editor', expires_at: toDbTime('2030-01-01T00:00:00.000Z'), used_at: null, created_at: toDbTime() })
        .execute()
      return { ws, notes: [a, b] }
    }
    const rowsLeft = async (ws: string, notes: string[]) => ({
      members: (await t.db.selectFrom('workspace_members').select('user_id').where('workspace_id', '=', ws).execute()).length,
      folders: (await t.db.selectFrom('folders').select('id').where('workspace_id', '=', ws).execute()).length,
      columns: (await t.db.selectFrom('kanban_columns').select('id').where('workspace_id', '=', ws).execute()).length,
      notes: (await t.db.selectFrom('notes').select('id').where('workspace_id', '=', ws).execute()).length,
      invites: (await t.db.selectFrom('invites').select('id').where('workspace_id', '=', ws).execute()).length,
      links: (await t.db.selectFrom('note_links').select('id').where('source_id', 'in', notes).execute()).length,
      tags: (await t.db.selectFrom('tags').select('id').where('note_id', 'in', notes).execute()).length,
    })

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'wss')
      await t.db.insertInto('profiles').values(testProfile(SITE, true)).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    describe('createPersonalWorkspace', () => {
      it('makes "My Notes", owned by the user, the first time, and finds it after that', async () => {
        const u = await user(false)
        const id = await createPersonalWorkspace(t.db, u)
        expect(await personalOf(u)).toEqual([{ id, name: 'My Notes', type: 'personal' }])
        expect(await membersOf(id)).toEqual([{ user_id: u, role: 'owner' }])
        expect(await createPersonalWorkspace(t.db, u.toUpperCase())).toBe(id)
        expect(await personalOf(u)).toHaveLength(1)
      })

      it('doesn’t count a shared workspace the user owns', async () => {
        const u = await user()
        await createSharedWorkspace(t.db, { id: u }, 'Shared')
        const id = await createPersonalWorkspace(t.db, u)
        expect(await personalOf(u)).toEqual([{ id, name: 'My Notes', type: 'personal' }])
      })

      it('makes one workspace when two calls race', async () => {
        const u = await user()
        const [a, b] = await Promise.all([createPersonalWorkspace(t.db, u), createPersonalWorkspace(t.db, u)])
        expect(a).toBe(b)
        expect(await personalOf(u)).toHaveLength(1)
      })

      it('is NotFound for a user with no profile', async () => {
        const before = await countWorkspaces()
        for (const id of [testId('wss-nobody'), 'not-a-uuid']) {
          await expect(createPersonalWorkspace(t.db, id)).rejects.toBeInstanceOf(NotFound)
        }
        expect(await countWorkspaces()).toBe(before)
      })
    })

    describe('createSharedWorkspace', () => {
      it('makes a shared workspace for an approved user, who owns it', async () => {
        const u = await user()
        const id = await createSharedWorkspace(t.db, { id: u }, '  The campaign  ')
        const row = await t.db.selectFrom('workspaces').select(['name', 'type', 'owner_id']).where('id', '=', id).executeTakeFirstOrThrow()
        expect(row).toEqual({ name: 'The campaign', type: 'shared', owner_id: u })
        expect(await membersOf(id)).toEqual([{ user_id: u, role: 'owner' }])
        const w = await openWorkspace(t.db, { id: u }, id)
        expect([w.actor.role, w.actor.workspaceType]).toEqual(['owner', 'shared'])
        expect(await createSharedWorkspace(t.db, { id: u }, 'x'.repeat(80))).not.toBe(id)
      })

      it('refuses users who aren’t approved, or aren’t there', async () => {
        const pending = await user(false)
        const before = await countWorkspaces()
        for (const id of [pending, testId('wss-ghost')]) {
          await expect(createSharedWorkspace(t.db, { id }, 'Nope')).rejects.toBeInstanceOf(Forbidden)
        }
        expect(await countWorkspaces()).toBe(before)
      })

      it('needs a name of 1 to 80 characters', async () => {
        const u = await user()
        for (const name of ['', '   ', 'x'.repeat(81), 'a\u0000b', 42 as unknown as string]) {
          await expect(createSharedWorkspace(t.db, { id: u }, name)).rejects.toBeInstanceOf(BadRequest)
        }
        expect(await t.db.selectFrom('workspaces').select('id').where('owner_id', '=', u).execute()).toEqual([])
      })
    })

    describe('deleteWorkspace', () => {
      it('lets the owner delete a shared workspace and everything in it, then its images', async () => {
        const { ws, notes } = await team()
        let stillThere: boolean | undefined
        const storage = fakeStorage(async () => {
          stillThere = await exists(ws)
          return { removed: 3 }
        })
        expect(await deleteWorkspace(t.db, { id: f.U.owner }, ws, storage, SITE)).toEqual({ images: { removed: 3 } })
        expect(storage.calls).toEqual([`${ws}/images`])
        expect(stillThere).toBe(false)
        expect(await rowsLeft(ws, notes)).toEqual({ members: 0, folders: 0, columns: 0, notes: 0, invites: 0, links: 0, tags: 0 })
        expect(await exists(f.W)).toBe(true)
        expect(await membersOf(f.W)).toHaveLength(4)
      })

      it('refuses admins, editors and viewers, and is NotFound for anyone else', async () => {
        const { ws, notes } = await team()
        const storage = fakeStorage()
        for (const u of [f.U.admin, f.U.editor, f.U.viewer]) {
          await expect(deleteWorkspace(t.db, { id: u }, ws, storage, SITE)).rejects.toBeInstanceOf(Forbidden)
        }
        const outsider = await user()
        await expect(deleteWorkspace(t.db, { id: outsider }, ws, storage, SITE)).rejects.toBeInstanceOf(NotFound)
        // Without ADMIN_USER_ID the site admin is anyone else.
        await expect(deleteWorkspace(t.db, { id: SITE }, ws, storage, '')).rejects.toBeInstanceOf(NotFound)
        expect(storage.calls).toEqual([])
        expect(await rowsLeft(ws, notes)).toEqual({ members: 4, folders: 1, columns: 1, notes: 2, invites: 1, links: 1, tags: 1 })
      })

      it('lets the site admin delete any shared workspace, as a member or not', async () => {
        const { ws, notes } = await team()
        const storage = fakeStorage(async () => ({ removed: 0 }))
        await deleteWorkspace(t.db, { id: SITE }, ws, storage, SITE)
        expect(storage.calls).toEqual([`${ws}/images`])
        expect(await exists(ws)).toBe(false)
        expect(await rowsLeft(ws, notes)).toEqual({ members: 0, folders: 0, columns: 0, notes: 0, invites: 0, links: 0, tags: 0 })
      })

      it('never deletes a personal workspace', async () => {
        const personal = await createPersonalWorkspace(t.db, f.U.owner)
        const storage = fakeStorage()
        await expect(deleteWorkspace(t.db, { id: f.U.owner }, personal, storage, SITE)).rejects.toBeInstanceOf(Forbidden)
        await expect(deleteWorkspace(t.db, { id: SITE }, personal, storage, SITE)).rejects.toBeInstanceOf(Forbidden)
        expect(storage.calls).toEqual([])
        expect(await exists(personal)).toBe(true)
      })

      it('is NotFound for a workspace that isn’t there', async () => {
        for (const u of [f.U.owner, SITE]) {
          for (const id of [testId('wss-missing'), 'not-a-uuid']) {
            await expect(deleteWorkspace(t.db, { id: u }, id, fakeStorage(), SITE)).rejects.toBeInstanceOf(NotFound)
          }
        }
      })

      it('keeps the workspace deleted when its images can’t be removed', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const first = await team()
        const failing = fakeStorage(async () => ({ removed: 1, error: 'Storage said no' }))
        expect(await deleteWorkspace(t.db, { id: f.U.owner }, first.ws, failing, SITE)).toEqual({ images: { removed: 1, error: 'Storage said no' } })
        const second = await team()
        const throwing = fakeStorage(async () => {
          throw new TypeError('fetch failed')
        })
        expect(await deleteWorkspace(t.db, { id: f.U.owner }, second.ws, throwing, SITE)).toEqual({ images: { removed: 0, error: 'TypeError' } })
        expect([await exists(first.ws), await exists(second.ws)]).toEqual([false, false])
        expect(logged.mock.calls.map((c) => c[0])).toEqual(['[storage] images left after deleting a workspace', '[storage] images left after deleting a workspace'])
      })
    })

    describe('renameWorkspace', () => {
      const nameOf = async (ws: string) => (await t.db.selectFrom('workspaces').select('name').where('id', '=', ws).executeTakeFirstOrThrow()).name

      it('renames for its owner, trimmed, and for no one else', async () => {
        const ws = await createSharedWorkspace(t.db, { id: f.U.owner }, 'Before')
        await t.db.insertInto('workspace_members').values([testMember(ws, f.U.admin, 'admin'), testMember(ws, f.U.editor, 'editor')]).execute()
        await f.write(f.U.owner, (w) => renameWorkspace(w, '  After  '), ws)
        expect(await nameOf(ws)).toBe('After')
        for (const who of [f.U.admin, f.U.editor]) await expect(f.write(who, (w) => renameWorkspace(w, 'Theirs'), ws)).rejects.toThrow(Forbidden)
        await expect(f.write(f.U.viewer, (w) => renameWorkspace(w, 'Theirs'), ws)).rejects.toThrow(NotFound)
        expect(await nameOf(ws)).toBe('After')
        expect(await nameOf(f.W)).not.toBe('After')
      })

      it('refuses a name that is empty, blank, too long or not text', async () => {
        const ws = await createSharedWorkspace(t.db, { id: f.U.owner }, 'Kept')
        for (const bad of ['', '   ', 'x'.repeat(81), 7, null]) {
          await expect(f.write(f.U.owner, (w) => renameWorkspace(w, bad), ws)).rejects.toThrow(BadRequest)
        }
        expect(await nameOf(ws)).toBe('Kept')
      })

      it('renames the owner’s personal workspace too', async () => {
        const mine = await user()
        const personal = await createPersonalWorkspace(t.db, mine)
        await f.write(mine, (w) => renameWorkspace(w, 'Mine'), personal)
        expect(await nameOf(personal)).toBe('Mine')
      })
    })

    describe('memberWorkspaces', () => {
      it('lists the user’s workspaces with their role, personal first, then by name, and nobody else’s', async () => {
        const me = await user()
        const personal = await createPersonalWorkspace(t.db, me)
        const beta = await createSharedWorkspace(t.db, { id: f.U.owner }, 'beta')
        const alpha = await createSharedWorkspace(t.db, { id: f.U.owner }, 'Alpha')
        await createSharedWorkspace(t.db, { id: f.U.owner }, 'Not mine')
        await t.db
          .insertInto('workspace_members')
          .values([testMember(beta, me, 'viewer'), testMember(alpha, me, 'admin')])
          .execute()
        expect(await memberWorkspaces(t.db, me)).toEqual([
          { id: personal, name: expect.any(String), type: 'personal', owner_id: me, role: 'owner' },
          { id: alpha, name: 'Alpha', type: 'shared', owner_id: f.U.owner, role: 'admin' },
          { id: beta, name: 'beta', type: 'shared', owner_id: f.U.owner, role: 'viewer' },
        ])
        expect(await memberWorkspaces(t.db, await user())).toEqual([])
      })

      it('workspaceNameOf reads the open workspace’s name', async () => {
        const ws = await createSharedWorkspace(t.db, { id: f.U.owner }, 'Named')
        expect(await workspaceNameOf(await openWorkspace(t.db, { id: f.U.owner }, ws))).toBe('Named')
      })
    })
  })
}
