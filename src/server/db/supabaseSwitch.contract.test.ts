import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Migrator } from 'kysely/migration'
import { reverseSwitch, withBaselineMarked, withSupabaseSteps } from './migrateOps'
import { MIGRATION_SCHEMA, createMigrator } from './migrator'
import { migrations } from './migrations'
import { openSupabaseReplay, type SupabaseReplay } from './testing/supabase'
import { testId } from './testing/rows'

// The live path on a stand-in for live: PGlite with the old Supabase
// migrations replayed, then the baseline recorded, expand, switch, a refused
// and a real reverse switch, the switch again and the clean-up, each with its
// Supabase step. It checks the catalog each step leaves and the data mapping.

const U = { owner: testId('s-owner'), dm: testId('s-dm'), player: testId('s-player'), late: testId('s-late') }
const W = { campaign: testId('s-campaign') }
const N = { open: testId('s-open'), secret: testId('s-secret'), later: testId('s-later') }
const STAMP = '2026-11-01 10:00:00+00'

/** Everything the switch and its reverse touch, in a form to compare. */
async function catalog(r: SupabaseReplay) {
  // Rows as pg_catalog gives them; the tests compare them whole.
  const rows = (sql: string) => r.query<Record<string, any>>(sql)
  return {
    policies: await rows(`
      select schemaname, tablename, policyname, permissive, roles::text as roles, cmd, qual, with_check
      from pg_policies where schemaname in ('public', 'storage', 'realtime') order by 1, 2, 3`),
    functions: await rows(`
      select p.proname, pg_get_functiondef(p.oid) as def,
        array(select coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') || ':' || a.privilege_type
              from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a order by 1) as acl
      from pg_proc p
      where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
        and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      order by 1`),
    triggers: await rows(`
      select pg_get_triggerdef(t.oid) as def from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where not t.tgisinternal and p.pronamespace = 'public'::regnamespace order by 1`),
    tableGrants: await rows(`
      select c.relname, a.grantee::regrole::text as grantee, a.privilege_type
      from pg_class c cross join lateral aclexplode(c.relacl) a
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
      order by 1, 2, 3`),
    columnGrants: await rows(`
      select c.relname, att.attname, a.grantee::regrole::text as grantee, a.privilege_type
      from pg_class c join pg_attribute att on att.attrelid = c.oid
      cross join lateral aclexplode(att.attacl) a
      where c.relnamespace = 'public'::regnamespace and a.grantee in ('anon'::regrole, 'authenticated'::regrole)
      order by 1, 2, 3, 4`),
    constraints: await rows(`
      select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def
      from pg_constraint where connamespace = 'public'::regnamespace order by 1, 2`),
    rls: await rows(`
      select relname from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity order by 1`),
  }
}

const count = async (r: SupabaseReplay, sql: string) => (await r.query<{ n: number }>(`select (${sql})::int as n`))[0].n
const ranKysely = async (r: SupabaseReplay) =>
  (await r.query<{ name: string }>(`select name from ${MIGRATION_SCHEMA}.kysely_migration order by name`)).map((x) => x.name)
const ranSupabase = async (r: SupabaseReplay) =>
  (await r.query<{ version: string }>(`select version from supabase_migrations.schema_migrations order by 1`)).map((x) => x.version)

async function migrate(migrator: Migrator, to?: string) {
  const { error } = await (to ? migrator.migrateTo(to) : migrator.migrateToLatest())
  if (error) throw error
}

