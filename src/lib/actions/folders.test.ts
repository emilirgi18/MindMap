import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The folder actions against the SQLite fixtures, as each role, with the
// AuthPort stubbed and revalidatePath recorded (it needs a request).
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { createFolder, createSubfolder, deleteFolder, renameFolder, setFolderParent } = await import('./folders')

const REFUSED = { error: "You don't have permission to do that." }
const GONE = { error: "That item doesn't exist or was removed." }

let t: TestDb
let f: RepoFixture
const TOP = newId()
const CHILD = newId()
const refreshedWorkspace = (times = 1) => expect(h.revalidated).toEqual(Array(times).fill([`/workspace/${f.W}`, 'layout']))

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'folder-actions')
  await f.addFolder({ id: TOP, name: 'Top' })
  await f.addFolder({ id: CHILD, name: 'Child', parentId: TOP })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('folder actions', () => {
  it('make a folder at the top and one inside another, answering their ids', async () => {
    const top = (await createFolder(f.W)).data!
    expect(await f.folder(top)).toMatchObject({ name: 'New folder', parent_id: null, workspace_id: f.W })
    const inner = (await createSubfolder(TOP, f.W)).data!
    expect((await f.folder(inner)).parent_id).toBe(TOP)
    refreshedWorkspace(2)
  })

  it('rename a folder, and refuse a name that is empty or too long', async () => {
    expect(await renameFolder(TOP, f.W, 'Renamed')).toEqual({ data: undefined })
    expect((await f.folder(TOP)).name).toBe('Renamed')
    for (const name of ['', '   ', 'x'.repeat(81), 3]) {
      expect(await renameFolder(TOP, f.W, name)).toEqual({ error: 'A folder name is 1 to 80 characters.' })
    }
    refreshedWorkspace(1)
  })

  it('move a folder to the top and back, but never inside itself or a folder inside it', async () => {
    expect(await setFolderParent(TOP, f.W, CHILD)).toEqual({ error: 'A folder can’t go inside itself or a folder inside it.' })
    expect(await setFolderParent(TOP, f.W, TOP)).toEqual({ error: 'A folder can’t go inside itself or a folder inside it.' })
    expect(await setFolderParent(CHILD, f.W, null)).toEqual({ data: undefined })
    expect((await f.folder(CHILD)).parent_id).toBeNull()
    expect(await setFolderParent(CHILD, f.W, TOP)).toEqual({ data: undefined })
    expect((await f.folder(CHILD)).parent_id).toBe(TOP)
    refreshedWorkspace(2)
  })

  it('put a folder in the trash once, leaving what is in it', async () => {
    const id = newId()
    const inside = newId()
    await f.addFolder({ id })
    await f.addFolder({ id: inside, parentId: id })
    expect(await deleteFolder(id, f.W)).toEqual({ data: undefined })
    expect((await f.folder(id)).deleted_at).not.toBeNull()
    expect((await f.folder(inside)).deleted_at).toBeNull()
    expect(await deleteFolder(id, f.W)).toEqual(GONE)
    refreshedWorkspace(1)
  })

  it('refuse a viewer, another workspace and bad ids, changing nothing', async () => {
    const count = (await t.db.selectFrom('folders').select('id').execute()).length
    expect(await createFolder(f.OTHER)).toEqual(GONE)
    expect(await createSubfolder(newId(), f.W)).toEqual(GONE)
    expect(await createSubfolder(12, f.W)).toEqual(GONE)
    expect(await renameFolder(newId(), f.W, 'Nope')).toEqual(GONE)
    h.userId = f.U.viewer
    expect(await createFolder(f.W)).toEqual(REFUSED)
    expect(await renameFolder(TOP, f.W, 'Nope')).toEqual(REFUSED)
    expect(await setFolderParent(CHILD, f.W, null)).toEqual(REFUSED)
    expect(await deleteFolder(TOP, f.W)).toEqual(REFUSED)
    h.userId = null
    expect(await createFolder(f.W)).toEqual({ error: 'Please sign in again.' })
    expect((await t.db.selectFrom('folders').select('id').execute()).length).toBe(count)
    expect(h.revalidated).toEqual([])
  })
})
