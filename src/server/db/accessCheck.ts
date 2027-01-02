import 'server-only'
import { readFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sql, type Kysely, type Transaction } from 'kysely'
import { isSupabase } from './migrateOps.ts'
import { inReadOnlySnapshot } from './readOnly.ts'

// The per-user access check (spec §12, parent spec §10, DL-T30): for every
// profile, the notes they can read and the notes they can edit, once under
// the old row-level security ("before", here) and once through the app's own
// scopes and can() ("after", src/server/services/accessAfter.ts). No viewers
// exist at the switch, so the two must be equal.
//
// Before: in one read-only snapshot, as the `authenticated` role with each
// user's claims set, as PostgREST would. Readable is what notes' SELECT
// policies let through; editable is what also passes the USING condition of
// its UPDATE policies, read from pg_policies and evaluated as a read, since
// the transaction can't write.
//
// The lists hold ids only, sorted in code. They go to files outside any
// repository, written as the export is (mode 600, never over a file).

export const ACCESS_FORMAT = 'mindmap-access-list'
export const ACCESS_VERSION = 1

export type AccessSide = 'before' | 'after'

export interface UserAccess {
  readonly userId: string
  /** Note ids, sorted. */
  readonly readable: readonly string[]
  /** Note ids, sorted. */
  readonly editable: readonly string[]
}

export interface AccessList {
  readonly format: typeof ACCESS_FORMAT
  readonly version: typeof ACCESS_VERSION
  readonly side: AccessSide
  readonly takenAt: string
  /** Every profile, sorted by id. */
  readonly users: readonly UserAccess[]
}

