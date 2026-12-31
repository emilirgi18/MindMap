import { beforeEach, describe, expect, it, vi } from 'vitest'

// The site-admin actions run against an in-memory stand-in for the service-role
// client, which skips row-level security: the actions' own checks are all there is.

type Row = Record<string, unknown>
type Query = { table: string; action?: 'update' | 'delete'; patch?: Row; filters: [string, unknown][] }

let tables: Record<string, Row[]>
let queries: Query[]
let user: { id: string } | null

function run(q: Query) {
  const hit = (tables[q.table] ?? []).filter((r) => q.filters.every(([c, v]) => r[c] === v))
  if (q.action === 'update') hit.forEach((r) => Object.assign(r, q.patch))
  if (q.action === 'delete') tables[q.table] = tables[q.table].filter((r) => !hit.includes(r))
  return { data: hit.map((r) => ({ id: r.id })), error: null }
}

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user } }) } }),
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ data: [], error: null }) }) },
    from: (table: string) => {
      const q: Query = { table, filters: [] }
      queries.push(q)
      const builder = {
        update: (patch: Row) => ((q.action = 'update'), (q.patch = patch), builder),
        delete: () => ((q.action = 'delete'), builder),
        eq: (column: string, value: unknown) => (q.filters.push([column, value]), builder),
        select: () => builder,
        then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
          Promise.resolve().then(() => run(q)).then(resolve, reject),
      }
      return builder
    },
  }),
}))

const { setUserApproved, deleteWorkspace, adminRevokeInvite } = await import('./admin')

/** A shared workspace's id: a UUID, as the image cleanup after a delete expects. */
const SHARED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

beforeEach(() => {
  vi.stubEnv('ADMIN_USER_ID', 'site-admin')
  user = { id: 'site-admin' }
  queries = []
  tables = {
    profiles: [
      { id: 'site-admin', approved: true },
      { id: 'ana', approved: false },
    ],
    workspaces: [
      { id: SHARED, type: 'campaign' },
      { id: 'mine', type: 'personal' },
    ],
    invites: [{ id: 'link' }],
  }
})

describe('site-admin actions', () => {
  it('refuse anyone but the site admin, and touch nothing', async () => {
    for (const caller of [null, { id: 'ana' }]) {
      user = caller
      expect(await setUserApproved('ana', true)).toEqual({ error: 'Forbidden' })
      expect(await deleteWorkspace(SHARED)).toEqual({ error: 'Forbidden' })
      expect(await adminRevokeInvite('link')).toEqual({ error: 'Forbidden' })
    }
    vi.stubEnv('ADMIN_USER_ID', '')
    user = { id: 'site-admin' }
    expect(await setUserApproved('ana', true)).toEqual({ error: 'Forbidden' })
    expect(queries).toHaveLength(0)
  })

  it('approve someone, and take access back', async () => {
    expect(await setUserApproved('ana', true)).toEqual({})
    expect(tables.profiles[1].approved).toBe(true)
    expect(await setUserApproved('ana', false)).toEqual({})
    expect(tables.profiles[1].approved).toBe(false)
  })

  it('never take the site admin’s own access away', async () => {
    expect((await setUserApproved('site-admin', false)).error).toBeTruthy()
    expect(tables.profiles[0].approved).toBe(true)
    expect(queries).toHaveLength(0)
  })

  it('delete a shared workspace, never a personal one', async () => {
    expect(await deleteWorkspace('mine')).toEqual({ error: 'Not found' })
    expect(await deleteWorkspace(SHARED)).toEqual({ images: { removed: 0 } })
    expect(tables.workspaces.map((w) => w.id)).toEqual(['mine'])
  })

  it('revoke an invite link, and say when there was none', async () => {
    expect(await adminRevokeInvite('link')).toEqual({})
    expect(await adminRevokeInvite('link')).toEqual({ error: 'Not found' })
  })
})
