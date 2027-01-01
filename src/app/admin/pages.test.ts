import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testProfile, type TestDb } from '@/server/db/testing'
import { toDbTime } from '@/server/db/values'
import * as invites from '@/server/repos/invites'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { outcome, propsOf, rendered } from '@/server/services/testing/pages'

// The site admin's layout and pages (DL-T23) against the SQLite fixtures,
// with the AuthPort stubbed and the tables mocked: only ADMIN_USER_ID gets
// in, each page reads through openSite, and the rows are what the tables take.
const h = vi.hoisted(() => {
  const stub = (name: string) => Object.assign(() => null, { displayName: name })
  return {
    db: undefined as unknown,
    userId: null as string | null,
    ui: {
      AdminShell: stub('AdminShell'),
      AdminHeader: stub('AdminHeader'),
      UsersTable: stub('UsersTable'),
      WorkspacesTable: stub('WorkspacesTable'),
      InvitesTable: stub('InvitesTable'),
    },
  }
})
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('@/components/admin/AdminShell', () => ({ AdminShell: h.ui.AdminShell }))
vi.mock('@/components/admin/AdminHeader', () => ({ AdminHeader: h.ui.AdminHeader }))
vi.mock('@/components/admin/UsersTable', () => ({ UsersTable: h.ui.UsersTable }))
vi.mock('@/components/admin/WorkspacesTable', () => ({ WorkspacesTable: h.ui.WorkspacesTable }))
vi.mock('@/components/admin/InvitesTable', () => ({ InvitesTable: h.ui.InvitesTable }))

const { default: AdminLayout } = await import('./layout')
const { default: UsersPage } = await import('./users/page')
const { default: WorkspacesPage } = await import('./workspaces/page')
const { default: InvitesPage } = await import('./invites/page')

let t: TestDb
let f: RepoFixture
const SITE = testId('admin-site')
const WAITING = testId('admin-waiting')

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'admin')
  await t.db.insertInto('profiles').values([testProfile(SITE, true), testProfile(WAITING, false)]).execute()
  await t.db.updateTable('profiles').set({ full_name: 'Site Admin' }).where('id', '=', SITE).execute()
  await t.db.updateTable('workspaces').set({ name: 'Zeta team' }).where('id', '=', f.W).execute()
  await f.addNote({ id: testId('admin-note'), title: 'A note' })
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  vi.stubEnv('ADMIN_USER_ID', SITE)
  h.userId = SITE
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('the site admin', () => {
  const pages: [string, () => Promise<unknown>][] = [
    ['users', () => UsersPage()],
    ['workspaces', () => WorkspacesPage()],
    ['invites', () => InvitesPage()],
  ]

  it('opens the layout for ADMIN_USER_ID alone, and sends everyone else home', async () => {
    const shell = propsOf(await rendered(AdminLayout({ children: 'page' })), h.ui.AdminShell)
    expect(shell).toEqual({ profile: { id: SITE, full_name: 'Site Admin', email: `${SITE}@example.test` }, children: 'page' })
    for (const who of [f.U.owner, WAITING, null]) {
      h.userId = who
      expect(await outcome(AdminLayout({ children: 'page' }))).toEqual({ redirect: '/' })
    }
    vi.stubEnv('ADMIN_USER_ID', '')
    h.userId = SITE
    expect(await outcome(AdminLayout({ children: 'page' }))).toEqual({ redirect: '/' })
  })

  it.each(pages)('%s: 404 for anyone but the site admin, sign-in for nobody', async (_name, page) => {
    h.userId = f.U.owner
    expect(await outcome(page())).toEqual({ notFound: true })
    h.userId = null
    expect(await outcome(page())).toEqual({ redirect: '/login' })
    h.userId = SITE
    expect(await outcome(page())).not.toEqual({ notFound: true })
  })

  it('lists the users, with who is waiting and which row is the admin’s own', async () => {
    const rows = propsOf(await rendered(UsersPage()), h.ui.UsersTable).rows as { id: string; approved: boolean; you: boolean; email: string }[]
    const byId = new Map(rows.map((r) => [r.id, r]))
    expect(rows).toHaveLength(6)
    expect(byId.get(SITE)).toMatchObject({ approved: true, you: true, email: `${SITE}@example.test` })
    expect(byId.get(WAITING)).toMatchObject({ approved: false, you: false })
    expect(rows.filter((r) => r.you)).toHaveLength(1)
  })

  it('lists the shared workspaces with their owner and counts', async () => {
    const rows = propsOf(await rendered(WorkspacesPage()), h.ui.WorkspacesTable).rows as Record<string, unknown>[]
    expect(rows.find((r) => r.id === f.W)).toMatchObject({ name: 'Zeta team', ownerEmail: `${f.U.owner}@example.test`, members: 4, notes: 1 })
    expect(rows.map((r) => r.id).sort()).toEqual([f.W, f.OTHER].sort())
  })

  it('lists the invites, open, used or expired', async () => {
    const open = await f.write(f.U.owner, (w) => invites.create(w, 'editor'))
    const used = await f.write(f.U.owner, (w) => invites.create(w, 'viewer'))
    const old = await f.write(f.U.owner, (w) => invites.create(w, 'viewer', new Date('2026-01-01T00:00:00Z')))
    await t.db.updateTable('invites').set({ used_at: toDbTime() }).where('id', '=', used.id).execute()
    const rows = propsOf(await rendered(InvitesPage()), h.ui.InvitesTable).rows as { id: string; status: string; workspace: string; byEmail: string }[]
    const status = new Map(rows.map((r) => [r.id, r.status]))
    expect([status.get(open.id), status.get(used.id), status.get(old.id)]).toEqual(['open', 'used', 'expired'])
    expect(rows.find((r) => r.id === open.id)).toMatchObject({ workspace: 'Zeta team', byEmail: `${f.U.owner}@example.test` })
  })
})