export class AccessFormatError extends Error {
  override name = 'AccessFormatError'
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const sortedIds = (ids: Iterable<string>) => [...new Set(ids)].sort(byText)

/** A list from per-user reads: ids deduplicated and sorted in code, users sorted by id. */
export function accessList(side: AccessSide, users: Iterable<UserAccess>, now: Date): AccessList {
  const sorted = [...users]
    .map((u) => ({ userId: u.userId, readable: sortedIds(u.readable), editable: sortedIds(u.editable) }))
    .sort((a, b) => byText(a.userId, b.userId))
  return { format: ACCESS_FORMAT, version: ACCESS_VERSION, side, takenAt: now.toISOString(), users: sorted }
}

/** What the before list needs to mean anything: RLS on notes, with policies, for a role that can't bypass it. */
async function requireNotesRls(trx: Transaction<any>): Promise<void> {
  const { rows } = await sql<{ rls: boolean; policies: number; bypass: boolean | null }>`
    select c.relrowsecurity as rls,
           (select count(*)::int from pg_policies p
             where p.schemaname = 'public' and p.tablename = 'notes' and p.cmd in ('SELECT', 'ALL')) as policies,
           (select r.rolbypassrls from pg_roles r where r.rolname = 'authenticated') as bypass
    from pg_class c where c.oid = 'public.notes'::regclass`.execute(trx)
  const shape = rows[0]
  if (!shape?.rls || shape.policies === 0) {
    throw new Error('[access] public.notes has no row-level security to list under: take the before list ahead of the switch')
  }
  if (shape.bypass !== false) throw new Error('[access] the authenticated role is missing or bypasses row-level security')
}

/**
 * The USING condition of notes' UPDATE policies for `authenticated`, as SQL:
 * permissive ones joined by `or`, restrictive ones by `and`, as Postgres
 * combines them. Null when no permissive policy allows an update. The text
 * is the database's own, from pg_policies, and only ever run in the
 * read-only snapshot.
 */
async function updateCondition(trx: Transaction<any>): Promise<string | null> {
  const { rows } = await sql<{ permissive: string; qual: string | null }>`
    select permissive, qual from pg_policies
    where schemaname = 'public' and tablename = 'notes' and cmd in ('UPDATE', 'ALL')
      and roles && array['authenticated', 'public']::name[]
    order by policyname`.execute(trx)
  const clause = (qual: string | null) => `(${qual ?? 'true'})`
  const permissive = rows.filter((r) => r.permissive === 'PERMISSIVE').map((r) => clause(r.qual))
  const restrictive = rows.filter((r) => r.permissive !== 'PERMISSIVE').map((r) => clause(r.qual))
  if (permissive.length === 0) return null
  return [`(${permissive.join(' or ')})`, ...restrictive].join(' and ')
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

/** The before list: each profile's readable and editable notes under row-level security, from one read-only snapshot. */
export async function readAccessBefore(db: Kysely<any>, now: Date = new Date()): Promise<AccessList> {
  return inReadOnlySnapshot(db, async (trx) => {
    if (!(await isSupabase(trx))) throw new Error('[access] this database has no auth.users: it is not a Supabase database')
    await requireNotesRls(trx)
    const users = ids((await sql<{ id: string }>`select id::text as id from public.profiles`.execute(trx)).rows)
    const editable = await updateCondition(trx)

    try {
      await sql`set local role authenticated`.execute(trx)
    } catch (cause) {
      throw new Error('[access] could not act as the authenticated role', { cause })
    }
    const role = await sql<{ role: string }>`select current_user as role`.execute(trx)
    if (role.rows[0]?.role !== 'authenticated') throw new Error('[access] could not act as the authenticated role')

    const out: UserAccess[] = []
    for (const userId of users) {
      // Both forms: Supabase's auth.uid() reads either, depending on its version.
      const claims = JSON.stringify({ sub: userId, role: 'authenticated' })
      await sql`select set_config('request.jwt.claim.sub', ${userId}, true), set_config('request.jwt.claims', ${claims}, true)`.execute(trx)
      const readable = ids((await sql<{ id: string }>`select id::text as id from public.notes`.execute(trx)).rows)
      const writable =
        editable === null ? [] : ids((await sql<{ id: string }>`select id::text as id from public.notes where ${sql.raw(editable)}`.execute(trx)).rows)
      out.push({ userId, readable, editable: writable })
    }
    return accessList('before', out, now)
  })
}

export function encodeAccess(list: AccessList): Uint8Array {
  return gzipSync(JSON.stringify(list))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string' && UUID.test(v))

/** A list read back from a file, checked for shape: ids only. Throws AccessFormatError otherwise. */
export function decodeAccess(bytes: Uint8Array): AccessList {
  let parsed: unknown
  try {
    parsed = JSON.parse(gunzipSync(bytes).toString('utf8'))
  } catch {
    throw new AccessFormatError('[access] the file is not gzip JSON')
  }
  const list = parsed as Partial<AccessList> | null
  if (list?.format !== ACCESS_FORMAT || list.version !== ACCESS_VERSION) {
    throw new AccessFormatError(`[access] the file is not a ${ACCESS_FORMAT} version ${ACCESS_VERSION}`)
  }
  const side = list.side
  if ((side !== 'before' && side !== 'after') || typeof list.takenAt !== 'string' || Number.isNaN(Date.parse(list.takenAt)) || !Array.isArray(list.users)) {
    throw new AccessFormatError('[access] the file has no side, time or users')
  }
  for (const u of list.users as unknown[]) {
    const user = u as Partial<UserAccess> | null
    if (typeof user?.userId !== 'string' || !UUID.test(user.userId) || !isIdList(user.readable) || !isIdList(user.editable)) {
      throw new AccessFormatError('[access] a user entry is not an id with two lists of ids')
    }
  }
  return accessList(side, list.users as UserAccess[], new Date(list.takenAt))
}

export async function readAccessFile(file: string): Promise<AccessList> {
  return decodeAccess(await readFile(file))
}

export interface AccessDifference {
  readonly userId: string
  /** In the first list and not the second. */
  readonly readableMissing: readonly string[]
  /** In the second list and not the first. */
  readonly readableExtra: readonly string[]
  readonly editableMissing: readonly string[]
  readonly editableExtra: readonly string[]
}

export interface AccessComparison {
  /** Users in both lists. */
  readonly users: number
  readonly onlyInFirst: readonly string[]
  readonly onlyInSecond: readonly string[]
  /** Users in both whose lists differ. */
  readonly differences: readonly AccessDifference[]
}

const minus = (a: readonly string[], b: readonly string[]) => {
  const other = new Set(b)
  return a.filter((x) => !other.has(x))
}

export function compareAccess(first: AccessList, second: AccessList): AccessComparison {
  const a = new Map(first.users.map((u) => [u.userId, u]))
  const b = new Map(second.users.map((u) => [u.userId, u]))
  const differences: AccessDifference[] = []
  let users = 0
  for (const [userId, x] of a) {
    const y = b.get(userId)
    if (!y) continue
    users++
    const d = {
      userId,
      readableMissing: minus(x.readable, y.readable),
      readableExtra: minus(y.readable, x.readable),
      editableMissing: minus(x.editable, y.editable),
      editableExtra: minus(y.editable, x.editable),
    }
    if (d.readableMissing.length + d.readableExtra.length + d.editableMissing.length + d.editableExtra.length > 0) differences.push(d)
  }
  return {
    users,
    onlyInFirst: [...a.keys()].filter((id) => !b.has(id)),
    onlyInSecond: [...b.keys()].filter((id) => !a.has(id)),
    differences,
  }
}

export const isSameAccess = (c: AccessComparison) => c.onlyInFirst.length === 0 && c.onlyInSecond.length === 0 && c.differences.length === 0

/** The comparison as lines of counts, with no id: the files hold the ids. */
export function formatComparison(c: AccessComparison): string[] {
  const sum = (key: keyof Omit<AccessDifference, 'userId'>) => c.differences.reduce((n, d) => n + d[key].length, 0)
  const lines = [`${c.users} users in both lists`]
  if (c.onlyInFirst.length > 0) lines.push(`${c.onlyInFirst.length} users only in the first list`)
  if (c.onlyInSecond.length > 0) lines.push(`${c.onlyInSecond.length} users only in the second list`)
  if (c.differences.length > 0) {
    lines.push(
      `${c.differences.length} users whose notes differ: readable ${sum('readableMissing')} missing and ${sum('readableExtra')} extra, ` +
        `editable ${sum('editableMissing')} missing and ${sum('editableExtra')} extra (in the second list, against the first)`,
    )
  }
  return lines
}

/** Totals for a list, to print: users, and user-note pairs. */
export function accessTotals(list: AccessList): { users: number; readable: number; editable: number } {
  return {
    users: list.users.length,
    readable: list.users.reduce((n, u) => n + u.readable.length, 0),
    editable: list.users.reduce((n, u) => n + u.editable.length, 0),
  }
}
