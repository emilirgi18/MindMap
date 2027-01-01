import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The link actions against the SQLite fixtures, with the AuthPort stubbed.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { addLink, removeLink } = await import('./links')

let t: TestDb
let f: RepoFixture
const A = newId()
const B = newId()
const SECRET = newId()
const ELSEWHERE = newId()
const linksFrom = async (id: string) => (await t.db.selectFrom('note_links').select('target_id').where('source_id', '=', id).execute()).map((r) => r.target_id)

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'link-actions')
  await f.addNote({ id: A })
  await f.addNote({ id: B })
  await f.addNote({ id: SECRET, restricted: true })
  await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('link actions', () => {
  it('add a link once and remove it once, leaving the page as it is', async () => {
    expect(await addLink(A, f.W, B)).toEqual({ data: undefined })
    expect(await addLink(A, f.W, B)).toEqual({ data: undefined })
    expect(await linksFrom(A)).toEqual([B])
    expect(await linksFrom(B)).toEqual([])
    expect(await removeLink(A, f.W, B)).toEqual({ data: undefined })
    expect(await removeLink(A, f.W, B)).toEqual({ data: undefined })
    expect(await linksFrom(A)).toEqual([])
    expect(h.revalidated).toEqual([])
  })

  it('refuse a note the user can’t see at either end, and a viewer', async () => {
    const gone = { error: "That item doesn't exist or was removed." }
    expect(await addLink(A, f.W, SECRET)).toEqual(gone)
    expect(await addLink(SECRET, f.W, A)).toEqual(gone)
    expect(await addLink(A, f.W, ELSEWHERE)).toEqual(gone)
    expect(await addLink(A, f.W, 'nope')).toEqual(gone)
    h.userId = f.U.viewer
    expect(await addLink(A, f.W, B)).toEqual({ error: "You don't have permission to do that." })
    expect(await removeLink(A, f.W, B)).toEqual({ error: "You don't have permission to do that." })
    expect(await linksFrom(A)).toEqual([])
  })
})
