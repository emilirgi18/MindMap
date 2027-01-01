import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { testEngine, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { newId, toDbBool, toDbTime } from '@/server/db/values'

// GET, the stored document for viewers (ADR-008), against the SQLite
// fixtures with the AuthPort stubbed. PUT is covered through saveWithMerge
// and the doc store's contract tests.
const WS = newId()
const OPEN = newId()
const RESTRICTED = newId()
const TRASHED = newId()
const U = { owner: testId('doc-owner'), viewer: testId('doc-viewer'), editor: testId('doc-editor'), stranger: testId('doc-stranger') }

let t: TestDb
let db: Kysely<Database>
let userId: string | null

vi.mock('@/server/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/db')>()),
  getDb: () => db,
}))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (userId ? { id: userId, email: `${userId}@example.test`, name: null, approved: true } : null),
}))

const { GET } = await import('./route')

const get = (noteId: string) => GET(new NextRequest(`http://localhost:3000/api/notes/${noteId}/doc`), { params: Promise.resolve({ noteId }) })
const note = (id: string, extra: { restricted?: boolean; deleted?: boolean; state?: string | null; version?: number } = {}) => ({
  id,
  workspace_id: WS,
  user_id: U.owner,
  title: 'N',
  body: '',
  restricted: toDbBool(extra.restricted ?? false),
  yjs_state: extra.state ?? null,
  yjs_version: extra.version ?? 0,
  folder_id: null,
  deleted_at: extra.deleted ? toDbTime(new Date('2026-12-01T00:00:00Z')) : null,
  created_at: toDbTime(),
  updated_at: toDbTime(),
})

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  db = t.db
  await db.insertInto('profiles').values(Object.values(U).map((id) => testProfile(id, true))).execute()
  await db.insertInto('workspaces').values(testWorkspace(WS, U.owner)).execute()
  await db
    .insertInto('workspace_members')
    .values([testMember(WS, U.owner, 'owner'), testMember(WS, U.viewer, 'viewer'), testMember(WS, U.editor, 'editor')])
    .execute()
  await db
    .insertInto('notes')
    .values([note(OPEN, { state: 'AQLHo5PHDwAEAQF0BWhlbGxvAA==', version: 4 }), note(RESTRICTED, { restricted: true }), note(TRASHED, { deleted: true })])
    .execute()
})

afterAll(async () => {
  await t.close()
})

beforeEach(() => {
  userId = U.viewer
})

describe('GET /api/notes/[noteId]/doc', () => {
  it('answers the stored document to anyone who can see the note, a viewer too, never cached', async () => {
    for (const who of [U.viewer, U.editor, U.owner]) {
      userId = who
      const res = await get(OPEN)
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('no-store')
      expect(await res.json()).toEqual({ state: 'AQLHo5PHDwAEAQF0BWhlbGxvAA==', version: 4 })
    }
  })

  it('gives a restricted note to its owner only among these, and the trash to nobody', async () => {
    userId = U.owner
    expect((await get(RESTRICTED)).status).toBe(200)
    for (const who of [U.viewer, U.editor]) {
      userId = who
      expect((await get(RESTRICTED)).status).toBe(404)
    }
    userId = U.owner
    expect((await get(TRASHED)).status).toBe(404)
  })

  it('answers 404 to a stranger, an unknown note and a bad id, and 401 signed out', async () => {
    userId = U.stranger
    expect((await get(OPEN)).status).toBe(404)
    userId = U.viewer
    expect((await get(newId())).status).toBe(404)
    expect((await get('nope')).status).toBe(404)
    userId = null
    expect((await get(OPEN)).status).toBe(401)
  })
})
