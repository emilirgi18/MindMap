import { mkdtemp, rm, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { Kysely } from 'kysely'
import type { Migrator } from 'kysely/migration'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readAccessAfter } from '@/server/services/accessAfter'
import {
  ACCESS_FORMAT,
  AccessFormatError,
  accessList,
  accessTotals,
  compareAccess,
  decodeAccess,
  encodeAccess,
  formatComparison,
  isSameAccess,
  readAccessBefore,
  readAccessFile,
  type AccessList,
} from './accessCheck'
import { exportTarget, writeExportFile } from './liveExport'
import { withBaselineMarked, withSupabaseSteps } from './migrateOps'
import { createMigrator } from './migrator'
import { migrations } from './migrations'
import { openSupabaseReplay, type SupabaseReplay } from './testing/supabase'
import { testId } from './testing/rows'

// The per-user access check on a replay of the Supabase database, in the
// order of the cut-over: the before list under row-level security once the
// expand step has run, the switch, the after list through the app's scopes,
// and the comparison. Then the breaks it must catch: a viewer, and a user
// whose approval is taken away.

const U = {
  owner: testId('ac-owner'),
  dm: testId('ac-dm'),
  player: testId('ac-player'),
  outsider: testId('ac-outsider'),
  pending: testId('ac-pending'),
}
const W = testId('ac-shared')
const N = { open: testId('ac-open'), secret: testId('ac-secret'), trashed: testId('ac-trashed'), own: testId('ac-own') }
const NOW = new Date('2027-01-02T10:00:00Z')

const sorted = (...ids: string[]) => [...ids].sort()
/** The lists every test expects, by user: readable and editable are the same before the first viewer. */
const EXPECTED: Record<string, string[]> = {
  [U.owner]: sorted(N.open, N.secret),
  [U.dm]: sorted(N.open, N.secret),
  [U.player]: [N.open],
  [U.outsider]: [N.own],
  [U.pending]: [],
}
const byUser = (list: AccessList) => Object.fromEntries(list.users.map((u) => [u.userId, { readable: u.readable, editable: u.editable }]))
const expected = (overrides: Record<string, { readable?: string[]; editable?: string[] }> = {}) =>
  Object.fromEntries(Object.entries(EXPECTED).map(([id, notes]) => [id, { readable: notes, editable: notes, ...overrides[id] }]))

async function plainPostgres(): Promise<Kysely<any>> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { PGliteDialect } = await import('kysely-pglite-dialect')
  return new Kysely<any>({ dialect: new PGliteDialect(await PGlite.create()) })
}

