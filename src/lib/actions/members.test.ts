import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testMember, testProfile, type TestDb } from '@/server/db/testing'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The members page's form against the SQLite fixtures, as each role, with
// the AuthPort stubbed and revalidatePath recorded. It replaces the old
// members.test.ts, which ran on a Supabase stand-in.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { changeMember } = await import('./members')

const REFUSED = { message: "You don't have permission to do that." }
const GONE = { message: "That item doesn't exist or was removed." }
const NO_SUCH_ROLE = { message: 'A member can be an admin, an editor or a viewer.' }

let t: TestDb
let f: RepoFixture
const [ANNA, BEN, NOBODY] = [testId('members-anna'), testId('members-ben'), testId('members-nobody')]

const post = (fields: Record<string, string>) => {
  const form = new FormData()
  for (const [k, v] of Object.entries(fields)) form.set(k, v)
  return changeMember(f.W, {}, form)
}
const roleOf = async (userId: string, ws = f.W) =>
  (await t.db.selectFrom('workspace_members').select('role').where('workspace_id', '=', ws).where('user_id', '=', userId).executeTakeFirst())?.role ?? null

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'members-actions')
  await t.db.insertInto('profiles').values([testProfile(ANNA, true), testProfile(BEN, true), testProfile(NOBODY, true)]).execute()
  await t.db.insertInto('workspace_members').values([testMember(f.W, ANNA, 'editor'), testMember(f.W, BEN, 'viewer')]).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.owner
  h.revalidated.length = 0
})

describe('changeMember', () => {
  it('gives the owner’s choice of role, refreshing the workspace', async () => {
    expect(await post({ intent: 'role', member: ANNA, role: 'admin' })).toEqual({})
    expect(await roleOf(ANNA)).toBe('admin')
    expect(await post({ intent: 'role', member: ANNA, role: 'viewer' })).toEqual({})
    expect(await post({ intent: 'role', member: BEN, role: 'editor' })).toEqual({})
    expect([await roleOf(ANNA), await roleOf(BEN)]).toEqual(['viewer', 'editor'])
    expect(h.revalidated).toEqual(Array(3).fill([`/workspace/${f.W}`, 'layout']))
  })

  it('never gives the owner’s role, a retired one or none, and never touches the owner', async () => {
    for (const role of ['owner', 'dm', 'player', '']) expect(await post({ intent: 'role', member: ANNA, role })).toEqual(NO_SUCH_ROLE)
    expect(await post({ intent: 'role', member: ANNA })).toEqual(NO_SUCH_ROLE)
    expect(await post({ intent: 'role', member: f.U.owner, role: 'viewer' })).toEqual(REFUSED)
    expect(await post({ intent: 'remove', member: f.U.owner })).toEqual(REFUSED)
    expect([await roleOf(ANNA), await roleOf(f.U.owner)]).toEqual(['viewer', 'owner'])
    expect(h.revalidated).toEqual([])
  })

  it('is the owner’s alone: admins, editors and viewers are refused', async () => {
    for (const who of [f.U.admin, f.U.editor, f.U.viewer]) {
      h.userId = who
      expect(await post({ intent: 'role', member: ANNA, role: 'editor' })).toEqual(REFUSED)
      expect(await post({ intent: 'remove', member: BEN })).toEqual(REFUSED)
    }
    expect([await roleOf(ANNA), await roleOf(BEN)]).toEqual(['viewer', 'editor'])
  })

  it('answers that the member is gone for someone not in this workspace, or no one', async () => {
    expect(await post({ intent: 'role', member: NOBODY, role: 'editor' })).toEqual(GONE)
    expect(await post({ intent: 'remove', member: 'not-an-id' })).toEqual(GONE)
    expect(await post({ intent: 'remove' })).toEqual(GONE)
    // ANNA is a member of W, not of OTHER: a post for OTHER can't reach her row in W.
    const form = new FormData()
    form.set('intent', 'remove')
    form.set('member', ANNA)
    expect(await changeMember(f.OTHER, {}, form)).toEqual(GONE)
    expect(await roleOf(ANNA)).toBe('viewer')
  })

  it('changes nothing for an unknown intent, or when signed out', async () => {
    expect(await post({ intent: 'promote', member: ANNA, role: 'admin' })).toEqual({ message: 'That request is not valid.' })
    h.userId = null
    expect(await post({ intent: 'remove', member: ANNA })).toEqual({ message: 'Please sign in again.' })
    expect(await roleOf(ANNA)).toBe('viewer')
    expect(h.revalidated).toEqual([])
  })

  it('removes a member from this workspace only', async () => {
    await t.db.insertInto('workspace_members').values(testMember(f.OTHER, BEN, 'editor')).execute()
    expect(await post({ intent: 'remove', member: BEN })).toEqual({})
    expect([await roleOf(BEN), await roleOf(BEN, f.OTHER)]).toEqual([null, 'editor'])
    expect(h.revalidated).toEqual([[`/workspace/${f.W}`, 'layout']])
  })
})
