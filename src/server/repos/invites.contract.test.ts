import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { testEngines, testId, testMember, testWorkspace, type TestDb } from '@/server/db/testing'
import { toDbTime } from '@/server/db/values'
import { BadRequest, Forbidden, NotFound } from '@/server/errors'
import * as invites from './invites'
import { openWorkspace } from './scope'
import { ms, repoFixture, type RepoFixture } from './testing/fixture'

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

for (const engine of testEngines()) {
  describe(`invites repository on ${engine.name}`, () => {
    let t: TestDb
    let f: RepoFixture
    let n = 0
    const NOW = new Date('2026-06-01T12:00:00.000Z')
    const PERSONAL = testId('invites-personal')
    const row = (id: string) => t.db.selectFrom('invites').selectAll().where('id', '=', id).executeTakeFirst()
    const addInvite = async (spec: { workspaceId?: string; createdAt: string; expiresAt: string; usedAt?: string | null; role?: string }) => {
      const id = testId(`invites-row-${n++}`)
      await t.db
        .insertInto('invites')
        .values({
          id,
          workspace_id: spec.workspaceId ?? f.W,
          token: testId(`invites-token-${n}`),
          created_by: f.U.owner,
          role: spec.role ?? 'editor',
          expires_at: toDbTime(spec.expiresAt),
          used_at: spec.usedAt ? toDbTime(spec.usedAt) : null,
          created_at: toDbTime(spec.createdAt),
        })
        .execute()
      return id
    }

    beforeAll(async () => {
      t = await engine.open()
      f = await repoFixture(t, 'invites')
      await t.db.insertInto('workspaces').values(testWorkspace(PERSONAL, f.U.owner, 'personal')).execute()
      await t.db.insertInto('workspace_members').values(testMember(PERSONAL, f.U.owner, 'owner')).execute()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    describe('create', () => {
      it('makes an editor invite for 7 days with a random token, for the owner and admins', async () => {
        for (const user of [f.U.owner, f.U.admin]) {
          const made = await f.write(user, (w) => invites.create(w, undefined, NOW))
          expect(made.token).toMatch(UUID_V4)
          const stored = await row(made.id)
          expect(stored).toMatchObject({ workspace_id: f.W, token: made.token, created_by: user, role: 'editor', used_at: null })
          expect(ms(stored?.expires_at) - NOW.getTime()).toBe(invites.INVITE_DAYS * 86_400_000)
          expect(ms(stored?.created_at)).toBe(NOW.getTime())
        }
      })

      it('makes viewer invites, and never admin or owner ones', async () => {
        const made = await f.write(f.U.admin, (w) => invites.create(w, 'viewer', NOW))
        expect((await row(made.id))?.role).toBe('viewer')
        for (const role of ['admin', 'owner', 'dm', '']) {
          await expect(f.write(f.U.owner, (w) => invites.create(w, role, NOW))).rejects.toBeInstanceOf(BadRequest)
        }
      })

      it('gives every invite its own token', async () => {
        const a = await f.write(f.U.owner, (w) => invites.create(w, 'editor', NOW))
        const b = await f.write(f.U.owner, (w) => invites.create(w, 'editor', NOW))
        expect(a.token).not.toBe(b.token)
      })

      it('refuses editors, viewers and personal workspaces', async () => {
        for (const user of [f.U.editor, f.U.viewer]) {
          await expect(f.write(user, (w) => invites.create(w, 'editor', NOW))).rejects.toBeInstanceOf(Forbidden)
        }
        await expect(f.write(f.U.owner, (w) => invites.create(w, 'editor', NOW), PERSONAL)).rejects.toBeInstanceOf(Forbidden)
      })
    })

    describe('listPending', () => {
      it('lists this workspace’s unused, unexpired invites, newest first, for the owner and admins', async () => {
        const fresh = [
          await addInvite({ createdAt: '2026-05-30T00:00:00.000Z', expiresAt: '2026-06-06T00:00:00.000Z' }),
          await addInvite({ createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z', role: 'viewer' }),
        ]
        await addInvite({ createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z', usedAt: '2026-05-31T01:00:00.000Z' })
        await addInvite({ createdAt: '2026-05-25T00:00:00.000Z', expiresAt: NOW.toISOString() })
        await addInvite({ workspaceId: f.OTHER, createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z' })
        // Just now: on the list too, newest of all.
        const made = await f.write(f.U.owner, (w) => invites.create(w, 'editor', NOW))
        for (const user of [f.U.owner, f.U.admin]) {
          const listed = await invites.listPending(await openWorkspace(t.db, { id: user }, f.W), NOW)
          const ours = listed.filter((x) => [made.id, ...fresh].includes(x.id))
          expect(ours.map((x) => x.id)).toEqual([made.id, fresh[1], fresh[0]])
          expect(ours[1]).toMatchObject({ role: 'viewer', expires_at: '2026-06-07T00:00:00.000Z', created_at: '2026-05-31T00:00:00.000Z' })
          expect(listed.every((x) => ms(x.expires_at) > NOW.getTime())).toBe(true)
        }
        // The used one, the one expiring at NOW and OTHER's are never listed.
        const all = await invites.listPending(await openWorkspace(t.db, { id: f.U.owner }, f.W), NOW)
        const stored = await t.db.selectFrom('invites').select(['id', 'workspace_id', 'used_at', 'expires_at']).execute()
        const listable = stored.filter((x) => x.workspace_id === f.W && x.used_at === null && ms(x.expires_at) > NOW.getTime()).map((x) => x.id)
        expect(all.map((x) => x.id).sort()).toEqual(listable.sort())
      })

      it('refuses editors and viewers', async () => {
        for (const user of [f.U.editor, f.U.viewer]) {
          await expect(invites.listPending(await openWorkspace(t.db, { id: user }, f.W), NOW)).rejects.toBeInstanceOf(Forbidden)
        }
      })
    })

    describe('revoke', () => {
      it('deletes an invite of this workspace for the owner and admins', async () => {
        for (const user of [f.U.owner, f.U.admin]) {
          const id = await addInvite({ createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z' })
          await f.write(user, (w) => invites.revoke(w, id))
          expect(await row(id)).toBeUndefined()
        }
      })

      it('refuses another workspace’s invite, editors and viewers', async () => {
        const mine = await addInvite({ createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z' })
        const theirs = await addInvite({ workspaceId: f.OTHER, createdAt: '2026-05-31T00:00:00.000Z', expiresAt: '2026-06-07T00:00:00.000Z' })
        for (const id of [theirs, testId('invites-missing'), 'not-a-uuid']) {
          await expect(f.write(f.U.owner, (w) => invites.revoke(w, id))).rejects.toBeInstanceOf(NotFound)
        }
        for (const user of [f.U.editor, f.U.viewer]) {
          await expect(f.write(user, (w) => invites.revoke(w, mine))).rejects.toBeInstanceOf(Forbidden)
        }
        expect([await row(mine), await row(theirs)].every(Boolean)).toBe(true)
      })
    })
  })
}
