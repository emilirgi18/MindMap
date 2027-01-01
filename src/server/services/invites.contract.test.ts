import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbBool, newId, toDbTime } from '@/server/db/values'
import { NotFound } from '@/server/errors'
import { openWorkspace } from '@/server/repos/scope'
import { ms, repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { peek, redeem } from './invites'

for (const engine of testEngines()) {
  describe(`invite services on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const NOW = new Date('2026-06-01T12:00:00.000Z')
    const LATER = '2026-06-08T12:00:00.000Z'
    const PERSONAL = testId('invs-personal')
    const addInvite = async ({ workspaceId = f.W, role = 'editor', expiresAt = LATER, usedAt = null as string | null } = {}) => {
      const token = newId()
      await t.db
        .insertInto('invites')
        .values({ id: newId(), workspace_id: workspaceId, token, created_by: f.U.owner, role, expires_at: toDbTime(expiresAt), used_at: usedAt ? toDbTime(usedAt) : null, created_at: toDbTime('2026-05-31T00:00:00.000Z') })
        .execute()
      return token
    }
    const newcomer = async (approved = false) => {
      const id = testId(`invs-newcomer-${n++}`)
      await t.db.insertInto('profiles').values(testProfile(id, approved)).execute()
      return id
    }
    const approved = async (id: string) => fromDbBool((await t.db.selectFrom('profiles').select('approved').where('id', '=', id).executeTakeFirstOrThrow()).approved)
    const roleOf = async (user: string, workspaceId = f.W) =>
      (await t.db.selectFrom('workspace_members').select('role').where('workspace_id', '=', workspaceId).where('user_id', '=', user).executeTakeFirst())?.role ?? null
    const usedAt = async (token: string) => (await t.db.selectFrom('invites').select('used_at').where('token', '=', token).executeTakeFirstOrThrow()).used_at

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'invs')
      await t.db.insertInto('workspaces').values(testWorkspace(PERSONAL, f.U.owner, 'personal')).execute()
      await t.db.insertInto('workspace_members').values(testMember(PERSONAL, f.U.owner, 'owner')).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('peek', () => {
      it('says whether a link is open, used or expired', async () => {
        expect(await peek(t.db, await addInvite(), NOW)).toBe('open')
        expect(await peek(t.db, await addInvite({ usedAt: '2026-05-31T01:00:00.000Z' }), NOW)).toBe('used')
        expect(await peek(t.db, await addInvite({ usedAt: '2026-05-20T01:00:00.000Z', expiresAt: '2026-05-25T00:00:00.000Z' }), NOW)).toBe('used')
        expect(await peek(t.db, await addInvite({ expiresAt: NOW.toISOString() }), NOW)).toBe('expired')
        expect(await peek(t.db, await addInvite({ expiresAt: '2026-05-25T00:00:00.000Z' }), NOW)).toBe('expired')
      })

      it('is null for a link that isn’t one to a shared workspace', async () => {
        for (const token of [testId('invs-unknown'), 'not-a-token', '', await addInvite({ workspaceId: PERSONAL })]) {
          expect(await peek(t.db, token, NOW)).toBeNull()
        }
      })
    })

    describe('redeem', () => {
      it('approves a newcomer and adds them with the invite’s role, once', async () => {
        for (const role of ['editor', 'viewer']) {
          const u = await newcomer()
          const token = await addInvite({ role })
          expect(await redeem(t.db, { id: u }, token, NOW)).toBe(f.W)
          expect([await approved(u), await roleOf(u)]).toEqual([true, role])
          expect(ms(await usedAt(token))).toBe(NOW.getTime())
          expect((await openWorkspace(t.db, { id: u }, f.W)).actor.role).toBe(role)
          expect(await peek(t.db, token, NOW)).toBe('used')

          const late = await newcomer()
          await expect(redeem(t.db, { id: late }, token, NOW)).rejects.toBeInstanceOf(NotFound)
          expect([await approved(late), await roleOf(late)]).toEqual([false, null])
        }
      })

      it('leaves an existing member’s role as it is, and still uses the link', async () => {
        for (const [member, role] of [
          [f.U.viewer, 'viewer'],
          [f.U.owner, 'owner'],
        ]) {
          const token = await addInvite({ role: 'editor' })
          expect(await redeem(t.db, { id: member }, token, NOW)).toBe(f.W)
          expect(await roleOf(member)).toBe(role)
          expect(ms(await usedAt(token))).toBe(NOW.getTime())
        }
      })

      it('refuses used, expired, unknown and malformed links, changing nothing', async () => {
        const u = await newcomer()
        const used = await addInvite({ usedAt: '2026-05-31T01:00:00.000Z' })
        const expiring = await addInvite({ expiresAt: NOW.toISOString() })
        const expired = await addInvite({ expiresAt: '2026-05-25T00:00:00.000Z' })
        for (const token of [used, expiring, expired, testId('invs-nothing'), 'not-a-token']) {
          await expect(redeem(t.db, { id: u }, token, NOW)).rejects.toBeInstanceOf(NotFound)
        }
        expect([await approved(u), await roleOf(u)]).toEqual([false, null])
        expect([await usedAt(expiring), await usedAt(expired)]).toEqual([null, null])
      })

      it('refuses a link to a personal workspace', async () => {
        const u = await newcomer()
        const token = await addInvite({ workspaceId: PERSONAL })
        await expect(redeem(t.db, { id: u }, token, NOW)).rejects.toBeInstanceOf(NotFound)
        expect([await approved(u), await roleOf(u, PERSONAL), await usedAt(token)]).toEqual([false, null, null])
      })

      it('is NotFound for a user with no profile, and leaves the link unused', async () => {
        const token = await addInvite()
        await expect(redeem(t.db, { id: testId('invs-ghost') }, token, NOW)).rejects.toBeInstanceOf(NotFound)
        expect(await usedAt(token)).toBeNull()
      })

      it('lets one of two people racing for a link in', async () => {
        const [a, b] = [await newcomer(), await newcomer()]
        const token = await addInvite()
        const results = await Promise.allSettled([redeem(t.db, { id: a }, token, NOW), redeem(t.db, { id: b }, token, NOW)])
        expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
        const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
        expect(refused.reason).toBeInstanceOf(NotFound)
        const joined = [await roleOf(a), await roleOf(b)].filter((r) => r !== null)
        expect(joined).toEqual(['editor'])
      })
    })
  })
}
