import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbBool, newId, toDbTime } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { fakeStorage, type FakeStorage } from '@/server/storage/testing'

// The site admin's actions against the SQLite fixtures, with the AuthPort
// stubbed, the store faked and revalidatePath recorded. They replace
// admin.test.ts and deleteWorkspace.test.ts, which ran on Supabase stand-ins;
// the store's paging and failures are tested in storage.supabase.test.ts.
const h = vi.hoisted(() => ({
  db: undefined as unknown,
  userId: null as string | null,
  revalidated: [] as unknown[][],
  storage: undefined as unknown,
}))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))
vi.mock('@/server/storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/storage')>()),
  getStorage: () => h.storage,
}))

const { adminRevokeInvite, deleteWorkspace, setUserApproved } = await import('./admin')

const GONE = { error: "That item doesn't exist or was removed." }
const REFUSED = { error: "You don't have permission to do that." }

let t: TestDb
let f: RepoFixture
let storage: FakeStorage
let logged: ReturnType<typeof vi.spyOn>
const SITE = testId('admin-actions-site')
const WAITING = testId('admin-actions-waiting')
const PERSONAL = testId('admin-actions-personal')

const approved = async (id: string) => fromDbBool((await t.db.selectFrom('profiles').select('approved').where('id', '=', id).executeTakeFirstOrThrow()).approved)
const exists = async (ws: string) => (await t.db.selectFrom('workspaces').select('id').where('id', '=', ws).executeTakeFirst()) !== undefined
const inviteExists = async (id: string) => (await t.db.selectFrom('invites').select('id').where('id', '=', id).executeTakeFirst()) !== undefined

/** A shared workspace of the owner's, with a note, to delete. */
async function addShared(): Promise<string> {
  const ws = newId()
  await t.db.insertInto('workspaces').values(testWorkspace(ws, f.U.owner)).execute()
  await t.db.insertInto('workspace_members').values([testMember(ws, f.U.owner, 'owner'), testMember(ws, f.U.admin, 'admin')]).execute()
  await f.addNote({ id: newId(), workspaceId: ws })
  return ws
}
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
  f = await repoFixture(t, 'admin-actions')
  await t.db.insertInto('profiles').values([testProfile(SITE, true), testProfile(WAITING, false)]).execute()
  await t.db.insertInto('workspaces').values(testWorkspace(PERSONAL, f.U.owner, 'personal')).execute()
  await t.db.insertInto('workspace_members').values(testMember(PERSONAL, f.U.owner, 'owner')).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  vi.stubEnv('ADMIN_USER_ID', SITE)
  h.userId = SITE
  h.revalidated.length = 0
  storage = fakeStorage()
  h.storage = storage
  logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllEnvs()
  logged.mockRestore()
})

describe('setUserApproved', () => {
  it('lets someone in and takes it back, refreshing the users page', async () => {
    expect(await setUserApproved(WAITING, true)).toEqual({ data: undefined })
    expect(await approved(WAITING)).toBe(true)
    expect(await setUserApproved(WAITING, false)).toEqual({ data: undefined })
    expect(await approved(WAITING)).toBe(false)
    expect(h.revalidated).toEqual([['/admin/users'], ['/admin/users']])
  })

  it('never takes the site admin’s own access away, and wants a yes or no for someone who exists', async () => {
    expect(await setUserApproved(SITE, false)).toEqual({ error: 'The site admin keeps their access.' })
    expect(await setUserApproved(WAITING, 'yes')).toEqual({ error: 'Expected yes or no.' })
    expect(await setUserApproved(newId(), true)).toEqual(GONE)
    expect(await setUserApproved(3, true)).toEqual(GONE)
    expect([await approved(SITE), await approved(WAITING)]).toEqual([true, false])
    expect(h.revalidated).toEqual([])
  })
})

