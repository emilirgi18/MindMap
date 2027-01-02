import { Kysely } from 'kysely'
import type { Migrator } from 'kysely/migration'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAuth } from '@/server/auth/betterAuth'
import { applyAccountImport, blockingProblems, planAccountImport, planProblems, type ImportPlan } from './accountImport'
import { withBaselineMarked, withSupabaseSteps } from './migrateOps'
import { createMigrator } from './migrator'
import { migrations } from './migrations'
import { openSupabaseReplay, type SupabaseReplay } from './testing/supabase'
import { testId } from './testing/rows'

// The account import on a replay of the Supabase database: a dry run and a
// refusal before the expand step, the import after it, a second run that
// adds nothing, the refusals and the rollback, and a last run after the
// switch for a user who signed up in between. Better Auth then finds each
// returning user's profile from the row, as its Google callback does.

const U = {
  avatar: testId('ai-avatar'),
  picture: testId('ai-picture'),
  plain: testId('ai-plain'),
  github: testId('ai-github'),
  late: testId('ai-late'),
  unconfirmed: testId('ai-unconfirmed'),
  custom: testId('ai-custom'),
  other: testId('ai-other'),
  between: testId('ai-between'),
  lost: testId('ai-lost'),
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const sortById = <T extends { userId: string }>(rows: T[]) => [...rows].sort((a, b) => (a.userId < b.userId ? -1 : 1))

/** Postgres without Supabase's auth schema. */
async function plainPostgres(): Promise<Kysely<any>> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { PGliteDialect } = await import('kysely-pglite-dialect')
  return new Kysely<any>({ dialect: new PGliteDialect(await PGlite.create()) })
}

