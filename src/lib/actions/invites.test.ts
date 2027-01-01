import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testMember, testWorkspace, type TestDb } from '@/server/db/testing'
import { newId, toDbTime } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The invite actions against the SQLite fixtures, as each role, with the
// AuthPort stubbed and revalidatePath recorded.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { createInvite, revokeInvite } = await import('./invites')

const REFUSED = { error: "You don't have permission to do that." }
const GONE = { error: "That item doesn't exist or was removed." }
const DAY_MS = 24 * 60 * 60 * 1000

let t: TestDb
let f: RepoFixture
const MINE = testId('invite-actions-personal')

const invitesOf = (ws: string) =>
  t.db.selectFrom('invites').select(['id', 'token', 'role', 'created_by', 'expires_at', 'used_at']).where('workspace_id', '=', ws).orderBy('created_at').execute()
async function addInvite(ws: string): Promise<string> {
  const id = newId()
  await t.db
    .insertInto('invites')
    .values({ id, workspace_id: ws, token: newId(), created_by: f.U.owner, role: 'editor', expires_at: toDbTime('2030-01-01T00:00:00.000Z'), used_at: null, created_at: toDbTime() })
    .execute()
  return id
}

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'invite-actions')
  await t.db.insertInto('workspaces').values(testWorkspace(MINE, f.U.owner, 'personal')).execute()
  await t.db.insertInto('workspace_members').values(testMember(MINE, f.U.owner, 'owner')).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  h.userId = f.U.owner
  h.revalidated.length = 0
  await t.db.deleteFrom('invites').execute()
})

describe('createInvite', () => {
  it('makes a one-use link for 7 days, an editor’s unless a viewer’s is asked, and refreshes the workspace', async () => {
    const before = Date.now()
    expect(await createInvite(f.W)).toEqual({ data: undefined })
    h.userId = f.U.admin
    expect(await createInvite(f.W, 'viewer')).toEqual({ data: undefined })
    const rows = await invitesOf(f.W)
    expect(rows.map((r) => [r.role, r.created_by, r.used_at])).toEqual([
      ['editor', f.U.owner, null],
      ['viewer', f.U.admin, null],
    ])
    for (const r of rows) {
      expect(r.token).toMatch(/^[0-9a-f-]{36}$/)
      const lasts = new Date(r.expires_at).getTime() - before
      expect(lasts).toBeGreaterThanOrEqual(7 * DAY_MS)
      expect(lasts).toBeLessThan(7 * DAY_MS + 60_000)
    }
    expect(h.revalidated).toEqual(Array(2).fill([`/workspace/${f.W}`, 'layout']))
  })

  it('refuses an admin’s role or any other, editors and viewers, a personal workspace and a stranger', async () => {
    for (const role of ['admin', 'owner', 'dm', 5]) expect(await createInvite(f.W, role)).toEqual({ error: 'An invite makes an editor or a viewer.' })
    expect(await createInvite(MINE)).toEqual(REFUSED)
    for (const who of [f.U.editor, f.U.viewer]) {
      h.userId = who
      expect(await createInvite(f.W)).toEqual(REFUSED)
    }
    h.userId = f.U.admin
    expect(await createInvite(f.OTHER)).toEqual(GONE)
    h.userId = null
    expect(await createInvite(f.W)).toEqual({ error: 'Please sign in again.' })
    expect((await t.db.selectFrom('invites').select('id').execute()).length).toBe(0)
    expect(h.revalidated).toEqual([])
  })
})

describe('revokeInvite', () => {
  it('deletes this workspace’s link, for the owner or an admin', async () => {
    const [a, b] = [await addInvite(f.W), await addInvite(f.W)]
    expect(await revokeInvite(a, f.W)).toEqual({ data: undefined })
    h.userId = f.U.admin
    expect(await revokeInvite(b, f.W)).toEqual({ data: undefined })
    expect(await invitesOf(f.W)).toEqual([])
    expect(h.revalidated).toEqual(Array(2).fill([`/workspace/${f.W}`, 'layout']))
  })

  it('leaves another workspace’s link, an unknown one, and refuses editors', async () => {
    const theirs = await addInvite(f.OTHER)
    const mine = await addInvite(f.W)
    expect(await revokeInvite(theirs, f.W)).toEqual(GONE)
    expect(await revokeInvite(newId(), f.W)).toEqual(GONE)
    expect(await revokeInvite(7, f.W)).toEqual(GONE)
    // The arguments the other way round name no workspace of the user's.
    expect(await revokeInvite(f.W, mine)).toEqual(GONE)
    h.userId = f.U.editor
    expect(await revokeInvite(mine, f.W)).toEqual(REFUSED)
    expect([(await invitesOf(f.OTHER)).length, (await invitesOf(f.W)).length]).toEqual([1, 1])
    expect(h.revalidated).toEqual([])
  })
})
