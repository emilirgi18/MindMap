import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { Kysely } from 'kysely'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  compareCounts,
  countsOf,
  decodeExport,
  encodeExport,
  exportTarget,
  loadExport,
  readExport,
  readExportFile,
  runExport,
  writeExportFile,
  type LiveExport,
} from './liveExport'
import { withBaselineMarked, withSupabaseSteps } from './migrateOps'
import { createMigrator } from './migrator'
import { migrations } from './migrations'
import { openSupabaseReplay, type SupabaseReplay } from './testing/supabase'
import { testId } from './testing/rows'

// chmod can be made to fail, to check a failed write leaves no file.
const h = vi.hoisted(() => ({ failChmod: false }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...real,
    chmod: async (...args: Parameters<typeof real.chmod>) => {
      if (h.failChmod) throw Object.assign(new Error('chmod failed'), { code: 'EPERM' })
      return real.chmod(...args)
    },
  }
})

const missing = (file: string) => stat(file).then(() => false, (err: NodeJS.ErrnoException) => err.code === 'ENOENT')

/** Postgres without Supabase's auth schema. */
async function plainPostgres(): Promise<Kysely<any>> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { PGliteDialect } = await import('kysely-pglite-dialect')
  return new Kysely<any>({ dialect: new PGliteDialect(await PGlite.create()) })
}

// A replay with rows in every table stands for live. The export is read from
// it, loaded into a second replay, and read again: every value must come back.

const U = { owner: testId('x-owner'), dm: testId('x-dm'), player: testId('x-player') }
const W = testId('x-ws')
const F = { top: testId('x-top'), inner: testId('x-inner') }
const N = { a: testId('x-note-a'), b: testId('x-note-b') }
const K = testId('x-col')

const PUBLIC_TABLES = ['folders', 'invites', 'kanban_columns', 'note_links', 'notes', 'profiles', 'tags', 'workspace_members', 'workspaces']

let source: SupabaseReplay
let target: SupabaseReplay
let exported: { data: LiveExport; counts: Readonly<Record<string, number>> }
let dir: string

beforeAll(async () => {
  ;[source, target] = await Promise.all([openSupabaseReplay(), openSupabaseReplay()])
  // Sign-ups through the old trigger, which gives each a profile and a personal workspace.
  await source.exec(`
    insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
      ('${U.owner}', 'owner@example.test', '{"full_name": "Zoë \\"Owner\\" Ø", "nested": {"list": [1, "two", null]}}', now()),
      ('${U.dm}', 'dm@example.test', '{"name": "DM"}', now()),
      ('${U.player}', 'player@example.test', '{}', null);
    insert into auth.identities (user_id, provider, provider_id, identity_data) values
      ('${U.owner}', 'google', '1001', '{"email": "owner@example.test", "email_verified": true, "picture": "https://img.test/o.png"}'),
      ('${U.dm}', 'google', '1002', '{"email": "dm@example.test", "email_verified": false}');
    update public.profiles set approved = true where id <> '${U.player}';
    insert into public.workspaces (id, owner_id, type, name) values ('${W}', '${U.owner}', 'campaign', 'Ledger & Lore');
    insert into public.workspace_members (workspace_id, user_id, role) values
      ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.dm}', 'dm'), ('${W}', '${U.player}', 'player');
    insert into public.folders (id, workspace_id, name) values ('${F.top}', '${W}', 'Top');
    insert into public.folders (id, workspace_id, name, parent_id, deleted_at) values ('${F.inner}', '${W}', 'Inner', '${F.top}', '2026-12-01 08:30:00.654321+00');
    insert into public.kanban_columns (id, workspace_id, name, position, color) values ('${K}', '${W}', 'Doing', 2, null);
    insert into public.notes (id, workspace_id, user_id, title, body, dm_only, folder_id, yjs_state, yjs_version, updated_at) values
      ('${N.a}', '${W}', '${U.owner}', 'Ünïcode "quoted" title', E'line one\\nline two\\ttab', true, '${F.top}', 'AQLm9cQCAAcBBGJvZHkD', 3, '2026-11-01 10:00:00.123456+00'),
      ('${N.b}', '${W}', null, 'Plain', '', false, null, null, 0, '2026-11-02 00:00:00+00');
    insert into public.note_links (source_id, target_id) values ('${N.a}', '${N.b}');
    insert into public.tags (note_id, name) values ('${N.a}', 'lore'), ('${N.b}', 'läuft');
    insert into public.invites (workspace_id, token, created_by, expires_at, used_at) values
      ('${W}', '${testId('x-token-1')}', '${U.owner}', '2027-01-09 00:00:00+00', null),
      ('${W}', '${testId('x-token-2')}', '${U.owner}', '2026-12-09 00:00:00+00', '2026-12-02 12:00:00+00');
  `)
  exported = await readExport(source.db, new Date('2027-01-02T12:00:00Z'))
  dir = await mkdtemp(path.join(os.tmpdir(), 'mindmap-export-test-'))
}, 60_000)

