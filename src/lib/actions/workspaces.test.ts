import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testProfile, type TestDb } from '@/server/db/testing'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'

// The workspace actions against the SQLite fixtures, with the AuthPort
// stubbed and revalidatePath recorded.
const h = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null, revalidated: [] as unknown[][] }))
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => void h.revalidated.push(args) }))

const { createSharedWorkspace, renameWorkspace } = await import('./workspaces')

let t: TestDb
let f: RepoFixture
const WAITING = testId('ws-actions-waiting')
const nameOf = async (ws: string) => (await t.db.selectFrom('workspaces').select('name').where('id', '=', ws).executeTakeFirstOrThrow()).name

/** Where the action sent the browser: Next's redirect throws, with the address in its digest. */
async function wentTo(run: Promise<unknown>): Promise<string> {
  const err = (await run.then(
    (value) => {
      throw new Error(`expected a redirect, got ${JSON.stringify(value)}`)
    },
    (e: unknown) => e,
  )) as { digest?: string }
  const url = /;(\/[^;]+);/.exec(err.digest ?? '')?.[1]
  if (!url) throw err
  return url
}

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'ws-actions')
  await t.db.insertInto('profiles').values(testProfile(WAITING, false)).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = f.U.editor
  h.revalidated.length = 0
})

describe('createSharedWorkspace', () => {
  it('makes a shared workspace owned by the user, and goes to it', async () => {
    const url = await wentTo(createSharedWorkspace('  Guild  '))
    const id = /^\/workspace\/([0-9a-f-]{36})$/.exec(url)![1]
    expect(await t.db.selectFrom('workspaces').select(['name', 'type', 'owner_id']).where('id', '=', id).executeTakeFirstOrThrow()).toEqual({
      name: 'Guild',
      type: 'shared',
      owner_id: f.U.editor,
    })
    expect(await t.db.selectFrom('workspace_members').select(['user_id', 'role']).where('workspace_id', '=', id).execute()).toEqual([
      { user_id: f.U.editor, role: 'owner' },
    ])
  })

  it('answers why it can’t, and makes nothing: a bad name, a waiting user, signed out', async () => {
    const before = (await t.db.selectFrom('workspaces').select('id').execute()).length
    for (const name of ['', '   ', 'x'.repeat(81), 12]) {
      expect(await createSharedWorkspace(name)).toEqual({ error: 'A workspace needs a name of up to 80 characters.' })
    }
    h.userId = WAITING
    expect(await createSharedWorkspace('Early')).toEqual({ error: "You don't have permission to do that." })
    h.userId = null
    expect(await createSharedWorkspace('Nobody')).toEqual({ error: 'Please sign in again.' })
    expect((await t.db.selectFrom('workspaces').select('id').execute()).length).toBe(before)
  })
})

describe('renameWorkspace', () => {
  it('renames for the owner and refreshes the workspace', async () => {
    h.userId = f.U.owner
    expect(await renameWorkspace(f.W, 'Renamed')).toEqual({ data: undefined })
    expect(await nameOf(f.W)).toBe('Renamed')
    expect(h.revalidated).toEqual([[`/workspace/${f.W}`, 'layout']])
  })

  it('refuses other roles, a stranger, and a bad name', async () => {
    h.userId = f.U.admin
    expect(await renameWorkspace(f.W, 'Admin’s')).toEqual({ error: "You don't have permission to do that." })
    h.userId = f.U.editor
    expect(await renameWorkspace(f.OTHER, 'Not mine')).toEqual({ error: "That item doesn't exist or was removed." })
    h.userId = f.U.owner
    expect(await renameWorkspace(f.W, '')).toEqual({ error: 'A workspace needs a name of up to 80 characters.' })
    expect(await nameOf(f.W)).toBe('Renamed')
    expect(h.revalidated).toEqual([])
  })
})
