import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { testEngine, testId, testMember, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'

// The route against the SQLite fixtures, with Supabase stubbed: who is signed
// in, and what storage answers when asked to sign a path.
const WS = 'c6c70775-f682-4997-812d-e3d9c6a879ad'
const OTHER_WS = '11111111-2222-4333-8444-555555555555'
const FILE = 'ac68921a-91ac-40f0-83b0-fac6432b0837.png'
const U = { member: testId('u-member'), outsider: testId('u-outsider'), unapproved: testId('u-unapproved'), unknown: testId('u-unknown') }

let t: TestDb
let db: Kysely<Database>
let userId: string | null
let signing: { signedUrl: string } | Error
const signCalls: { bucket: string; path: string; seconds: number }[] = []

vi.mock('@/server/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/server/db')>()),
  getDb: () => db,
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getClaims: async () => ({ data: userId ? { claims: { sub: userId } } : null, error: null }) },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, seconds: number) => {
          signCalls.push({ bucket, path, seconds })
          return signing instanceof Error ? { data: null, error: signing } : { data: signing, error: null }
        },
      }),
    },
  }),
}))

const { GET } = await import('./route')

const get = (workspaceId: string, file: string) =>
  GET(new NextRequest(`http://localhost:3000/api/images/${workspaceId}/${file}`), {
    params: Promise.resolve({ workspaceId, file }),
  })

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  db = t.db
  await db
    .insertInto('profiles')
    .values([
      testProfile(U.member, true),
      testProfile(U.outsider, true),
      testProfile(U.unapproved, false),
    ])
    .execute()
  await db.insertInto('workspaces').values([testWorkspace(WS, U.member), testWorkspace(OTHER_WS, U.outsider)]).execute()
  await db
    .insertInto('workspace_members')
    .values([
      testMember(WS, U.member, 'editor'),
      testMember(WS, U.unapproved, 'editor'),
      testMember(OTHER_WS, U.outsider, 'owner'),
    ])
    .execute()
})

afterAll(async () => {
  await t.close()
})

beforeEach(() => {
  userId = U.member
  signing = { signedUrl: `https://abcdefgh.supabase.co/storage/v1/object/sign/workspaces/${WS}/images/${FILE}?token=t` }
  signCalls.length = 0
})

describe('GET /api/images/[workspaceId]/[file]', () => {
  it('redirects a member to a one-hour signed URL, cached privately', async () => {
    const res = await get(WS, FILE)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe((signing as { signedUrl: string }).signedUrl)
    expect(res.headers.get('cache-control')).toBe('private, max-age=3300')
    expect(signCalls).toEqual([{ bucket: 'workspaces', path: `${WS}/images/${FILE}`, seconds: 3600 }])
  })

  it('answers 401 when signed out, without signing anything', async () => {
    userId = null
    const res = await get(WS, FILE)
    expect(res.status).toBe(401)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(signCalls).toEqual([])
  })

  it.each([
    ['a member of another workspace', U.outsider],
    ['an unapproved member', U.unapproved],
    ['a user without a profile', U.unknown],
  ])('answers 404 to %s, without signing anything', async (_label, who) => {
    userId = who
    const res = await get(WS, FILE)
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(signCalls).toEqual([])
  })

  it.each([
    ['a workspace id that is not a uuid', 'w1', FILE],
    ['a file name that is not a uuid', WS, 'photo.png'],
    ['a path in the file name', WS, `..%2F${FILE}`],
    ['no extension', WS, FILE.replace('.png', '')],
  ])('answers 404 to %s before reading the session', async (_label, workspaceId, file) => {
    userId = null
    expect((await get(workspaceId, file)).status).toBe(404)
    expect(signCalls).toEqual([])
  })

  it('answers 404 when storage cannot sign the path (a missing object, storage down)', async () => {
    signing = new Error('Object not found')
    const res = await get(WS, FILE)
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
