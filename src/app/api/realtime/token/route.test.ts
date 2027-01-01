import { createHmac } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { testEngine, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { newId, toDbBool, toDbTime } from '@/server/db/values'

// The route against the SQLite fixtures, with the AuthPort stubbed.
const SECRET = 'a-jwt-secret-that-is-only-for-these-tests'
const WS = newId()
const NOTE = newId()
const U = { editor: testId('tok-editor'), viewer: testId('tok-viewer'), stranger: testId('tok-stranger') }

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

const get = (query: string) => GET(new NextRequest(`http://localhost:3000/api/realtime/token${query}`))
const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  db = t.db
  await db.insertInto('profiles').values([testProfile(U.editor, true), testProfile(U.viewer, true), testProfile(U.stranger, true)]).execute()
  await db.insertInto('workspaces').values(testWorkspace(WS, U.editor)).execute()
  await db.insertInto('workspace_members').values([testMember(WS, U.editor, 'owner'), testMember(WS, U.viewer, 'viewer')]).execute()
  await db
    .insertInto('notes')
    .values({ id: NOTE, workspace_id: WS, user_id: U.editor, title: 'N', body: '', restricted: toDbBool(false), yjs_state: null, folder_id: null, created_at: toDbTime(), updated_at: toDbTime() })
    .execute()
})

afterAll(async () => {
  await t.close()
})

beforeEach(() => {
  userId = U.editor
  vi.stubEnv('SUPABASE_JWT_SECRET', SECRET)
})

describe('GET /api/realtime/token', () => {
  it('answers a signed token for the notes, never cached', async () => {
    const res = await get(`?notes=${NOTE}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const { token, expiresAt } = (await res.json()) as { token: string; expiresAt: number }
    const [h, p, s] = token.split('.')
    expect(s).toBe(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url'))
    expect(claims(token)).toMatchObject({ sub: U.editor, role: 'authenticated', collab: { read: [`collab:${NOTE}`], write: [`collab:${NOTE}`] } })
    expect(expiresAt).toBe(claims(token).exp * 1000)
  })

  it('gives a viewer a token that reads but never sends', async () => {
    userId = U.viewer
    const { token } = (await (await get(`?notes=${NOTE}`)).json()) as { token: string }
    expect(claims(token).collab).toEqual({ read: [`collab:${NOTE}`], write: [] })
  })

  it('answers 401 signed out, 404 for notes the user can’t see, 400 for a bad list', async () => {
    userId = null
    expect((await get(`?notes=${NOTE}`)).status).toBe(401)
    userId = U.stranger
    const hidden = await get(`?notes=${NOTE}`)
    expect(hidden.status).toBe(404)
    expect(hidden.headers.get('cache-control')).toBe('no-store')
    userId = U.editor
    expect((await get('')).status).toBe(400)
    expect((await get(`?notes=${Array(6).fill(NOTE).join(',')}`)).status).toBe(400)
    expect((await get('?notes=nope')).status).toBe(404)
  })

  it('answers 500 without the secret, logged by name only', async () => {
    vi.stubEnv('SUPABASE_JWT_SECRET', '')
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await get(`?notes=${NOTE}`)
    expect(res.status).toBe(500)
    expect(String(logged.mock.calls[0][0])).toMatch(/^\[realtime\] unexpected RealtimeConfigError/)
    logged.mockRestore()
  })
})
