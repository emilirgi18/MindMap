import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbBool, newId, toDbTime } from '@/server/db/values'
import { BadRequest, NotFound } from '@/server/errors'
import { openSite, type SiteScope } from './scope'
import * as site from './site'
import { repoFixture, type RepoFixture } from './testing/fixture'

for (const engine of testEngines()) {
  describe(`site repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let s: SiteScope
    const ADMIN = testId('site-the-site-admin')
    const NEWEST = testId('site-newest')
    const OLDEST = testId('site-oldest')
    const PENDING = testId('site-pending')
    const PERSONAL = testId('site-personal')
    const ORPHAN = testId('site-orphan')
    const approved = async (id: string) =>
      fromDbBool((await t.db.selectFrom('profiles').select('approved').where('id', '=', id).executeTakeFirstOrThrow()).approved)

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'site')
      const at = (iso: string) => ({ created_at: toDbTime(iso), updated_at: toDbTime(iso) })
      await t.db
        .insertInto('profiles')
        .values([
          { ...testProfile(ADMIN, true), full_name: 'Site admin', ...at('2025-01-01T00:00:00.000Z') },
          { ...testProfile(NEWEST, true), full_name: 'Newest', ...at('2030-01-01T00:00:00.000Z') },
          { ...testProfile(OLDEST, true), full_name: 'Oldest', ...at('2000-01-01T00:00:00.000Z') },
          { ...testProfile(PENDING, false), full_name: 'Pending', ...at('2025-06-01T00:00:00.000Z') },
        ])
        .execute()
      await t.db
        .insertInto('workspaces')
        .values([testWorkspace(PERSONAL, f.U.owner, 'personal'), testWorkspace(ORPHAN, null)])
        .execute()
      await t.db.insertInto('workspace_members').values(testMember(PERSONAL, f.U.owner, 'owner')).execute()
      await f.addNote({ id: testId('site-note-1') })
      await f.addNote({ id: testId('site-note-2'), deleted: true })
      await f.addNote({ id: testId('site-note-3'), restricted: true })
      s = await openSite(t.db, { id: ADMIN }, ADMIN)
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('users', () => {
      it('lists every user, newest first', async () => {
        const listed = await site.users(s)
        expect(listed).toHaveLength(8)
        expect(listed[0]).toEqual({ id: NEWEST, full_name: 'Newest', email: `${NEWEST}@example.test`, approved: true, created_at: '2030-01-01T00:00:00.000Z' })
        expect(listed.at(-1)?.id).toBe(OLDEST)
        expect(listed.find((u) => u.id === PENDING)?.approved).toBe(false)
      })

      it('approves a user and takes it back', async () => {
        await site.setApproved(s, PENDING, true)
        expect(await approved(PENDING)).toBe(true)
        await site.setApproved(s, PENDING.toUpperCase(), false)
        expect(await approved(PENDING)).toBe(false)
      })

      it('never takes the site admin’s own access away', async () => {
        await expect(site.setApproved(s, ADMIN, false)).rejects.toBeInstanceOf(BadRequest)
        expect(await approved(ADMIN)).toBe(true)
        await site.setApproved(s, ADMIN, true)
      })

      it('is NotFound for a user who doesn’t exist', async () => {
        for (const id of [testId('site-nobody'), 'not-a-uuid']) {
          await expect(site.setApproved(s, id, true)).rejects.toBeInstanceOf(NotFound)
        }
      })
    })

    it('lists shared workspaces with their owner, members and every note', async () => {
      const listed = await site.workspaces(s)
      expect(listed.map((x) => x.id).sort()).toEqual([f.W, f.OTHER, ORPHAN].sort())
      const w = listed.find((x) => x.id === f.W)
      expect(w).toMatchObject({ name: 'Test workspace', owner_name: null, owner_email: `${f.U.owner}@example.test`, members: 4, notes: 3 })
      expect(listed.find((x) => x.id === ORPHAN)).toMatchObject({ owner_name: null, owner_email: null, members: 0, notes: 0 })
      expect(listed.find((x) => x.id === f.OTHER)).toMatchObject({ members: 1, notes: 0 })
    })

    describe('invites', () => {
      it('lists the latest 200 invites of every workspace, with the workspace and who made each', async () => {
        const rows = Array.from({ length: 205 }, (_, i) => ({
          id: newId(),
          workspace_id: i % 2 === 0 ? f.W : f.OTHER,
          token: newId(),
          created_by: f.U.owner,
          role: 'editor',
          expires_at: toDbTime('2030-01-01T00:00:00.000Z'),
          used_at: i === 204 ? toDbTime('2026-01-01T00:00:00.000Z') : null,
          created_at: toDbTime(new Date(Date.UTC(2026, 0, 1, 0, 0, i))),
        }))
        await t.db.insertInto('invites').values(rows).execute()
        const listed = await site.invites(s)
        expect(listed).toHaveLength(site.SITE_INVITE_LIMIT)
        expect(listed[0]).toEqual({
          id: rows[204].id,
          role: 'editor',
          expires_at: '2030-01-01T00:00:00.000Z',
          used_at: '2026-01-01T00:00:00.000Z',
          created_at: '2026-01-01T00:03:24.000Z',
          workspace_name: 'Test workspace',
          creator_name: null,
          creator_email: `${f.U.owner}@example.test`,
        })
        expect(listed.at(-1)?.id).toBe(rows[5].id)
      })

      it('revokes any workspace’s invite', async () => {
        const [first] = await site.invites(s)
        await site.revokeInvite(s, first.id)
        expect(await t.db.selectFrom('invites').select('id').where('id', '=', first.id).executeTakeFirst()).toBeUndefined()
        await expect(site.revokeInvite(s, first.id)).rejects.toBeInstanceOf(NotFound)
        await expect(site.revokeInvite(s, 'not-a-uuid')).rejects.toBeInstanceOf(NotFound)
      })
    })
  })
}
