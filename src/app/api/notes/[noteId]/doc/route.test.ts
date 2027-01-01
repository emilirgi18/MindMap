import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Kysely } from 'kysely'
import * as Y from 'yjs'
import type { Database } from '@/server/db'
import { testEngine, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { newId, toDbBool, toDbTime } from '@/server/db/values'

// GET, the stored document for viewers (ADR-008), and who may PUT (note.edit,
// DL-T23), against the SQLite fixtures with the AuthPort stubbed. How a save
// merges is covered through saveWithMerge and the doc store's contract tests.
const WS = newId()
const OPEN = newId()
const RESTRICTED = newId()
const TRASHED = newId()
const EDITABLE = newId()
const STATE = 'AQLHo5PHDwAEAQF0BWhlbGxvAA=='
/** A state the route accepts: a real Yjs update. */
const SAVED = (() => {
  const doc = new Y.Doc()
  doc.getText('t').insert(0, 'hello')
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
})()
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

const { GET, PUT } = await import('./route')

const get = (noteId: string) => GET(new NextRequest(`http://localhost:3000/api/notes/${noteId}/doc`), { params: Promise.resolve({ noteId }) })
const put = (noteId: string, payload: Record<string, unknown>) =>
  PUT(
    new NextRequest(`http://localhost:3000/api/notes/${noteId}/doc`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    }),
    { params: Promise.resolve({ noteId }) },
  )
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
    .values([
      note(OPEN, { state: STATE, version: 4 }),
      note(RESTRICTED, { restricted: true, state: STATE, version: 1 }),
      note(TRASHED, { deleted: true, state: STATE, version: 1 }),
      note(EDITABLE, { state: STATE, version: 2 }),
    ])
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

describe('PUT /api/notes/[noteId]/doc', () => {
  const stored = async (id: string) =>
    db.selectFrom('notes').select(['body', 'yjs_version']).where('id', '=', id).executeTakeFirstOrThrow()

  it('saves for an editor, and for the owner a restricted note', async () => {
    userId = U.editor
    const res = await put(EDITABLE, { state: SAVED, body: 'hello', expectedVersion: 2 })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ version: 3 })
    expect(await stored(EDITABLE)).toEqual({ body: 'hello', yjs_version: 3 })

    userId = U.owner
    expect((await put(RESTRICTED, { state: SAVED, body: 'kept', expectedVersion: 1 })).status).toBe(200)
  })

  it('refuses a viewer, an editor on a restricted note, the trash and a stranger with the same 404, and saves nothing', async () => {
    const cases: [string | null, string][] = [
      [U.viewer, EDITABLE],
      [U.editor, RESTRICTED],
      [U.owner, TRASHED],
      [U.stranger, EDITABLE],
      [U.editor, newId()],
    ]
    const before = await Promise.all([EDITABLE, RESTRICTED, TRASHED].map(stored))
    for (const [who, id] of cases) {
      userId = who
      const res = await put(id, { state: SAVED, body: 'nope', expectedVersion: 9 })
      expect([who, id, res.status, await res.json()]).toEqual([who, id, 404, { error: 'Note not found' }])
    }
    expect(await Promise.all([EDITABLE, RESTRICTED, TRASHED].map(stored))).toEqual(before)
    userId = null
    expect((await put(EDITABLE, { state: SAVED, body: 'nope', expectedVersion: 3 })).status).toBe(401)
  })
})
