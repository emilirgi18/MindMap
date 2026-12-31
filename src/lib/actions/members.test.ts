import { beforeEach, describe, expect, it, vi } from 'vitest'

// changeMember runs against an in-memory stand-in for Supabase. Row-level
// security is modelled only as `refused`: a refused update or delete matches no
// rows and returns none, as PostgREST does.

type Row = { workspace_id: string; user_id: string; role: string }
type Query = { action?: 'update' | 'delete'; patch?: Partial<Row>; filters: [string, unknown][] }

let members: Row[]
let queries: Query[]
let refused: boolean

function run(q: Query) {
  const hit = refused ? [] : members.filter((r) => q.filters.every(([c, v]) => r[c as keyof Row] === v))
  if (q.action === 'update') hit.forEach((r) => Object.assign(r, q.patch))
  if (q.action === 'delete') members = members.filter((r) => !hit.includes(r))
  return { data: hit.map((r) => ({ user_id: r.user_id })), error: null }
}

vi.mock('next/cache', () => ({ revalidatePath: () => {} }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => {
      const q: Query = { filters: [] }
      queries.push(q)
      const builder = {
        update: (patch: Partial<Row>) => ((q.action = 'update'), (q.patch = patch), builder),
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

const { changeMember } = await import('./members')

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [k, v] of Object.entries(fields)) data.set(k, v)
  return data
}

beforeEach(() => {
  members = [
    { workspace_id: 'ws', user_id: 'owner', role: 'owner' },
    { workspace_id: 'ws', user_id: 'ana', role: 'player' },
    { workspace_id: 'other', user_id: 'ana', role: 'player' },
  ]
  queries = []
  refused = false
})

describe('changeMember', () => {
  it('gives a member a role in this workspace only', async () => {
    expect(await changeMember('ws', {}, form({ intent: 'role', member: 'ana', role: 'dm' }))).toEqual({})
    expect(members.map((m) => `${m.workspace_id}/${m.user_id}=${m.role}`)).toEqual([
      'ws/owner=owner',
      'ws/ana=dm',
      'other/ana=player',
    ])
  })

  it('never gives the owner role, or one it does not know, and asks nothing of the database', async () => {
    for (const role of ['owner', 'superuser', '']) {
      const result = await changeMember('ws', {}, form({ intent: 'role', member: 'ana', role }))
      expect(result.message).toBe('That role can’t be given here')
    }
    expect(queries).toHaveLength(0)
  })

  it('says so when the database refuses a role change', async () => {
    refused = true
    const result = await changeMember('ws', {}, form({ intent: 'role', member: 'ana', role: 'dm' }))
    expect(result.message).toBe('The role could not be changed')
  })

  it('removes a member from this workspace only', async () => {
    expect(await changeMember('ws', {}, form({ intent: 'remove', member: 'ana' }))).toEqual({})
    expect(members.map((m) => `${m.workspace_id}/${m.user_id}`)).toEqual(['ws/owner', 'other/ana'])
  })

  it('says so when the database refuses a removal', async () => {
    refused = true
    const result = await changeMember('ws', {}, form({ intent: 'remove', member: 'ana' }))
    expect(result.message).toBe('The member could not be removed')
    expect(members).toHaveLength(3)
  })

  it('changes nothing without a member or a known intent', async () => {
    expect((await changeMember('ws', {}, form({ intent: 'role', role: 'dm' }))).message).toBe('Nothing was changed')
    expect((await changeMember('ws', {}, form({ intent: 'leave', member: 'ana' }))).message).toBe('Nothing was changed')
    expect(queries).toHaveLength(0)
  })
})
