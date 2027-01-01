import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The tag action against the SQLite fixtures, with the AuthPort stubbed.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { changeNoteTags } = await import('./tags')

let t: TestDb
let f: RepoFixture
const NOTE = newId()
const SECRET = newId()

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'tag-actions')
  await f.addNote({ id: NOTE })
  await f.addNote({ id: SECRET, restricted: true })
  await f.addTags(NOTE, ['old'])
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('changeNoteTags', () => {
  it('adds and removes in one go, merging, and answers the note’s tags, leaving the page as it is', async () => {
    expect(await changeNoteTags(NOTE, f.W, { add: ['Work', ' home ', 'work'] })).toEqual({ data: ['home', 'old', 'work'] })
    expect(await changeNoteTags(NOTE, f.W, { add: ['later'], remove: ['home', 'never-there'] })).toEqual({ data: ['later', 'old', 'work'] })
    expect(await changeNoteTags(NOTE, f.W, {})).toEqual({ data: ['later', 'old', 'work'] })
    expect(h.revalidated).toEqual([])
  })

  it('refuses anything but lists of tags', async () => {
    for (const changes of ['work', ['work'], null, undefined, { add: 'work' }, { remove: { a: 1 } }]) {
      expect(await changeNoteTags(NOTE, f.W, changes)).toEqual({ error: 'Expected tags to add and remove.' })
    }
    expect(await changeNoteTags(NOTE, f.W, { add: [5] })).toEqual({ error: 'A tag is 1 to 100 characters.' })
  })

  it('refuses a viewer, and a restricted note for an editor', async () => {
    expect(await changeNoteTags(SECRET, f.W, { add: ['x'] })).toEqual({ error: "That item doesn't exist or was removed." })
    h.userId = f.U.viewer
    expect(await changeNoteTags(NOTE, f.W, { add: ['x'] })).toEqual({ error: "You don't have permission to do that." })
    h.userId = f.U.owner
    expect(await changeNoteTags(SECRET, f.W, { add: ['x'] })).toEqual({ data: ['x'] })
  })
})
