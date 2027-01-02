import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { catalogRow, catalogSize, diffCatalogs, formatDrift, readCatalog, runDriftCheck, type Catalog, type Drift } from './drift'
import { inReadOnlySnapshot } from './readOnly'
import { openSupabaseReplay, type SupabaseReplay } from './testing/supabase'
import { Kysely, RawNode, sql, type KyselyPlugin } from 'kysely'

// Two replays of the old Supabase migrations: one stands for the migrations,
// the other for live, changed by hand the way the dashboard would.

let migrations: SupabaseReplay
let live: SupabaseReplay
let expected: Catalog

beforeAll(async () => {
  ;[migrations, live] = await Promise.all([openSupabaseReplay(), openSupabaseReplay()])
  expected = await readCatalog(migrations.db)
}, 60_000)

afterAll(async () => {
  await Promise.all([migrations?.close(), live?.close()])
})

const line = (d: Drift) => `${d.section} ${d.key} ${d.kind}${d.kind === 'differs' ? ` ${d.changes.map((c) => c.field).join(',')}` : ''}`

describe('readCatalog', () => {
  it('lists every part of the migrations, the same on two replays', async () => {
    expect(catalogSize(expected)).toEqual({
      tables: 9,
      columns: 54,
      constraints: 30,
      indexes: 32,
      policies: 39,
      functions: 13,
      triggers: 6,
      tableGrants: 36,
      columnGrants: 7,
      publication: 3,
      buckets: 1,
    })
    expect(diffCatalogs(await readCatalog(live.db), expected)).toEqual([])
  })

  it('names objects with their schema, whatever the session search_path', async () => {
    const trigger = expected.triggers.find((t) => t.key === 'auth.users on_auth_user_created')
    expect(trigger?.fields.def).toContain('EXECUTE FUNCTION public.handle_new_user()')
    await migrations.exec('set search_path to public, auth')
    try {
      expect(await readCatalog(migrations.db)).toEqual(expected)
    } finally {
      await migrations.exec('set search_path to default')
    }
  })

  it('reads grants as a set: granting again in another order changes nothing', async () => {
    const before = await readCatalog(live.db)
    await live.exec(`
      revoke execute on function public.is_approved() from anon;
      grant execute on function public.is_approved() to anon;
      revoke select on public.tags from authenticated;
      grant select on public.tags to authenticated;`)
    const [{ acl }] = await live.query<{ acl: string }>(`select proacl::text as acl from pg_proc where oid = 'public.is_approved()'::regprocedure`)
    expect(acl.indexOf('anon=')).toBeGreaterThan(acl.indexOf('service_role='))
    expect(await readCatalog(live.db)).toEqual(before)
  })

  it("leaves out MAINTAIN, which only Postgres 17's grant all gives", () => {
    const grants = expected.tableGrants.map((g) => g.fields.privileges).join(' ')
    expect(grants).toContain('TRUNCATE')
    expect(grants).not.toContain('MAINTAIN')
  })

  it('reads definitions only: rows in the tables change nothing', async () => {
    const before = await readCatalog(live.db)
    await live.exec(`
      insert into auth.users (id, email, raw_user_meta_data)
      values ('00000000-0000-4000-8000-00000000d001', 'drift@example.test', '{"full_name": "Drift"}');`)
    expect(await live.query(`select id from public.profiles where id = '00000000-0000-4000-8000-00000000d001'`)).toHaveLength(1)
    expect(await readCatalog(live.db)).toEqual(before)
    await live.exec(`delete from auth.users where id = '00000000-0000-4000-8000-00000000d001';`)
  })

  it('reports each kind of change made outside the migrations', async () => {
    const notesSelect = expected.policies.find((p) => p.key.startsWith('public.notes ') && p.fields.cmd === 'SELECT')!
    const notesSelectName = notesSelect.key.slice('public.notes '.length)
    const bucket = expected.buckets[0].key
    const fn = 'is_approved()'
    const [{ def }] = await live.query<{ def: string }>(`select pg_get_functiondef('public.is_approved()'::regprocedure) as def`)

    await live.exec(`
      drop policy "folders: members delete" on public.folders;
      create policy "tags: anyone reads" on public.tags for select using (true);
      alter policy "${notesSelectName}" on public.notes using (true);
      ${def.replace('AS $function$', 'AS $function$\n-- changed by hand\n')};
      revoke execute on function public.${fn} from service_role;
      alter table public.tags add column note text;
      alter table public.tags alter column name set default 'tag';
      create index tags_extra on public.tags (name);
      alter table public.tags add constraint tags_name_short check (char_length(name) < 100);
      drop trigger workspaces_immutable_type on public.workspaces;
      alter table public.profiles disable trigger profiles_guard_privileged_columns;
      revoke insert on public.tags from anon;
      grant select (name) on public.tags to anon;
      alter table public.tags disable row level security;
      alter publication supabase_realtime drop table public.tags;
      update storage.buckets set public = true where id = '${bucket}';
    `)
    const drift = diffCatalogs(await readCatalog(live.db), expected)

    expect(drift.map(line)).toEqual([
      'tables tags differs rls',
      'columns tags.name differs default',
      'columns tags.note only-on-live',
      'constraints tags tags_name_short only-on-live',
      'indexes tags tags_extra only-on-live',
      'policies public.folders folders: members delete missing-on-live',
      `policies ${notesSelect.key} differs qual`,
      'policies public.tags tags: anyone reads only-on-live',
      `functions ${fn} differs body_md5,grants`,
      'triggers public.profiles profiles_guard_privileged_columns differs enabled',
      'triggers public.workspaces workspaces_immutable_type missing-on-live',
      'tableGrants tags anon differs privileges',
      'columnGrants tags.name anon only-on-live',
      'publication supabase_realtime public.tags missing-on-live',
      `buckets ${bucket} differs public`,
    ])
    const grants = drift.find((d) => d.section === 'tableGrants')
    expect(grants).toMatchObject({ changes: [{ field: 'privileges' }] })
    if (grants?.kind !== 'differs') throw new Error('expected a change')
    expect(grants.changes[0].migrations).toContain('INSERT')
    expect(grants.changes[0].live).not.toContain('INSERT')
    expect(drift.find((d) => d.section === 'tables')).toMatchObject({ changes: [{ field: 'rls', live: 'false', migrations: 'true' }] })
  })
})