describe('the data-layer migrations on a replay of the Supabase database', () => {
  let r: SupabaseReplay
  let migrator: Migrator
  let before: Awaited<ReturnType<typeof catalog>>
  let expanded: Awaited<ReturnType<typeof catalog>>

  beforeAll(async () => {
    r = await openSupabaseReplay()
    // Sign-ups through the old trigger: each gets a profile and a personal workspace.
    await r.exec(`
      insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at) values
        ('${U.owner}', 'owner@example.test', '{"full_name": "Owner", "avatar_url": "https://img.test/o.png"}', now()),
        ('${U.dm}', 'dm@example.test', '{"name": "DM", "picture": "https://img.test/d.png"}', now()),
        ('${U.player}', 'player@example.test', '{}', null);
      update public.profiles set approved = true;
      insert into public.workspaces (id, owner_id, type, name) values ('${W.campaign}', '${U.owner}', 'campaign', 'Campaign');
      insert into public.workspace_members (workspace_id, user_id, role) values
        ('${W.campaign}', '${U.owner}', 'owner'), ('${W.campaign}', '${U.dm}', 'dm'), ('${W.campaign}', '${U.player}', 'player');
      insert into public.notes (id, workspace_id, title, dm_only, updated_at) values
        ('${N.open}', '${W.campaign}', 'Open', false, '${STAMP}'),
        ('${N.secret}', '${W.campaign}', 'Secret', true, '${STAMP}'),
        ('${N.later}', '${W.campaign}', 'Later', false, '${STAMP}');
    `)
    before = await catalog(r)
    migrator = createMigrator(r.db, await withSupabaseSteps(await withBaselineMarked(r.db, migrations), r.root))
  }, 120_000)

  afterAll(async () => {
    await r?.close()
  })

  it('starts where live is: 39 policies, 13 functions, 6 triggers, open grants', () => {
    expect(before.policies).toHaveLength(39)
    expect(before.functions).toHaveLength(13)
    expect(before.triggers).toHaveLength(6)
    expect(before.tableGrants.length).toBeGreaterThan(0)
    expect(before.constraints.map((c) => c.conname)).toContain('profiles_id_fkey')
  })

  it('expand: records the baseline, adds the new parts and closes them to the browser', async () => {
    await migrate(migrator, '0002_expand')
    expect(await ranKysely(r)).toEqual(['0001_baseline', '0002_expand'])
    expect(await ranSupabase(r)).toContain('20240101000015')

    const now = await catalog(r)
    // Additive: everything the old app relies on is still there.
    expect(now.functions).toEqual(before.functions)
    expect(now.triggers).toEqual(before.triggers)
    expect(now.policies).toEqual(expect.arrayContaining(before.policies))
    expect(now.policies.map((p) => p.policyname).filter((n) => n.startsWith('collab: claim'))).toEqual([
      'collab: claim receive',
      'collab: claim send',
    ])
    // Better Auth's tables: RLS on, nothing granted to the browser roles.
    expect(now.rls).toEqual([])
    expect(now.tableGrants.filter((g) => ['session', 'account', 'verification'].includes(g.relname))).toEqual([])
    expect(now.constraints.map((c) => c.conname)).not.toContain('profiles_id_fkey')
    // Kysely's own tables are in a schema the browser roles can't use.
    expect(await count(r, `select count(*) from pg_namespace where nspname = '${MIGRATION_SCHEMA}' and has_schema_privilege('anon', oid, 'USAGE')`)).toBe(0)
    // New tables get no browser grants from now on.
    await r.exec(`create table public.probe (x int)`)
    expect(await count(r, `select count(*) from aclexplode((select relacl from pg_class where relname = 'probe')) a where a.grantee = 'anon'::regrole`)).toBe(0)
    await r.exec(`drop table public.probe`)

    const profiles = await r.query<{ id: string; email_verified: boolean; image: string | null; same: boolean }>(
      `select id, email_verified, image, updated_at = created_at as same from public.profiles order by email`,
    )
    expect(profiles).toEqual([
      { id: U.dm, email_verified: true, image: 'https://img.test/d.png', same: true },
      { id: U.owner, email_verified: true, image: 'https://img.test/o.png', same: true },
      { id: U.player, email_verified: false, image: null, same: true },
    ])
    expanded = now
  })

  it('expand: keeps the old sign-up trigger working', async () => {
    await r.exec(`insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
      values ('${U.late}', 'late@example.test', '{"avatar_url": "https://img.test/l.png"}', now())`)
    expect(await count(r, `select count(*) from public.workspaces where owner_id = '${U.late}' and type = 'personal'`)).toBe(1)
    expect(await count(r, `select count(*) from public.profiles where id = '${U.late}' and not email_verified`)).toBe(1)
  })

  it('switch: drops every browser path, renames the values and copies restricted', async () => {
    await migrate(migrator, '0003_switch')
    expect(await ranKysely(r)).toEqual(['0001_baseline', '0002_expand', '0003_switch'])
    expect(await ranSupabase(r)).toContain('20240101000016')

    const now = await catalog(r)
    expect(now.policies.map((p) => `${p.schemaname} ${p.policyname}`)).toEqual([
      'realtime collab: claim receive',
      'realtime collab: claim send',
    ])
    expect(now.functions).toEqual([])
    expect(now.triggers).toEqual([])
    expect(now.tableGrants).toEqual([])
    expect(now.columnGrants).toEqual([])
    expect(now.rls).toEqual([])

    const roles = await r.query<{ user_id: string; role: string }>(
      `select user_id, role from public.workspace_members where workspace_id = '${W.campaign}' order by role`,
    )
    expect(roles).toEqual([
      { user_id: U.dm, role: 'admin' },
      { user_id: U.player, role: 'editor' },
      { user_id: U.owner, role: 'owner' },
    ])
    expect(await count(r, `select count(*) from public.workspaces where type = 'campaign'`)).toBe(0)
    expect(await count(r, `select count(*) from public.workspaces where type = 'shared'`)).toBe(1)
    const notes = await r.query<{ id: string; restricted: boolean; untouched: boolean }>(
      `select id, restricted, updated_at = '${STAMP}' as untouched from public.notes order by title`,
    )
    expect(notes).toEqual([
      { id: N.later, restricted: false, untouched: true },
      { id: N.open, restricted: false, untouched: true },
      { id: N.secret, restricted: true, untouched: true },
    ])
    // The late sign-up got what the expand gave the others.
    expect(await count(r, `select count(*) from public.profiles where id = '${U.late}' and email_verified and image is not null`)).toBe(1)
    // Only the new names pass the CHECKs now.
    await expect(r.exec(`update public.workspace_members set role = 'dm' where user_id = '${U.dm}'`)).rejects.toThrow(/workspace_members_role_check/)
    await expect(r.exec(`update public.workspaces set type = 'campaign' where id = '${W.campaign}'`)).rejects.toThrow(/workspaces_type_check/)
    await expect(r.exec(`update public.invites set role = 'admin'`)).resolves.toBeUndefined() // no invites, nothing checked
  })

  it('reverse switch: refuses, changing nothing, when the old rules cannot hold the data', async () => {
    await r.exec(`
      insert into public.workspace_members (workspace_id, user_id, role) values ('${W.campaign}', '${U.late}', 'viewer');
      update public.workspace_members set role = 'admin' where user_id = '${U.player}';`)
    await expect(reverseSwitch(r.db, r.root)).rejects.toMatchObject({
      cause: { message: expect.stringMatching(new RegExp(`viewer ${U.late} in workspace ${W.campaign}.*workspace ${W.campaign} has 2 admins`)) },
    })
    expect((await catalog(r)).functions).toEqual([])
    expect(await count(r, `select count(*) from public.workspace_members where role = 'viewer'`)).toBe(1)
    await r.exec(`
      delete from public.workspace_members where role = 'viewer';
      update public.workspace_members set role = 'editor' where user_id = '${U.player}';`)
  })

  it('reverse switch: brings back the expanded state the old app ran on', async () => {
    // The new app restricted a note after the cut-over.
    await r.exec(`update public.notes set restricted = true where id = '${N.later}'`)
    await reverseSwitch(r.db, r.root)

    const now = await catalog(r)
    expect(now.policies).toEqual(expanded.policies)
    expect(now.functions).toEqual(expanded.functions)
    expect(now.triggers).toEqual(expanded.triggers)
    expect(now.tableGrants).toEqual(expanded.tableGrants)
    expect(now.columnGrants).toEqual(expanded.columnGrants)
    expect(now.constraints).toEqual(expanded.constraints)
    expect(now.rls).toEqual(expanded.rls)

    expect(
      await r.query(`select role from public.workspace_members where workspace_id = '${W.campaign}' order by role`),
    ).toEqual([{ role: 'dm' }, { role: 'owner' }, { role: 'player' }])
    expect(await count(r, `select count(*) from public.workspaces where type = 'campaign'`)).toBe(1)
    expect(await r.query(`select title, dm_only from public.notes order by title`)).toEqual([
      { title: 'Later', dm_only: true },
      { title: 'Open', dm_only: false },
      { title: 'Secret', dm_only: true },
    ])
    expect(await ranKysely(r)).toEqual(['0001_baseline', '0002_expand'])
    expect(await ranSupabase(r)).not.toContain('20240101000016')

    // A second run changes nothing.
    await reverseSwitch(r.db, r.root)
    expect(await catalog(r)).toEqual(now)
  })

  it('switch again, then clean-up: dm_only goes, and the reverse refuses after it', async () => {
    await migrate(migrator, '0003_switch')
    expect((await catalog(r)).functions).toEqual([])
    expect(await count(r, `select count(*) from public.notes where restricted`)).toBe(2)

    await migrate(migrator)
    expect(await ranKysely(r)).toEqual(['0001_baseline', '0002_expand', '0003_switch', '0004_cleanup'])
    expect(await ranSupabase(r)).toEqual(expect.arrayContaining(['20240101000015', '20240101000016', '20240101000017']))
    expect(await count(r, `select count(*) from information_schema.columns where table_name = 'notes' and column_name = 'dm_only'`)).toBe(0)
    expect(await r.query(`select relname, relreplident from pg_class where relname in ('note_links', 'tags') order by 1`)).toEqual([
      { relname: 'note_links', relreplident: 'd' },
      { relname: 'tags', relreplident: 'd' },
    ])
    const indexes = (await r.query<{ indexname: string }>(`select indexname from pg_indexes where tablename = 'notes' and indexname like '%trgm%'`)).map((i) => i.indexname)
    expect(indexes).toEqual(['idx_notes_title_lower_trgm'])

    await expect(reverseSwitch(r.db, r.root)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/clean-up has run/) } })
  })
})
