import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import * as members from './members'
import { openWorkspace, writeWorkspace } from './scope'

for (const engine of testEngines()) {
  describe(`members repository on ${engine.name}`, () => {
    let t: TestDb
    let n = 0
    const U = {
      owner: testId('members-owner'),
      adam: testId('members-adam'),
      bea: testId('members-bea'),
      cleo: testId('members-cleo'),
      viewer: testId('members-viewer'),
      outsider: testId('members-outsider'),
    }
    const TEAM = testId('members-team')
    const OTHER = testId('members-other')
    const PERSONAL = testId('members-personal')
    const write = <T>(user: string, fn: Parameters<typeof writeWorkspace<T>>[3], workspaceId = TEAM) =>
      writeWorkspace(t.db, { id: user }, workspaceId, fn)
    const roleOf = async (user: string, workspaceId = TEAM) =>
      (await t.db.selectFrom('workspace_members').select('role').where('workspace_id', '=', workspaceId).where('user_id', '=', user).executeTakeFirst())?.role ?? null
    /** A new member with this role, for a test that changes or removes them. */
    const join = async (role: string, workspaceId = TEAM) => {
      const user = testId(`members-fresh-${n++}`)
      await t.db.insertInto('profiles').values(testProfile(user, true)).execute()
      await t.db.insertInto('workspace_members').values(testMember(workspaceId, user, role)).execute()
      return user
    }

    beforeAll(async () => {
      t = await engine.open()
      const named = (id: string, full_name: string | null) => ({ ...testProfile(id, true), full_name })
      await t.db
        .insertInto('profiles')
        .values([
          named(U.owner, 'Olga'),
          named(U.adam, 'Adam'),
          named(U.bea, 'bea'),
          named(U.cleo, 'Cleo'),
          named(U.viewer, null),
          named(U.outsider, 'Out'),
        ])
        .execute()
      await t.db
        .insertInto('workspaces')
        .values([testWorkspace(TEAM, U.owner), testWorkspace(OTHER, U.outsider), testWorkspace(PERSONAL, U.owner, 'personal')])
        .execute()
      await t.db
        .insertInto('workspace_members')
        .values([
          testMember(TEAM, U.viewer, 'viewer'),
          testMember(TEAM, U.cleo, 'editor'),
          testMember(TEAM, U.bea, 'admin'),
          testMember(TEAM, U.owner, 'owner'),
          testMember(TEAM, U.adam, 'admin'),
          testMember(OTHER, U.outsider, 'owner'),
          testMember(PERSONAL, U.owner, 'owner'),
        ])
        .execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    it('lists the members for every member: owner, admins, editors, viewers, each by name', async () => {
      for (const user of [U.owner, U.viewer]) {
        const listed = await members.list(await openWorkspace(t.db, { id: user }, TEAM))
        expect(listed.map((m) => [m.full_name, m.role])).toEqual([
          ['Olga', 'owner'],
          ['Adam', 'admin'],
          ['bea', 'admin'],
          ['Cleo', 'editor'],
          [null, 'viewer'],
        ])
        expect(listed.at(-1)).toEqual({ user_id: U.viewer, role: 'viewer', full_name: null, email: `${U.viewer}@example.test` })
      }
    })

    describe('changeRole', () => {
      it('lets the owner move a member between admin, editor and viewer', async () => {
        const user = await join('editor')
        for (const role of ['admin', 'viewer', 'editor']) {
          await write(U.owner, (w) => members.changeRole(w, user, role))
          expect(await roleOf(user)).toBe(role)
        }
      })

      it('refuses admins and everyone else, the owner’s own row, and another owner', async () => {
        const user = await join('editor')
        for (const actor of [U.adam, U.cleo, U.viewer]) {
          await expect(write(actor, (w) => members.changeRole(w, user, 'viewer'))).rejects.toBeInstanceOf(Forbidden)
        }
        await expect(write(U.owner, (w) => members.changeRole(w, U.owner, 'admin'))).rejects.toBeInstanceOf(Forbidden)
        const second = await join('owner')
        await expect(write(U.owner, (w) => members.changeRole(w, second, 'viewer'))).rejects.toBeInstanceOf(Forbidden)
        expect([await roleOf(user), await roleOf(U.owner), await roleOf(second)]).toEqual(['editor', 'owner', 'owner'])
      })

      it('changes and removes only the membership in this workspace', async () => {
        const user = await join('editor')
        await t.db.insertInto('workspace_members').values(testMember(OTHER, user, 'viewer')).execute()
        await write(U.owner, (w) => members.changeRole(w, user, 'admin'))
        expect([await roleOf(user), await roleOf(user, OTHER)]).toEqual(['admin', 'viewer'])
        await write(U.owner, (w) => members.remove(w, user))
        expect([await roleOf(user), await roleOf(user, OTHER)]).toEqual([null, 'viewer'])
      })

      it('gives only admin, editor or viewer', async () => {
        const user = await join('viewer')
        for (const role of ['owner', 'dm', 'player', 'Admin', '']) {
          await expect(write(U.owner, (w) => members.changeRole(w, user, role))).rejects.toBeInstanceOf(BadRequest)
        }
        expect(await roleOf(user)).toBe('viewer')
      })

      it('is NotFound for someone who isn’t a member here', async () => {
        for (const user of [U.outsider, testId('members-nobody'), 'not-a-uuid']) {
          await expect(write(U.owner, (w) => members.changeRole(w, user, 'viewer'))).rejects.toBeInstanceOf(NotFound)
        }
        expect(await roleOf(U.outsider, OTHER)).toBe('owner')
      })

      it('changes nothing in a personal workspace', async () => {
        const user = await join('editor', PERSONAL)
        await expect(write(U.owner, (w) => members.changeRole(w, user, 'viewer'), PERSONAL)).rejects.toBeInstanceOf(Forbidden)
        await expect(write(U.owner, (w) => members.remove(w, user), PERSONAL)).rejects.toBeInstanceOf(Forbidden)
        expect(await roleOf(user, PERSONAL)).toBe('editor')
      })
    })

    describe('remove', () => {
      it('lets the owner remove a member', async () => {
        const user = await join('admin')
        await write(U.owner, (w) => members.remove(w, user))
        expect(await roleOf(user)).toBeNull()
        await expect(openWorkspace(t.db, { id: user }, TEAM)).rejects.toBeInstanceOf(NotFound)
      })

      it('refuses admins and everyone else, and the owner themselves', async () => {
        const user = await join('viewer')
        for (const actor of [U.adam, U.cleo, U.viewer]) {
          await expect(write(actor, (w) => members.remove(w, user))).rejects.toBeInstanceOf(Forbidden)
        }
        await expect(write(U.owner, (w) => members.remove(w, U.owner))).rejects.toBeInstanceOf(Forbidden)
        await expect(write(U.owner, (w) => members.remove(w, U.outsider))).rejects.toBeInstanceOf(NotFound)
        expect([await roleOf(user), await roleOf(U.owner)]).toEqual(['viewer', 'owner'])
      })
    })

    describe('leave', () => {
      it('lets anyone but the owner leave', async () => {
        for (const role of ['admin', 'editor', 'viewer']) {
          const user = await join(role)
          await write(user, (w) => members.leave(w))
          expect(await roleOf(user)).toBeNull()
        }
        await expect(write(U.owner, (w) => members.leave(w))).rejects.toBeInstanceOf(Forbidden)
        await expect(write(U.owner, (w) => members.leave(w), PERSONAL)).rejects.toBeInstanceOf(Forbidden)
        expect(await roleOf(U.owner)).toBe('owner')
      })
    })
  })
}