afterAll(async () => {
  await Promise.all([source?.close(), target?.close()])
  if (dir) await rm(dir, { recursive: true, force: true })
})

describe('readExport', () => {
  it('reads every table in public and the two auth tables, with their counts', () => {
    expect(Object.keys(exported.data.tables).sort()).toEqual([
      'auth.identities',
      'auth.users',
      ...PUBLIC_TABLES.map((t) => `public.${t}`),
    ])
    expect(exported.data).toMatchObject({ format: 'mindmap-supabase-export', version: 1, exportedAt: '2027-01-02T12:00:00.000Z' })
    expect(exported.counts).toEqual(countsOf(exported.data))
    expect(exported.counts).toMatchObject({
      'auth.users': 3,
      'auth.identities': 2,
      // The sign-up trigger also gave each user a personal workspace.
      'public.profiles': 3,
      'public.workspaces': 4,
      'public.workspace_members': 6,
      'public.notes': 2,
      'public.tags': 2,
      'public.invites': 2,
    })
  })

  it('takes every column of a public table, in its order', async () => {
    const columns = await source.query<{ name: string }>(`
      select attname as name from pg_attribute where attrelid = 'public.notes'::regclass and attnum > 0 and not attisdropped order by attnum`)
    expect(exported.data.tables['public.notes'].columns).toEqual(columns.map((c) => c.name))
  })

  it('takes only the named auth columns: no confirmation time, no sign-up time', () => {
    const users = exported.data.tables['auth.users']
    expect(users.columns).toEqual(['id', 'email', 'raw_user_meta_data'])
    for (const row of users.rows) expect(Object.keys(row).sort()).toEqual(['email', 'id', 'raw_user_meta_data'])
    const identities = exported.data.tables['auth.identities']
    expect(identities.columns).toEqual(['user_id', 'provider', 'provider_id', 'identity_data'])
    for (const row of identities.rows) expect(Object.keys(row).sort()).toEqual(['identity_data', 'provider', 'provider_id', 'user_id'])
  })

  it('keeps values as Postgres writes them: JSON as JSON, times to the microsecond', () => {
    const owner = exported.data.tables['auth.users'].rows.find((r) => r.id === U.owner)
    expect(owner?.raw_user_meta_data).toEqual({ full_name: 'Zoë "Owner" Ø', nested: { list: [1, 'two', null] } })
    const note = exported.data.tables['public.notes'].rows.find((r) => r.id === N.a)
    expect(note).toMatchObject({ body: 'line one\nline two\ttab', dm_only: true, yjs_version: 3 })
    expect(String(note?.updated_at)).toContain('10:00:00.123456')
  })
})