describe('runDriftCheck', () => {
  it('reads both sides, compares them, and closes the replay', async () => {
    let closed = 0
    const open = async () => {
      const r = await openSupabaseReplay()
      return { db: r.db, close: async () => (closed++, r.close()) }
    }
    const run = await runDriftCheck(migrations.db, open)
    expect(run.drift).toEqual([])
    expect(run.live).toEqual(expected)
    expect(run.expected).toEqual(expected)
    expect(closed).toBe(1)
  }, 30_000)

  it('refuses a database without Supabase Auth, before replaying anything', async () => {
    const { PGlite } = await import('@electric-sql/pglite')
    const { PGliteDialect } = await import('kysely-pglite-dialect')
    const plain = new Kysely<any>({ dialect: new PGliteDialect(await PGlite.create()) })
    let opened = false
    try {
      await expect(
        runDriftCheck(plain, async () => {
          opened = true
          return openSupabaseReplay()
        }),
      ).rejects.toThrow('not a Supabase database')
    } finally {
      await plain.destroy()
    }
    expect(opened).toBe(false)
  }, 30_000)
})

describe('inReadOnlySnapshot', () => {
  it('returns what the callback returns, inside a read-only, repeatable-read transaction', async () => {
    const settings = await inReadOnlySnapshot(migrations.db, async (trx) => {
      const { rows } = await sql<{ ro: string; iso: string }>`
        select current_setting('transaction_read_only') as ro, current_setting('transaction_isolation') as iso`.execute(trx)
      return rows[0]
    })
    expect(settings).toEqual({ ro: 'on', iso: 'repeatable read' })
  })

  it("refuses to run the callback when the transaction isn't read-only after all", async () => {
    // A dialect that lost the statement on the way: a plugin swaps it for a no-op.
    const dropsIt: KyselyPlugin = {
      transformQuery: ({ node }) =>
        RawNode.is(node) && node.sqlFragments.join('').startsWith('set transaction') ? RawNode.createWithSql('select 1') : node,
      transformResult: async ({ result }) => result,
    }
    let ran = false
    const run = inReadOnlySnapshot(migrations.db.withPlugin(dropsIt), async () => {
      ran = true
    })
    await expect(run).rejects.toThrow('the snapshot is not a read-only, repeatable-read transaction')
    expect(ran).toBe(false)
  })

  it('lets Postgres refuse any write in it', async () => {
    const write = inReadOnlySnapshot(migrations.db, (trx) => sql`create table public.written (id int)`.execute(trx))
    await expect(write).rejects.toMatchObject({ code: '25006' })
    expect(await migrations.query(`select to_regclass('public.written') as t`)).toEqual([{ t: null }])
  })
})

