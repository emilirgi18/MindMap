import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { testEngine, testId, testProfile, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbBool, toDbTime } from '@/server/db/values'
import * as invites from '@/server/repos/invites'
import { openWorkspace } from '@/server/repos/scope'
import { repoFixture, type RepoFixture } from '@/server/repos/testing/fixture'
import { elements, outcome, rendered } from '@/server/services/testing/pages'

// The invite page (DL-T23) against the SQLite fixtures, with the AuthPort
// stubbed: it sends the signed-out to sign in and back, lets anyone signed
// in use an open link (an unapproved user included, ADR-002), and says why
// any other link can't be used. redeem's own races are in its contract test.
const h = vi.hoisted(() => {
  const stub = (name: string) => Object.assign(() => null, { displayName: name })
  return { db: undefined as unknown, userId: null as string | null, ui: { AuthLayout: stub('AuthLayout'), ButtonLink: stub('ButtonLink') } }
})
vi.mock('@/server/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/server/db')>()), getDb: () => h.db }))
vi.mock('@/server/auth/currentUser.betterAuth', () => ({
  getCurrentUser: async () => (h.userId ? { id: h.userId, email: `${h.userId}@example.test`, name: null, approved: true } : null),
}))
vi.mock('@emilirgi/ui', () => ({ AuthLayout: h.ui.AuthLayout, ButtonLink: h.ui.ButtonLink }))

const { default: InvitePage } = await import('./page')

let t: TestDb
let f: RepoFixture
const NEWCOMER = testId('invite-page-newcomer')
const OTHER_NEWCOMER = testId('invite-page-newcomer-2')

const visit = (token: string) => InvitePage({ params: Promise.resolve({ token }) })
/** The message an InviteError shows: the one element with a message prop. */
async function refusal(token: string): Promise<string> {
  const tree = await rendered(visit(token))
  const [error] = elements(tree).filter((e) => typeof e.props.message === 'string')
  return error.props.message as string
}
const membership = (userId: string) =>
  t.db.selectFrom('workspace_members').select('role').where('workspace_id', '=', f.W).where('user_id', '=', userId).executeTakeFirst()
const approved = async (userId: string) =>
  fromDbBool((await t.db.selectFrom('profiles').select('approved').where('id', '=', userId).executeTakeFirstOrThrow()).approved)

beforeAll(async () => {
  t = await testEngine('sqlite').open()
  h.db = t.db
  f = await repoFixture(t, 'invite-page')
  await t.db.insertInto('profiles').values([testProfile(NEWCOMER, false), testProfile(OTHER_NEWCOMER, true)]).execute()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(() => {
  h.userId = NEWCOMER
})

describe('the invite page', () => {
  it('sends the signed-out to sign in, and back here after', async () => {
    const { token } = await f.write(f.U.owner, (w) => invites.create(w, 'editor'))
    h.userId = null
    expect(await outcome(visit(token))).toEqual({ redirect: `/login?next=/invite/${token}` })
    // the link is still open
    expect((await invites.listPending(await openWorkspace(t.db, { id: f.U.owner }, f.W))).map((i) => i.token)).toContain(token)
  })

  it('lets an unapproved user in with an open link, approves them, and opens the workspace', async () => {
    const { token } = await f.write(f.U.owner, (w) => invites.create(w, 'viewer'))
    expect(await outcome(visit(token))).toEqual({ redirect: `/workspace/${f.W}` })
    expect([await membership(NEWCOMER), await approved(NEWCOMER)]).toEqual([{ role: 'viewer' }, true])
    // Each link lets one person in.
    h.userId = OTHER_NEWCOMER
    expect(await refusal(token)).toMatch(/^Someone has already used it/)
    expect(await membership(OTHER_NEWCOMER)).toBeUndefined()
  })

  it('says why a link can’t be used: expired, revoked, a personal workspace’s, or not a link at all', async () => {
    const old = await f.write(f.U.owner, (w) => invites.create(w, 'editor', new Date('2026-01-01T00:00:00Z')))
    h.userId = OTHER_NEWCOMER
    expect(await refusal(old.token)).toMatch(/^It has expired: links work for 7 days/)

    const revoked = await f.write(f.U.owner, (w) => invites.create(w, 'editor'))
    await f.write(f.U.owner, (w) => invites.revoke(w, revoked.id))
    expect(await refusal(revoked.token)).toMatch(/^It isn’t a working invite link/)

    const PERSONAL = testId('invite-page-personal')
    await t.db.insertInto('workspaces').values(testWorkspace(PERSONAL, f.U.owner, 'personal')).execute()
    const token = crypto.randomUUID()
    await t.db
      .insertInto('invites')
      .values({ id: testId('invite-page-personal-invite'), workspace_id: PERSONAL, token, created_by: f.U.owner, role: 'editor', expires_at: toDbTime(new Date(Date.now() + 86_400_000)), used_at: null, created_at: toDbTime() })
      .execute()
    expect(await refusal(token)).toMatch(/^It isn’t a working invite link/)
    expect(await refusal('not-a-token')).toMatch(/^It isn’t a working invite link/)
    expect(await membership(OTHER_NEWCOMER)).toBeUndefined()
  })
})