describe('deleteWorkspace', () => {
  it('deletes a shared workspace and what is in it, then its images, refreshing the workspaces page', async () => {
    const ws = await addShared()
    expect(await deleteWorkspace(ws)).toEqual({ data: { images: { removed: 0 } } })
    expect(await exists(ws)).toBe(false)
    expect((await t.db.selectFrom('notes').select('id').where('workspace_id', '=', ws).execute()).length).toBe(0)
    expect(storage.calls).toEqual([`${ws}/images`])
    expect(h.revalidated).toEqual([['/admin/workspaces']])
    expect(logged).not.toHaveBeenCalled()
  })

  it('keeps the delete and reports the images a store failure left', async () => {
    h.storage = fakeStorage(async () => ({ removed: 1, error: 'StorageApiError 500' }))
    const ws = await addShared()
    expect(await deleteWorkspace(ws)).toEqual({ data: { images: { removed: 1, error: 'StorageApiError 500' } } })
    expect(await exists(ws)).toBe(false)
    expect(logged).toHaveBeenCalledOnce()
  })

  it('never deletes a personal workspace, nor one that isn’t there, and then asks the store nothing', async () => {
    expect(await deleteWorkspace(PERSONAL)).toEqual(REFUSED)
    expect(await deleteWorkspace(newId())).toEqual(GONE)
    expect(await deleteWorkspace('../')).toEqual(GONE)
    expect(await exists(PERSONAL)).toBe(true)
    expect(storage.calls).toEqual([])
    expect(h.revalidated).toEqual([])
  })

  it('lets the owner delete their own shared workspace, and no other member', async () => {
    const ws = await addShared()
    h.userId = f.U.admin
    expect(await deleteWorkspace(ws)).toEqual(REFUSED)
    h.userId = f.U.editor
    expect(await deleteWorkspace(f.OTHER)).toEqual(GONE)
    expect(storage.calls).toEqual([])
    h.userId = f.U.owner
    expect(await deleteWorkspace(ws)).toEqual({ data: { images: { removed: 0 } } })
    expect(await exists(ws)).toBe(false)
    expect(storage.calls).toEqual([`${ws}/images`])
  })
})

describe('adminRevokeInvite', () => {
  it('deletes any workspace’s link, refreshing the invites page', async () => {
    const [a, b] = [await addInvite(f.W), await addInvite(f.OTHER)]
    expect(await adminRevokeInvite(a)).toEqual({ data: undefined })
    expect(await adminRevokeInvite(b)).toEqual({ data: undefined })
    expect([await inviteExists(a), await inviteExists(b)]).toEqual([false, false])
    expect(await adminRevokeInvite(a)).toEqual(GONE)
    expect(h.revalidated).toEqual([['/admin/invites'], ['/admin/invites']])
  })
})

describe('anyone but the site admin', () => {
  it('is told nothing is there, and nothing changes', async () => {
    const ws = await addShared()
    const invite = await addInvite(f.W)
    const everyone: [string | null, string | undefined][] = [
      [f.U.owner, SITE],
      [f.U.admin, SITE],
      [SITE, undefined],
      [SITE, ''],
    ]
    for (const [who, adminId] of everyone) {
      h.userId = who
      if (adminId === undefined) vi.unstubAllEnvs()
      else vi.stubEnv('ADMIN_USER_ID', adminId)
      expect(await setUserApproved(WAITING, true)).toEqual(GONE)
      expect(await adminRevokeInvite(invite)).toEqual(GONE)
    }
    h.userId = null
    vi.stubEnv('ADMIN_USER_ID', SITE)
    expect(await setUserApproved(WAITING, true)).toEqual({ error: 'Please sign in again.' })
    expect(await deleteWorkspace(ws)).toEqual({ error: 'Please sign in again.' })
    expect(await adminRevokeInvite(invite)).toEqual({ error: 'Please sign in again.' })
    expect([await approved(WAITING), await exists(ws), await inviteExists(invite)]).toEqual([false, true, true])
    expect(storage.calls).toEqual([])
    expect(h.revalidated).toEqual([])
  })
})