describe('catalogRow', () => {
  it('sorts a list by code unit, as the database would not: PUBLIC first, whatever the collation', () => {
    const a = catalogRow({ key: 'f()', grants: ['anon:EXECUTE', 'postgres:EXECUTE', 'PUBLIC:EXECUTE'], returns: 'boolean' })
    const b = catalogRow({ key: 'f()', grants: ['PUBLIC:EXECUTE', 'postgres:EXECUTE', 'anon:EXECUTE'], returns: 'boolean' })
    expect(a).toEqual({ key: 'f()', fields: { grants: 'PUBLIC:EXECUTE anon:EXECUTE postgres:EXECUTE', returns: 'boolean' } })
    expect(b).toEqual(a)
  })

  it('keeps none as none, an empty list as empty, and other values as text', () => {
    expect(catalogRow({ key: 1, qual: null, config: [], rls: true })).toEqual({ key: '1', fields: { qual: null, config: '', rls: 'true' } })
  })
})

describe('diffCatalogs and formatDrift', () => {
  const empty = (): Record<keyof Catalog, never[]> => ({
    tables: [],
    columns: [],
    constraints: [],
    indexes: [],
    policies: [],
    functions: [],
    triggers: [],
    tableGrants: [],
    columnGrants: [],
    publication: [],
    buckets: [],
  })

  it('treats a missing field as none, and orders by section, then key', () => {
    const a: Catalog = { ...empty(), indexes: [{ key: 'b', fields: {} }], tables: [{ key: 't', fields: { rls: null } }] }
    const b: Catalog = { ...empty(), indexes: [{ key: 'a', fields: {} }], tables: [{ key: 't', fields: {} }] }
    expect(diffCatalogs(a, b).map(line)).toEqual(['indexes a missing-on-live', 'indexes b only-on-live'])
  })

  it('prints each difference, with both sides of a changed field on one line each', () => {
    const lines = formatDrift([
      { section: 'policies', key: 'public.notes read', kind: 'differs', changes: [{ field: 'qual', live: 'true', migrations: 'is_member(\n   id)' }] },
      { section: 'columns', key: 'tags.note', kind: 'only-on-live' },
      { section: 'triggers', key: 'public.x t', kind: 'differs', changes: [{ field: 'def', live: null, migrations: 'CREATE' }] },
    ])
    expect(lines).toEqual([
      'policies: public.notes read (differs)',
      '    qual',
      '      live:       true',
      '      migrations: is_member( id)',
      'columns: tags.note (only on live)',
      'triggers: public.x t (differs)',
      '    def',
      '      live:       (none)',
      '      migrations: CREATE',
    ])
  })
})
