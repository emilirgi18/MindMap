import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { Forbidden, NotFound } from '@/server/errors'
import { readRevision } from '@/server/events/revision'
import { openSite, openWorkspace, writeWorkspace } from './scope'

const U = {
  owner: testId('scope-owner'),
  admin: testId('scope-admin'),
  editor: testId('scope-editor'),
  viewer: testId('scope-viewer'),
  unapproved: testId('scope-unapproved'),
  outsider: testId('scope-outsider'),
  retired: testId('scope-retired'),
  ghost: testId('scope-ghost'),
}
const as = (id: string) => ({ id })
const W = testId('scope-w')
const P = testId('scope-personal')
const MISSING = testId('scope-missing')
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

for (const engine of testEngines()) {
  describe(`scopes on ${engine.name}`, () => {
    let t: TestDb
    const revision = async (id = W) => Number((await t.db.selectFrom('workspaces').select('revision').where('id', '=', id).executeTakeFirstOrThrow()).revision)
    const name = async () => (await t.db.selectFrom('workspaces').select('name').where('id', '=', W).executeTakeFirstOrThrow()).name
    const rename = (to: string) => t.db.updateTable('workspaces').set({ name: to }).where('id', '=', W).execute()

    beforeAll(async () => {
      t = await engine.open()
      const approved = [U.owner, U.admin, U.editor, U.viewer, U.outsider, U.retired]
      await t.db.insertInto('profiles').values([...approved.map((id) => testProfile(id, true)), testProfile(U.unapproved, false)]).execute()
      await t.db.insertInto('workspaces').values([testWorkspace(W, U.owner), testWorkspace(P, U.owner, 'personal')]).execute()
      await t.db
        .insertInto('workspace_members')
        .values([
          testMember(W, U.owner, 'owner'),
          testMember(W, U.admin, 'admin'),
          testMember(W, U.editor, 'editor'),
          testMember(W, U.viewer, 'viewer'),
          testMember(W, U.unapproved, 'editor'),
          testMember(P, U.owner, 'owner'),
        ])
        .execute()
      // Only SQLite lets a retired role in: the other engines' CHECKs refuse it.
      if (engine.name === 'sqlite') await t.db.insertInto('workspace_members').values(testMember(W, U.retired, 'dm')).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('openWorkspace', () => {
      it.each([
        ['owner', U.owner],
        ['admin', U.admin],
        ['editor', U.editor],
        ['viewer', U.viewer],
      ] as const)('lets an approved %s in, with the facts', async (role, user) => {
        const w = await openWorkspace(t.db, as(user), W)
        expect(w.actor).toEqual({ userId: user, workspaceId: W, approved: true, role, workspaceType: 'shared' })
        expect(w.workspaceId).toBe(W)
        expect(w.ownerId).toBe(U.owner)
        expect(w.db).toBe(t.db)
      })

      it('opens the owner’s personal workspace', async () => {
        const w = await openWorkspace(t.db, as(U.owner), P)
        expect(w.actor.workspaceType).toBe('personal')
        expect(w.can('invite.manage')).toBe(false)
        expect(w.can('note.create')).toBe(true)
      })

      it('answers NotFound to everyone else', async () => {
        for (const [user, workspace] of [
          [U.outsider, W],
          [U.unapproved, W],
          [U.ghost, W],
          [U.editor, P],
          [U.owner, MISSING],
          [U.owner, 'not-a-uuid'],
          [U.owner, `${W}' or '1'='1`],
          ['not-a-uuid', W],
        ]) {
          await expect(openWorkspace(t.db, as(user), workspace)).rejects.toBeInstanceOf(NotFound)
        }
      })

      it.runIf(engine.name === 'sqlite')('answers NotFound to a retired role', async () => {
        await expect(openWorkspace(t.db, as(U.retired), W)).rejects.toBeInstanceOf(NotFound)
      })

      it('accepts an id in upper case, as Postgres does', async () => {
        expect((await openWorkspace(t.db, as(U.editor), W.toUpperCase())).workspaceId).toBe(W)
      })

      it('checks the actor’s actions', async () => {
        const viewer = await openWorkspace(t.db, as(U.viewer), W)
        expect(viewer.can('workspace.view')).toBe(true)
        expect(viewer.can('note.edit', { restricted: false })).toBe(false)
        expect(() => viewer.require('note.create')).toThrow(Forbidden)
        expect(() => viewer.require('member.leave')).not.toThrow()
        const editor = await openWorkspace(t.db, as(U.editor), W)
        expect(() => editor.require('note.edit', { restricted: false })).not.toThrow()
        expect(() => editor.require('note.edit', { restricted: true })).toThrow(Forbidden)
        const owner = await openWorkspace(t.db, as(U.owner), W)
        expect(owner.can('member.manage', { targetUserId: U.editor, targetRole: 'editor', newRole: 'viewer' })).toBe(true)
        expect(owner.can('member.manage', { targetUserId: U.owner, targetRole: 'owner', newRole: 'viewer' })).toBe(false)
      })
    })

    describe('writeWorkspace', () => {
      it('bumps the revision once, commits fn’s writes and returns its value', async () => {
        const before = await revision()
        const result = await writeWorkspace(t.db, as(U.editor), W, async (w) => {
          expect(w.db.isTransaction).toBe(true)
          expect(w.actor.role).toBe('editor')
          await w.db.updateTable('workspaces').set({ name: 'Renamed' }).where('id', '=', w.workspaceId).execute()
          return 'done'
        })
        expect(result).toBe('done')
        expect(await revision()).toBe(before + 1)
        expect(await name()).toBe('Renamed')
        expect(await revision(P)).toBe(0)
      })

      it('rolls back fn’s writes and the revision when fn throws', async () => {
        await rename('Before')
        const before = await revision()
        await expect(
          writeWorkspace(t.db, as(U.owner), W, async (w) => {
            await w.db.updateTable('workspaces').set({ name: 'Half done' }).where('id', '=', W).execute()
            throw new Error('boom')
          }),
        ).rejects.toThrow('boom')
        expect(await revision()).toBe(before)
        expect(await name()).toBe('Before')
      })

      it('rolls back when the rules refuse', async () => {
        const before = await revision()
        let ran = false
        await expect(
          writeWorkspace(t.db, as(U.viewer), W, async (w) => {
            w.require('note.create')
            ran = true
          }),
        ).rejects.toBeInstanceOf(Forbidden)
        expect(ran).toBe(false)
        expect(await revision()).toBe(before)
      })

      it('answers NotFound to non-members and missing workspaces, and changes nothing', async () => {
        const before = await revision()
        let ran = 0
        const fn = async () => {
          ran++
        }
        for (const [user, workspace] of [
          [U.outsider, W],
          [U.unapproved, W],
          [U.ghost, W],
          [U.owner, MISSING],
          [U.owner, 'not-a-uuid'],
        ]) {
          await expect(writeWorkspace(t.db, as(user), workspace, fn)).rejects.toBeInstanceOf(NotFound)
        }
        expect(ran).toBe(0)
        expect(await revision()).toBe(before)
      })

      it('lands two writes at once, each seeing the other', async () => {
        await rename('')
        const before = await revision()
        // Read, wait, write: without the bump's row lock first, both would
        // read '' and one letter would be lost (Postgres and MySQL; SQLite
        // and PGlite run one transaction at a time anyway).
        const append = (letter: string) =>
          writeWorkspace(t.db, as(U.editor), W, async (w) => {
            const row = await w.db.selectFrom('workspaces').select('name').where('id', '=', W).executeTakeFirstOrThrow()
            await sleep(30)
            await w.db.updateTable('workspaces').set({ name: row.name + letter }).where('id', '=', W).execute()
          })
        await Promise.all(['a', 'b', 'c', 'd'].map(append))
        expect((await name()).split('').sort().join('')).toBe('abcd')
        expect(await revision()).toBe(before + 4)
      })
    })

    describe('readRevision', () => {
      it('gives members the revision, and moves with every write', async () => {
        const before = await readRevision(t.db, as(U.viewer), W)
        expect(before).toBe(await revision())
        await writeWorkspace(t.db, as(U.admin), W, async () => undefined)
        expect(await readRevision(t.db, as(U.editor), W)).toBe(before + 1)
      })

      it('answers NotFound to everyone else', async () => {
        for (const [user, workspace] of [
          [U.outsider, W],
          [U.unapproved, W],
          [U.ghost, W],
          [U.owner, MISSING],
          [U.owner, 'not-a-uuid'],
        ]) {
          await expect(readRevision(t.db, as(user), workspace)).rejects.toBeInstanceOf(NotFound)
        }
      })
    })

    describe('openSite', () => {
      it('lets ADMIN_USER_ID in, for the site pages only', async () => {
        const site = await openSite(t.db, as(U.outsider), ` ${U.outsider}\n`)
        expect(site.actor).toEqual({ userId: U.outsider, site: true })
        expect(site.can('site.admin')).toBe(true)
        expect(site.can('workspace.delete', { workspaceType: 'shared' })).toBe(true)
        expect(site.can('workspace.delete', { workspaceType: 'personal' })).toBe(false)
        expect(site.can('note.view', { restricted: false })).toBe(false)
        expect(() => site.require('note.view', { restricted: false })).toThrow(Forbidden)
      })

      it('answers NotFound to anyone else, and to everyone when ADMIN_USER_ID is unset', async () => {
        for (const admin of [U.owner, '', '   ', undefined]) {
          await expect(openSite(t.db, as(U.outsider), admin)).rejects.toBeInstanceOf(NotFound)
        }
        // An empty id never matches an empty setting.
        await expect(openSite(t.db, as(''), '')).rejects.toBeInstanceOf(NotFound)
        await expect(openSite(t.db, as(''), '  ')).rejects.toBeInstanceOf(NotFound)
      })
    })
  })
}
