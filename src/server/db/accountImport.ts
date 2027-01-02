import 'server-only'
import { sql, type Kysely, type Transaction } from 'kysely'
import type { Database } from './index.ts'
import { isSupabase } from './migrateOps.ts'
import { inReadOnlySnapshot } from './readOnly.ts'
import { insertIgnore } from './sql.ts'
import { newId, toDbTime } from './values.ts'

// The account import (spec §5, DL-T30): one Better Auth `account` row per
// Google identity in Supabase Auth, so a returning user signs in to the
// profile they already have. Better Auth finds the user by the pair
// (provider_id, account_id) first: 'google' and the Google `sub`, which
// Supabase keeps as the identity's provider_id (DL-T2). Implicit linking by
// email is off, so a user without a row can't sign in at all.
//
// It also fills profiles.email_verified and image from auth.users, with the
// same rule as the expand and switch steps, for anyone who signed up since.
//
// The dry run reads one read-only snapshot. --apply reads again inside its
// own transaction, refuses anything it can't import faithfully, writes, and
// checks every importable identity has its row before it commits. Running it
// again adds only what is new, so it runs once after expand and once more
// right after the switch, for anyone who signed up in between.
//
// Postgres with Supabase's auth schema only. Nothing here returns an email
// or a name: counts, and ids for the rows it writes.

export const GOOGLE = 'google'

/** A Google identity to import: the profile and its Google `sub`. */
export interface AccountLink {
  readonly userId: string
  readonly googleId: string
}

export interface ImportPlan {
  /** Whether the expand step has run: the account table exists, and with it the new profile columns. */
  readonly expanded: boolean
  /** Google identities in auth.identities. */
  readonly identities: number
  /** Identities of other providers. Reported; there should be none. */
  readonly otherProviders: number
  /** The account rows --apply writes: Google identities with a profile and no row yet. */
  readonly toAdd: readonly AccountLink[]
  /** Identities whose row is already there, for the same profile. */
  readonly present: number
  /** Blocking: an account row for this Google id belongs to another profile. */
  readonly conflicts: number
  /** Blocking: the identity's identity_data.sub isn't its provider_id. */
  readonly mismatched: number
  /** Google identities whose user has no profile (a Supabase sign-up after the switch). Skipped. */
  readonly withoutProfile: number
  /** Profiles no Google identity points at: they can't sign in after the switch. */
  readonly profilesWithoutGoogle: number
  /** Profiles whose email_verified or image --apply fills; null before the expand step. */
  readonly profileFixes: number | null
}

export interface ImportResult {
  readonly plan: ImportPlan
  /** Account rows written. */
  readonly added: number
  /** Profiles whose email_verified or image changed. */
  readonly profilesFixed: number
}

/** What stops --apply: empty when it can write. */
export function blockingProblems(plan: ImportPlan): string[] {
  const problems: string[] = []
  if (plan.conflicts > 0) problems.push(`${plan.conflicts} Google ids already have an account row for another profile`)
  if (plan.mismatched > 0) problems.push(`${plan.mismatched} Google identities have an identity_data.sub that isn't their provider_id`)
  return problems
}

/** Everything a person should look at, blocking or not: empty when all is as expected. */
export function planProblems(plan: ImportPlan): string[] {
  const problems = blockingProblems(plan)
  if (plan.withoutProfile > 0) problems.push(`${plan.withoutProfile} Google identities have no profile, so they are skipped`)
  if (plan.profilesWithoutGoogle > 0) problems.push(`${plan.profilesWithoutGoogle} profiles have no Google identity, so they can't sign in after the switch`)
  if (plan.otherProviders > 0) problems.push(`${plan.otherProviders} identities are of another provider, so they are skipped`)
  return problems
}

const NOT_SUPABASE = '[import] this database has no auth.users: it is not a Supabase database'
const count = (rows: { n: number | string | bigint }[]) => Number(rows[0]?.n ?? 0)

// The profiles the expand and switch steps fill, as they do it, less the rows
// that wouldn't change: email_verified once Supabase confirmed the email, and
// the Google avatar when there is no image.
const avatar = sql`coalesce(u.raw_user_meta_data ->> 'avatar_url', u.raw_user_meta_data ->> 'picture')`
const needsFix = sql`((not p.email_verified and u.email_confirmed_at is not null) or (p.image is null and ${avatar} is not null))`