describe('the account import on a replay of the Supabase database', () => {
  let r: SupabaseReplay
  let migrator: Migrator
  const signUp = (id: string, meta: string, confirmed: boolean) =>
    r.exec(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
      values ('${id}', '${id}@example.test', '${meta}', ${confirmed ? 'now()' : 'null'})`)
  const identity = (userId: string, provider: string, providerId: string, data = `{"sub": "${providerId}"}`) =>
    r.exec(`insert into auth.identities (user_id, provider, provider_id, identity_data) values ('${userId}', '${provider}', '${providerId}', '${data}')`)
  const accounts = () =>
    r.query<{ id: string; provider_id: string; account_id: string; user_id: string; stamped: boolean }>(
      `select id::text, provider_id, account_id, user_id::text, created_at = updated_at as stamped from public.account
       where provider_id = 'google' order by account_id`,
    )
  const profile = async (id: string) =>
    (await r.query<{ email_verified: boolean; image: string | null }>(`select email_verified, image from public.profiles where id = '${id}'`))[0]
  const migrate = async (to: string) => {
    const { error } = await migrator.migrateTo(to)
    if (error) throw error
  }

  beforeAll(async () => {
    r = await openSupabaseReplay()
    // Sign-ups through the old trigger: each gets a profile.
    await signUp(U.avatar, '{"avatar_url": "https://img.test/a.png"}', true)
    await signUp(U.picture, '{"picture": "https://img.test/p.png"}', true)
    await signUp(U.plain, '{}', false)
    await signUp(U.github, '{}', true)
    await identity(U.avatar, 'google', 'g-avatar')
    await identity(U.picture, 'google', 'g-picture')
    await identity(U.plain, 'google', 'g-plain', '{}') // no sub in identity_data: provider_id stands
    await identity(U.github, 'github', 'gh-1')
    migrator = createMigrator(r.db, await withSupabaseSteps(await withBaselineMarked(r.db, migrations), r.root))
  }, 120_000)

  afterAll(async () => {
    await r?.close()
  })

  it('refuses a database without auth.users', async () => {
    const plain = await plainPostgres()
    try {
      await expect(planAccountImport(plain)).rejects.toThrow('[import] this database has no auth.users')
      await expect(applyAccountImport(plain)).rejects.toThrow('[import] this database has no auth.users')
    } finally {
      await plain.destroy()
    }
  }, 30_000)

  it('before the expand step: the dry run lists every Google identity, and --apply refuses', async () => {
    const plan = await planAccountImport(r.db)
    expect(plan).toEqual<ImportPlan>({
      expanded: false,
      identities: 3,
      otherProviders: 1,
      toAdd: sortById([
        { userId: U.avatar, googleId: 'g-avatar' },
        { userId: U.picture, googleId: 'g-picture' },
        { userId: U.plain, googleId: 'g-plain' },
      ]),
      present: 0,
      conflicts: 0,
      mismatched: 0,
      withoutProfile: 0,
      profilesWithoutGoogle: 1,
      profileFixes: null,
    })
    expect(blockingProblems(plan)).toEqual([])
    expect(planProblems(plan)).toEqual([
      "1 profiles have no Google identity, so they can't sign in after the switch",
      '1 identities are of another provider, so they are skipped',
    ])
    await expect(applyAccountImport(r.db)).rejects.toThrow('[import] there is no account table yet: run the expand step first')
  })

  it('after the expand step: writes one row per Google identity and fills late sign-ups’ profiles by the expand rule', async () => {
    await migrate('0002_expand')
    // Sign-ups after the expand step: the old trigger leaves email_verified false and no image.
    await signUp(U.late, '{"avatar_url": "https://img.test/l.png"}', true)
    await signUp(U.unconfirmed, '{"picture": "https://img.test/u.png"}', false)
    await signUp(U.custom, '{"avatar_url": "https://img.test/c.png"}', true)
    await r.exec(`update public.profiles set image = 'https://img.test/custom.png' where id = '${U.custom}'`)
    await identity(U.late, 'google', 'g-late')
    await identity(U.unconfirmed, 'google', 'g-unconfirmed')
    await identity(U.custom, 'google', 'g-custom')
    expect(await profile(U.late)).toEqual({ email_verified: false, image: null })

    const plan = await planAccountImport(r.db)
    expect(plan.expanded).toBe(true)
    expect(plan.toAdd.map((l) => l.googleId).sort()).toEqual(['g-avatar', 'g-custom', 'g-late', 'g-picture', 'g-plain', 'g-unconfirmed'])
    expect(plan.profileFixes).toBe(3) // the expand step filled the others
    expect(await accounts()).toEqual([]) // the dry run wrote nothing

    const result = await applyAccountImport(r.db, new Date('2027-01-02T10:00:00Z'))
    expect(result.added).toBe(6)
    expect(result.profilesFixed).toBe(3)
    const rows = await accounts()
    expect(rows.map(({ provider_id, account_id, user_id }) => ({ provider_id, account_id, user_id }))).toEqual([
      { provider_id: 'google', account_id: 'g-avatar', user_id: U.avatar },
      { provider_id: 'google', account_id: 'g-custom', user_id: U.custom },
      { provider_id: 'google', account_id: 'g-late', user_id: U.late },
      { provider_id: 'google', account_id: 'g-picture', user_id: U.picture },
      { provider_id: 'google', account_id: 'g-plain', user_id: U.plain },
      { provider_id: 'google', account_id: 'g-unconfirmed', user_id: U.unconfirmed },
    ])
    for (const row of rows) {
      expect(row.id).toMatch(UUID)
      expect(row.stamped).toBe(true)
    }
    expect(await profile(U.late)).toEqual({ email_verified: true, image: 'https://img.test/l.png' })
    expect(await profile(U.unconfirmed)).toEqual({ email_verified: false, image: 'https://img.test/u.png' }) // never confirmed; the picture
    expect(await profile(U.custom)).toEqual({ email_verified: true, image: 'https://img.test/custom.png' }) // their own image stays
    expect(await profile(U.plain)).toEqual({ email_verified: false, image: null }) // unconfirmed, no avatar: nothing to fill
  })

  it('run again, adds nothing', async () => {
    const result = await applyAccountImport(r.db)
    expect({ added: result.added, fixed: result.profilesFixed, present: result.plan.present, toAdd: result.plan.toAdd }).toEqual({
      added: 0,
      fixed: 0,
      present: 6,
      toAdd: [],
    })
    expect(await accounts()).toHaveLength(6)
  })

  it('refuses, writing nothing, when a Google id is on another profile’s row', async () => {
    await signUp(U.other, '{"avatar_url": "https://img.test/o.png"}', true) // a pending profile fix too
    await identity(U.other, 'google', 'g-taken')
    await r.exec(`insert into public.account (id, account_id, provider_id, user_id, created_at, updated_at)
      values ('${testId('ai-taken-row')}', 'g-taken', 'google', '${U.avatar}', now(), now())`)
    const plan = await planAccountImport(r.db)
    expect(plan.conflicts).toBe(1)
    expect(blockingProblems(plan)).toEqual(['1 Google ids already have an account row for another profile'])
    await expect(applyAccountImport(r.db)).rejects.toThrow(
      '[import] refused, nothing written: 1 Google ids already have an account row for another profile',
    )
    expect(await accounts()).toHaveLength(7)
    expect(await profile(U.other)).toEqual({ email_verified: false, image: null })
    await r.exec(`delete from public.account where account_id = 'g-taken'`)
  })

  it('refuses when an identity’s sub is not its provider_id', async () => {
    await r.exec(`update auth.identities set identity_data = '{"sub": "g-else"}' where provider_id = 'g-taken'`)
    const plan = await planAccountImport(r.db)
    expect(plan.mismatched).toBe(1)
    await expect(applyAccountImport(r.db)).rejects.toThrow("identity_data.sub that isn't their provider_id")
    expect(await accounts()).toHaveLength(6)
    await r.exec(`update auth.identities set identity_data = '{"sub": "g-taken"}' where provider_id = 'g-taken'`)
  })

  it('rolls back when a row it wrote is not there afterwards', async () => {
    // A trigger that silently drops every new account row stands for a write that didn't land.
    await r.exec(`
      create function public.probe_drop_row() returns trigger language plpgsql as $$ begin return null; end $$;
      create trigger probe_drop_row before insert on public.account for each row execute function public.probe_drop_row();`)
    try {
      await expect(applyAccountImport(r.db)).rejects.toThrow('[import] rolled back: afterwards 1 identities still had no account row, 0 conflicted')
      expect(await accounts()).toHaveLength(6)
      expect(await profile(U.other)).toEqual({ email_verified: false, image: null })
    } finally {
      await r.exec(`drop trigger probe_drop_row on public.account; drop function public.probe_drop_row();`)
    }
  })

  it('after the switch: a second run adds whoever signed up in between, and Better Auth finds them by Google id', async () => {
    await signUp(U.between, '{}', true)
    await identity(U.between, 'google', 'g-between')
    await migrate('0003_switch')
    // After the switch a Supabase sign-up gets no profile: the old trigger is gone.
    await signUp(U.lost, '{}', true)
    await identity(U.lost, 'google', 'g-lost')
    // Another provider's row with the same account id is not the Google one.
    await r.exec(`insert into public.account (id, account_id, provider_id, user_id, created_at, updated_at)
      values ('${testId('ai-github-row')}', 'g-between', 'github', '${U.avatar}', now(), now())`)

    const result = await applyAccountImport(r.db)
    expect(result.plan.toAdd.map((l) => l.googleId).sort()).toEqual(['g-between', 'g-taken'])
    expect(result.added).toBe(2)
    expect(planProblems(result.plan)).toEqual([
      '1 Google identities have no profile, so they are skipped',
      "1 profiles have no Google identity, so they can't sign in after the switch",
      '1 identities are of another provider, so they are skipped',
    ])
    expect(await accounts()).toHaveLength(8)
    expect(await profile(U.other)).toEqual({ email_verified: true, image: 'https://img.test/o.png' })

    const auth = createAuth({
      db: r.db,
      secret: 'a-test-secret-that-is-only-for-these-tests',
      baseURL: 'http://localhost:3000',
      google: { clientId: 'test-client-id', clientSecret: 'test-client-secret' },
    })
    const ctx = await auth.$context
    for (const [googleId, userId] of [
      ['g-avatar', U.avatar],
      ['g-plain', U.plain],
      ['g-between', U.between],
    ] as const) {
      const owner = await ctx.internalAdapter.findAccountOwnerByKey({ providerId: 'google', accountId: googleId })
      expect(owner?.kind === 'owned' ? owner.user.id : owner?.kind).toBe(userId)
    }
    expect(await ctx.internalAdapter.findAccountOwnerByKey({ providerId: 'google', accountId: 'gh-1' })).toBeNull()
    expect(await ctx.internalAdapter.findAccountOwnerByKey({ providerId: 'google', accountId: 'g-lost' })).toBeNull()
  })
})