describe('readExport after the cut-over (DL-T34)', () => {
  it("leaves out Better Auth's secrets: sessions, sign-in state, and each account's tokens and password", async () => {
    const r = await openSupabaseReplay()
    try {
      const migrator = createMigrator(r.db, await withSupabaseSteps(await withBaselineMarked(r.db, migrations), r.root))
      const { error } = await migrator.migrateTo('0002_expand')
      if (error) throw error
      const user = testId('x-signed-in')
      const stamp = "'2027-01-02 12:00:00+00'"
      await r.exec(`
        insert into auth.users (id, email) values ('${user}', 'signed-in@example.test');
        insert into public.session (id, expires_at, token, created_at, updated_at, user_id)
          values ('${testId('x-session')}', ${stamp}, 'secret-session-token', ${stamp}, ${stamp}, '${user}');
        insert into public.account (id, account_id, provider_id, user_id, access_token, refresh_token, id_token, password, scope, created_at, updated_at)
          values ('${testId('x-account')}', 'google-sub-1', 'google', '${user}', 'secret-access', 'secret-refresh', 'secret-id-token', 'secret-password', 'openid email', ${stamp}, ${stamp});
        insert into public.verification (id, identifier, value, expires_at, created_at, updated_at)
          values ('${testId('x-verification')}', 'oauth-state', 'secret-state', ${stamp}, ${stamp}, ${stamp});
      `)

      const { data, counts } = await readExport(r.db)
      expect(Object.keys(data.tables)).not.toContain('public.session')
      expect(Object.keys(data.tables)).not.toContain('public.verification')
      expect(Object.keys(counts)).not.toContain('public.session')
      const account = data.tables['public.account']
      expect(account.columns).toEqual(['id', 'account_id', 'provider_id', 'user_id', 'access_token_expires_at', 'refresh_token_expires_at', 'scope', 'created_at', 'updated_at'])
      expect(account.rows).toEqual([expect.objectContaining({ account_id: 'google-sub-1', provider_id: 'google', user_id: user })])
      expect(counts['public.account']).toBe(1)
      // Nowhere in the file, under any name.
      expect(Buffer.from(JSON.stringify(data)).toString()).not.toMatch(/secret-/)
    } finally {
      await r.close()
    }
  }, 120_000)
})

describe('encodeExport and decodeExport', () => {
  it('round-trips through gzip JSON', () => {
    const bytes = encodeExport(exported.data)
    expect(bytes[0]).toBe(0x1f) // the gzip magic number
    expect(decodeExport(bytes)).toEqual(exported.data)
  })

  it.each([
    ['not gzip', Buffer.from('plain text'), 'not gzip JSON'],
    ['gzip, not JSON', gzipSync('{nope'), 'not gzip JSON'],
    ['another format', gzipSync(JSON.stringify({ format: 'other' })), 'not a mindmap-supabase-export file'],
    ['another version', gzipSync(JSON.stringify({ format: 'mindmap-supabase-export', version: 2 })), 'version 2, expected 1'],
    ['no tables', gzipSync(JSON.stringify({ format: 'mindmap-supabase-export', version: 1, exportedAt: 'x' })), 'no exportedAt or tables'],
    [
      'rows not a list',
      gzipSync(JSON.stringify({ format: 'mindmap-supabase-export', version: 1, exportedAt: 'x', tables: { 'public.tags': { columns: [], rows: {} } } })),
      'table "public.tags" is malformed',
    ],
    [
      'a table name that is not one',
      gzipSync(JSON.stringify({ format: 'mindmap-supabase-export', version: 1, exportedAt: 'x', tables: { 'public.x; drop': { columns: [], rows: [] } } })),
      'is malformed',
    ],
  ])('refuses %s', (_, bytes, message) => {
    expect(() => decodeExport(bytes)).toThrow(message)
  })
})

describe('loadExport', () => {
  it('loads into a fresh replay, where the export reads back the same', async () => {
    await loadExport(target.db, decodeExport(encodeExport(exported.data)))
    const again = await readExport(target.db, new Date('2027-01-02T12:00:00Z'))
    expect(compareCounts(exported.counts, again.counts, 'loaded')).toEqual([])
    expect(again.data.tables).toEqual(exported.data.tables)
  })

  it('refuses a column or a table the database lacks, before loading anything', async () => {
    const extra = (tables: LiveExport['tables']): LiveExport => ({ ...exported.data, tables })
    await expect(loadExport(target.db, extra({ 'public.tags': { columns: ['id', 'colour'], rows: [{ id: testId('x-t'), colour: 'red' }] } }))).rejects.toThrow(
      'public.tags: no column colour to load into',
    )
    await expect(loadExport(target.db, extra({ 'public.boards': { columns: ['id'], rows: [] } }))).rejects.toThrow(
      'public.boards: no such table to load into',
    )
    expect(await target.query(`select count(*)::int as n from public.tags`)).toEqual([{ n: 2 }])
  })
})

describe('compareCounts', () => {
  it('lists each table that differs or that one side lacks', () => {
    expect(compareCounts({ a: 1, b: 2 }, { a: 1, b: 2 }, 'in the file')).toEqual([])
    expect(compareCounts({ a: 1, b: 2 }, { b: 3, c: 0 }, 'in the file')).toEqual([
      'a: 1 on live, none in the file',
      'b: 2 on live, 3 in the file',
      'c: none on live, 0 in the file',
    ])
  })
})