async function readPlan(db: Kysely<any>): Promise<ImportPlan> {
  // The expand step adds the account table and the profile columns in one transaction.
  const shape = await sql<{ account: boolean }>`select to_regclass('public.account') is not null as account`.execute(db)
  const expanded = shape.rows[0]?.account === true

  const identities = await sql<{ userId: string; googleId: string; sub: string | null; hasProfile: boolean }>`
    select i.user_id::text as "userId", i.provider_id as "googleId", i.identity_data ->> 'sub' as sub,
           exists (select 1 from public.profiles p where p.id = i.user_id) as "hasProfile"
    from auth.identities i
    where i.provider = ${GOOGLE}`.execute(db)
  const others = await sql<{ n: number }>`select count(*)::int as n from auth.identities where provider <> ${GOOGLE}`.execute(db)
  const unlinked = await sql<{ n: number }>`
    select count(*)::int as n from public.profiles p
    where not exists (select 1 from auth.identities i where i.user_id = p.id and i.provider = ${GOOGLE})`.execute(db)

  const owners = new Map<string, string>()
  let profileFixes: number | null = null
  if (expanded) {
    const accounts = await sql<{ googleId: string; userId: string }>`
      select account_id as "googleId", user_id::text as "userId" from public.account where provider_id = ${GOOGLE}`.execute(db)
    for (const a of accounts.rows) owners.set(a.googleId, a.userId)
    profileFixes = count((await sql<{ n: number }>`select count(*)::int as n from public.profiles p join auth.users u on u.id = p.id where ${needsFix}`.execute(db)).rows)
  }

  const toAdd: AccountLink[] = []
  let present = 0
  let conflicts = 0
  let mismatched = 0
  let withoutProfile = 0
  for (const i of identities.rows) {
    if (i.sub !== null && i.sub !== i.googleId) mismatched++
    else if (!i.hasProfile) withoutProfile++
    else if (!owners.has(i.googleId)) toAdd.push({ userId: i.userId, googleId: i.googleId })
    else if (owners.get(i.googleId) === i.userId) present++
    else conflicts++
  }
  toAdd.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)) // in code, not by the database's collation
  return {
    expanded,
    identities: identities.rows.length,
    otherProviders: count(others.rows),
    toAdd,
    present,
    conflicts,
    mismatched,
    withoutProfile,
    profilesWithoutGoogle: count(unlinked.rows),
    profileFixes,
  }
}

async function fillProfiles(trx: Transaction<any>): Promise<number> {
  const result = await sql`
    update public.profiles p
    set email_verified = p.email_verified or u.email_confirmed_at is not null,
        image = coalesce(p.image, ${avatar})
    from auth.users u
    where u.id = p.id and ${needsFix}`.execute(trx)
  return Number(result.numAffectedRows ?? 0)
}

/** The dry run: what --apply would do, from one read-only snapshot. Writes nothing. */
export async function planAccountImport(db: Kysely<any>): Promise<ImportPlan> {
  return inReadOnlySnapshot(db, async (trx) => {
    if (!(await isSupabase(trx))) throw new Error(NOT_SUPABASE)
    return readPlan(trx)
  })
}

/**
 * Writes the account rows and fills the profiles, in one transaction. Refuses,
 * writing nothing, before the expand step, or when a Google id is already on
 * another profile's row or an identity's sub disagrees with its provider_id.
 * Rolls back unless every importable identity has its row at the end.
 */
export async function applyAccountImport(db: Kysely<Database>, now: Date = new Date()): Promise<ImportResult> {
  return db.transaction().execute(async (trx) => {
    if (!(await isSupabase(trx))) throw new Error(NOT_SUPABASE)
    const plan = await readPlan(trx)
    if (!plan.expanded) throw new Error('[import] there is no account table yet: run the expand step first')
    const blocking = blockingProblems(plan)
    if (blocking.length > 0) throw new Error(`[import] refused, nothing written: ${blocking.join('; ')}`)
    const stamp = toDbTime(now)
    const rows = plan.toAdd.map((link) => ({
      id: newId(),
      account_id: link.googleId,
      provider_id: GOOGLE,
      user_id: link.userId,
      created_at: stamp,
      updated_at: stamp,
    }))
    await insertIgnore(trx, 'account', rows, ['provider_id', 'account_id'])
    const profilesFixed = await fillProfiles(trx)

    const after = await readPlan(trx)
    if (after.toAdd.length > 0 || after.conflicts > 0 || after.profileFixes !== 0) {
      throw new Error(`[import] rolled back: afterwards ${after.toAdd.length} identities still had no account row, ${after.conflicts} conflicted`)
    }
    return { plan, added: after.present - plan.present, profilesFixed }
  })
}