describe('the access check on a replay of the Supabase database', () => {
  let r: SupabaseReplay
  let migrator: Migrator
  let before: AccessList
  let after: AccessList
  const migrate = async (to: string) => {
    const { error } = await migrator.migrateTo(to)
    if (error) throw error
  }

  beforeAll(async () => {
    r = await openSupabaseReplay()
    // Sign-ups through the old trigger: each gets a profile and a personal workspace.
    const users = Object.values(U).map((id) => `('${id}', '${id}@example.test', '{}', now())`)
    await r.exec(`
      insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values ${users.join(', ')};
      update public.profiles set approved = (id <> '${U.pending}');
      insert into public.workspaces (id, owner_id, type, name) values ('${W}', '${U.owner}', 'campaign', 'Shared');
      insert into public.workspace_members (workspace_id, user_id, role) values
        ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.dm}', 'dm'), ('${W}', '${U.player}', 'player'), ('${W}', '${U.pending}', 'player');
      insert into public.notes (id, workspace_id, title, dm_only, deleted_at) values
        ('${N.open}', '${W}', 'Open', false, null),
        ('${N.secret}', '${W}', 'Secret', true, null),
        ('${N.trashed}', '${W}', 'Trashed', false, now()),
        ('${N.own}', (select id from public.workspaces where owner_id = '${U.outsider}' and type = 'personal'), 'Own', false, null);
    `)
    migrator = createMigrator(r.db, await withSupabaseSteps(await withBaselineMarked(r.db, migrations), r.root))
    await migrate('0002_expand')
  }, 120_000)

  afterAll(async () => {
    await r?.close()
  })

  it('refuses a database without auth.users', async () => {
    const plain = await plainPostgres()
    try {
      await expect(readAccessBefore(plain)).rejects.toThrow('[access] this database has no auth.users')
    } finally {
      await plain.destroy()
    }
  }, 30_000)

  it('before: lists each profile’s notes under row-level security', async () => {
    before = await readAccessBefore(r.db, NOW)
    expect({ format: before.format, side: before.side, takenAt: before.takenAt }).toEqual({
      format: ACCESS_FORMAT,
      side: 'before',
      takenAt: NOW.toISOString(),
    })
    expect(byUser(before)).toEqual(expected())
    expect(accessTotals(before)).toEqual({ users: 5, readable: 6, editable: 6 })
    // It acted as `authenticated`, with each user's claims, only inside its own snapshot.
    expect((await r.query<{ role: string }>('select current_user as role'))[0].role).toBe('postgres')
    const [left] = await r.query<{ sub: string | null; claims: string | null }>(
      `select current_setting('request.jwt.claim.sub', true) as sub, current_setting('request.jwt.claims', true) as claims`,
    )
    expect(['', null]).toContain(left.sub)
    expect(['', null]).toContain(left.claims)
  })

  it('before: nothing is editable without an update policy for authenticated', async () => {
    await r.exec(`alter policy "notes: member update" on public.notes to service_role`)
    try {
      const none = Object.fromEntries(Object.keys(EXPECTED).map((id) => [id, { editable: [] }]))
      expect(byUser(await readAccessBefore(r.db, NOW))).toEqual(expected(none))
    } finally {
      await r.exec(`alter policy "notes: member update" on public.notes to public`)
    }
  })

  it('before: takes editable from the update policies, restrictive ones included', async () => {
    await r.exec(`create policy "probe: not open" on public.notes as restrictive for update to authenticated using (title <> 'Open')`)
    try {
      const list = await readAccessBefore(r.db, NOW)
      expect(byUser(list)).toEqual(
        expected({ [U.owner]: { editable: [N.secret] }, [U.dm]: { editable: [N.secret] }, [U.player]: { editable: [] } }),
      )
    } finally {
      await r.exec(`drop policy "probe: not open" on public.notes`)
    }
  })

  it('before: refuses a notes table without row-level security', async () => {
    await r.exec('alter table public.notes disable row level security')
    try {
      await expect(readAccessBefore(r.db)).rejects.toThrow('[access] public.notes has no row-level security to list under')
    } finally {
      await r.exec('alter table public.notes enable row level security')
    }
  })

  it('after: refuses a database that hasn’t had the switch', async () => {
    await expect(readAccessAfter(r.db)).rejects.toThrow("[access] this database hasn't had the switch (0003_switch)")
  })

  it('after the switch: the app’s own scopes give the same lists', async () => {
    await migrate('0003_switch')
    await expect(readAccessBefore(r.db)).rejects.toThrow('[access] public.notes has no row-level security to list under')
    after = await readAccessAfter(r.db, NOW)
    expect(after.side).toBe('after')
    expect(byUser(after)).toEqual(expected())
    const comparison = compareAccess(before, after)
    expect(isSameAccess(comparison)).toBe(true)
    expect(formatComparison(comparison)).toEqual(['5 users in both lists'])
  })

  it('after: stops at any error other than NotFound, rather than list no notes', async () => {
    await r.exec('alter table public.workspaces rename column revision to revision_probe')
    try {
      await expect(readAccessAfter(r.db, NOW)).rejects.toThrow(/revision/)
    } finally {
      await r.exec('alter table public.workspaces rename column revision_probe to revision')
    }
  })

  it('after: catches a viewer, who reads but no longer edits', async () => {
    await r.exec(`update public.workspace_members set role = 'viewer' where user_id = '${U.player}' and workspace_id = '${W}'`)
    try {
      const list = await readAccessAfter(r.db, NOW)
      expect(byUser(list)).toEqual(expected({ [U.player]: { editable: [] } }))
      const comparison = compareAccess(before, list)
      expect(comparison.differences).toEqual([
        { userId: U.player, readableMissing: [], readableExtra: [], editableMissing: [N.open], editableExtra: [] },
      ])
      expect(formatComparison(comparison)).toEqual([
        '5 users in both lists',
        '1 users whose notes differ: readable 0 missing and 0 extra, editable 1 missing and 0 extra (in the second list, against the first)',
      ])
    } finally {
      await r.exec(`update public.workspace_members set role = 'editor' where user_id = '${U.player}' and workspace_id = '${W}'`)
    }
  })

  it('after: reads approval from the database, as every scope does', async () => {
    await r.exec(`update public.profiles set approved = false where id = '${U.outsider}'`)
    try {
      const comparison = compareAccess(before, await readAccessAfter(r.db, NOW))
      expect(comparison.differences.map((d) => [d.userId, d.readableMissing, d.editableMissing])).toEqual([[U.outsider, [N.own], [N.own]]])
    } finally {
      await r.exec(`update public.profiles set approved = true where id = '${U.outsider}'`)
    }
  })

  it('writes a list as the export is written, and reads it back the same', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mindmap-access-'))
    try {
      const file = await exportTarget(path.join(dir, 'before.json.gz'))
      await writeExportFile(file, encodeAccess(before))
      expect((await stat(file)).mode & 0o777).toBe(0o600)
      expect(await readAccessFile(file)).toEqual(before)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('access lists', () => {
  const a = testId('al-a')
  const b = testId('al-b')
  const c = testId('al-c')
  const [n1, n2, n3] = [testId('al-n1'), testId('al-n2'), testId('al-n3')]

  it('sorts ids and users in code, and drops repeats', () => {
    const [lo, mid, hi] = sorted(n1, n2, n3)
    const [first, second] = sorted(a, b)
    const list = accessList('after', [{ userId: second, readable: [hi, lo, mid, hi], editable: [mid, lo] }, { userId: first, readable: [], editable: [] }], NOW)
    expect(list.users).toEqual([
      { userId: first, readable: [], editable: [] },
      { userId: second, readable: [lo, mid, hi], editable: [lo, mid] },
    ])
  })

  it('compares two lists user by user', () => {
    const first = accessList('before', [{ userId: a, readable: [n1, n2], editable: [n1] }, { userId: b, readable: [], editable: [] }], NOW)
    const second = accessList('after', [{ userId: a, readable: [n1, n3], editable: [n1, n3] }, { userId: c, readable: [], editable: [] }], NOW)
    const comparison = compareAccess(first, second)
    expect(comparison).toEqual({
      users: 1,
      onlyInFirst: [b],
      onlyInSecond: [c],
      differences: [{ userId: a, readableMissing: [n2], readableExtra: [n3], editableMissing: [], editableExtra: [n3] }],
    })
    expect(isSameAccess(comparison)).toBe(false)
    expect(formatComparison(comparison)).toEqual([
      '1 users in both lists',
      '1 users only in the first list',
      '1 users only in the second list',
      '1 users whose notes differ: readable 1 missing and 1 extra, editable 0 missing and 1 extra (in the second list, against the first)',
    ])
    expect(isSameAccess(compareAccess(first, first))).toBe(true)
    const withLoneUser = accessList('after', [...first.users, { userId: c, readable: [], editable: [] }], NOW)
    expect(compareAccess(first, withLoneUser).differences).toEqual([])
    expect(isSameAccess(compareAccess(first, withLoneUser))).toBe(false)
  })

  it('reads back only a list of ids', () => {
    const list = accessList('before', [{ userId: a, readable: [n1], editable: [] }], NOW)
    expect(decodeAccess(encodeAccess(list))).toEqual(list)
    const encoded = (value: unknown) => gzipSync(JSON.stringify(value))
    const refusals: [Uint8Array, string][] = [
      [new TextEncoder().encode('{}'), 'not gzip JSON'],
      [encoded({ ...list, format: 'mindmap-supabase-export' }), `not a ${ACCESS_FORMAT} version 1`],
      [encoded({ ...list, version: 2 }), `not a ${ACCESS_FORMAT} version 1`],
      [encoded({ ...list, side: 'during' }), 'no side, time or users'],
      [encoded({ ...list, takenAt: 'yesterday' }), 'no side, time or users'],
      [encoded({ ...list, users: [{ userId: a, readable: ['zoe@example.test'], editable: [] }] }), 'not an id with two lists of ids'],
      [encoded({ ...list, users: [{ userId: a, readable: [n1] }] }), 'not an id with two lists of ids'],
    ]
    for (const [bytes, message] of refusals) {
      expect(() => decodeAccess(bytes)).toThrow(AccessFormatError)
      expect(() => decodeAccess(bytes)).toThrow(message)
    }
  })
})
