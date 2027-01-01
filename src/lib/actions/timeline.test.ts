import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, type TestDb } from '@/server/db/testing'
import { newId } from '@/server/db/values'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The timeline actions against the SQLite fixtures, as each role, with the
// AuthPort stubbed and revalidatePath recorded. They replace the timeline
// part of kanban.test.ts.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { addNoteToTimeline, removeNoteFromTimeline, reorderTimeline } = await import('./timeline')

const GONE = { error: "That item doesn't exist or was removed." }

let t: TestDb
let f: RepoFixture
const [A, B, LOOSE, SECRET, ELSEWHERE] = [newId(), newId(), newId(), newId(), newId()]
const at = async (id: string) => {
  const p = (await f.note(id)).timeline_position
  return p === null ? null : Number(p)
}

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'timeline-actions')
  await f.addNote({ id: A, timelinePosition: 0 })
  await f.addNote({ id: B, timelinePosition: 1000 })
  await f.addNote({ id: LOOSE })
  await f.addNote({ id: SECRET, restricted: true, timelinePosition: 2000 })
  await f.addNote({ id: ELSEWHERE, workspaceId: f.OTHER, timelinePosition: 0 })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('timeline actions', () => {
  it('add a note at the end, hidden ones counted, and take it off, leaving the page as it is', async () => {
    expect(await addNoteToTimeline(LOOSE, f.W)).toEqual({ data: undefined })
    expect(await at(LOOSE)).toBe(3000)
    expect(await addNoteToTimeline(LOOSE, f.W)).toEqual({ data: undefined })
    expect(await at(LOOSE)).toBe(3000)
    expect(await removeNoteFromTimeline(LOOSE, f.W)).toEqual({ data: undefined })
    expect(await removeNoteFromTimeline(LOOSE, f.W)).toEqual({ data: undefined })
    expect(await at(LOOSE)).toBeNull()
    expect(h.revalidated).toEqual([])
  })

  it('reorder the listed notes, numbered by the server, leaving the rest where they are', async () => {
    expect(await reorderTimeline(f.W, [B, A])).toEqual({ data: undefined })
    expect([await at(B), await at(A), await at(SECRET), await at(ELSEWHERE)]).toEqual([0, 1000, 2000, 0])
    expect(h.revalidated).toEqual([[`/workspace/${f.W}`, 'layout']])
  })

  it('fail whole for another workspace’s note, one off the timeline, or a restricted one for an editor', async () => {
    expect(await reorderTimeline(f.W, [A, ELSEWHERE])).toEqual(GONE)
    expect(await reorderTimeline(f.W, [A, LOOSE])).toEqual(GONE)
    expect(await reorderTimeline(f.W, [A, SECRET])).toEqual(GONE)
    expect(await addNoteToTimeline(ELSEWHERE, f.W)).toEqual(GONE)
    expect(await removeNoteFromTimeline(SECRET, f.W)).toEqual(GONE)
    expect([await at(A), await at(LOOSE), await at(SECRET), await at(ELSEWHERE)]).toEqual([1000, null, 2000, 0])
    expect(h.revalidated).toEqual([])
  })

  it('refuse viewers and signed-out visitors', async () => {
    h.userId = f.U.viewer
    const refused = { error: "You don't have permission to do that." }
    expect(await addNoteToTimeline(LOOSE, f.W)).toEqual(refused)
    expect(await removeNoteFromTimeline(A, f.W)).toEqual(refused)
    expect(await reorderTimeline(f.W, [A, B])).toEqual(refused)
    h.userId = null
    expect(await reorderTimeline(f.W, [A, B])).toEqual({ error: 'Please sign in again.' })
    expect([await at(A), await at(B)]).toEqual([1000, 0])
  })
})
