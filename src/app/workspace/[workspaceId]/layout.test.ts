import { beforeEach, describe, expect, it, vi } from 'vitest'

// The workspace layout is where unapproved users are sent to /pending (the
// proxy doesn't check approval). Supabase is stubbed per table; redirect()
// throws, as the real one does.
type Profile = { id: string; full_name: string | null; email: string; approved: boolean }
let user: { id: string } | null
let profile: Profile | null
let memberships: unknown[]

function result(table: string) {
  if (table === 'profiles') return { data: profile }
  if (table === 'workspace_members') return { data: memberships }
  return { data: [] }
}

// Any query-builder call returns the builder; awaiting it gives the table's rows.
function query(table: string) {
  const builder: object = new Proxy(
    {},
    {
      get: (_target, prop) =>
        prop === 'then'
          ? (resolve: (v: unknown) => void, reject: (e: unknown) => void) => Promise.resolve(result(table)).then(resolve, reject)
          : () => builder,
    },
  )
  return builder
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user } }) },
    from: (table: string) => query(table),
  }),
}))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`)
  },
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock('@/components/shell/WorkspaceShell', () => ({ WorkspaceShell: () => null }))
vi.mock('@/components/shell/WorkspaceSidebar', () => ({ WorkspaceSidebar: () => null }))
vi.mock('@/components/shell/WorkspacePalette', () => ({ WorkspacePalette: () => null }))

const { default: WorkspaceLayout } = await import('./layout')

const render = () => WorkspaceLayout({ children: null, params: Promise.resolve({ workspaceId: 'w1' }) })

beforeEach(() => {
  user = { id: 'u1' }
  profile = { id: 'u1', full_name: 'Test', email: 'test@example.test', approved: true }
  memberships = [{ role: 'owner', workspaces: { id: 'w1', name: 'Test', type: 'personal', owner_id: 'u1' } }]
})

describe('workspace layout guards', () => {
  it('renders for an approved member', async () => {
    await expect(render()).resolves.toBeTruthy()
  })

  it('sends an unapproved user to /pending, even one who is still a member', async () => {
    profile = { ...profile!, approved: false }
    await expect(render()).rejects.toThrow('redirect:/pending')
  })

  it('sends a user with no profile row to /pending', async () => {
    profile = null
    await expect(render()).rejects.toThrow('redirect:/pending')
  })

  it('sends signed-out visitors to /login', async () => {
    user = null
    await expect(render()).rejects.toThrow('redirect:/login')
  })

  it('sends an approved non-member home', async () => {
    memberships = []
    await expect(render()).rejects.toThrow('redirect:/')
  })
})