describe('exportTarget and writeExportFile', () => {
  it('accepts a new .json.gz file in a folder outside any repository', async () => {
    expect(await exportTarget(path.join(dir, 'live.json.gz'))).toBe(path.join(dir, 'live.json.gz'))
    expect(await exportTarget('relative.json.gz', dir)).toBe(path.join(dir, 'relative.json.gz'))
  })

  it('refuses another file type, a missing folder and an existing file', async () => {
    await expect(exportTarget(path.join(dir, 'live.json'))).rejects.toThrow('must end in .json.gz')
    await expect(exportTarget(path.join(dir, 'missing', 'live.json.gz'))).rejects.toThrow("doesn't exist")
    await writeFile(path.join(dir, 'taken.json.gz'), '')
    await expect(exportTarget(path.join(dir, 'taken.json.gz'))).rejects.toThrow('already exists')
  })

  it('refuses any folder inside a git repository, this one included, and through a link', async () => {
    await expect(exportTarget('backup.json.gz', process.cwd())).rejects.toThrow('is inside the git repository')
    const repo = path.join(dir, 'repo')
    await mkdir(path.join(repo, '.git'), { recursive: true })
    await mkdir(path.join(repo, 'deep', 'er'), { recursive: true })
    await expect(exportTarget(path.join(repo, 'deep', 'er', 'live.json.gz'))).rejects.toThrow(`inside the git repository at ${repo}`)
    await symlink(path.join(repo, 'deep'), path.join(dir, 'link'))
    await expect(exportTarget(path.join(dir, 'link', 'live.json.gz'))).rejects.toThrow(`inside the git repository at ${repo}`)
  })

  it('writes a file only its owner can read, reads it back, and never overwrites', async () => {
    const file = path.join(dir, 'written.json.gz')
    const bytes = encodeExport(exported.data)
    await writeExportFile(file, bytes)
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readExportFile(file)).toEqual(exported.data)
    await expect(writeExportFile(file, bytes)).rejects.toMatchObject({ code: 'EEXIST' })
    expect(await readExportFile(file)).toEqual(exported.data)
  })

  it('removes the file when writing fails once it exists', async () => {
    const file = path.join(dir, 'failed.json.gz')
    h.failChmod = true
    try {
      await expect(writeExportFile(file, encodeExport(exported.data))).rejects.toMatchObject({ code: 'EPERM' })
    } finally {
      h.failChmod = false
    }
    expect(await missing(file)).toBe(true)
  })
})

describe('runExport', () => {
  const now = new Date('2027-01-02T12:00:00Z')

  it('writes the snapshot, reads it back and loads it into a replay, with no problems', async () => {
    let closed = 0
    const open = async () => {
      const r = await openSupabaseReplay()
      return { db: r.db, close: async () => (closed++, r.close()) }
    }
    const run = await runExport(source.db, 'run.json.gz', open, { now, cwd: dir })
    const file = path.join(dir, 'run.json.gz')
    expect(run).toEqual({ file, bytes: (await stat(file)).size, counts: exported.counts, problems: [] })
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readExportFile(file)).toEqual(exported.data)
    expect(closed).toBe(1)
  }, 30_000)

  it('refuses a folder inside a repository before it reads the database', async () => {
    const untouched = new Proxy({}, { get: () => { throw new Error('the database was read') } }) as Kysely<any>
    await expect(runExport(untouched, 'backup.json.gz', openSupabaseReplay, { cwd: process.cwd() })).rejects.toThrow('is inside the git repository')
  })

  it('refuses a database without Supabase Auth, and writes nothing', async () => {
    const plain = await plainPostgres()
    try {
      await expect(runExport(plain, 'plain.json.gz', openSupabaseReplay, { now, cwd: dir })).rejects.toThrow('not a Supabase database')
    } finally {
      await plain.destroy()
    }
    expect(await missing(path.join(dir, 'plain.json.gz'))).toBe(true)
  }, 30_000)

  it("keeps the file and reports a problem when it won't load into the replay", async () => {
    const drifted = async () => {
      const r = await openSupabaseReplay()
      await r.exec('alter table public.tags drop column name')
      return r
    }
    const run = await runExport(source.db, 'drifted.json.gz', drifted, { now, cwd: dir })
    expect(run.problems).toEqual(['the check failed: [export] public.tags: no column name to load into'])
    expect(await readExportFile(run.file)).toEqual(exported.data)
  }, 30_000)
})
