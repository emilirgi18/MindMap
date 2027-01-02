import 'server-only'
import { sql, type Kysely } from 'kysely'
import { isSupabase } from './migrateOps.ts'
import { inReadOnlySnapshot } from './readOnly.ts'

// The drift check (spec §10, DL-T29): live's catalog against the old Supabase
// migrations (000000 to 000014) replayed on PGlite. Both sides are read with
// the same queries, so a difference is a change made outside the migrations,
// in the dashboard or by hand, or a migration that never ran.
//
// It reads definitions only: names, types, SQL text, hashes and grants. No
// query touches a row of app data, so everything it returns is safe to print.
//
// The reads run with search_path set to pg_catalog alone, so every name in a
// definition comes out schema-qualified the same way on both sides. Lists
// (grants, roles, settings) come back as arrays and are sorted here, not in
// SQL: live sorts text by its collation, case-insensitively, and PGlite by
// byte, so an ORDER BY there put PUBLIC in different places (DL-T29's first
// live run).

/** Each part of the catalog, and the query that lists it. Every query returns a unique `key`, and text or text[] fields. */
const SECTIONS = {
  tables: `
    select c.relname as key, c.relkind::text as kind, c.relrowsecurity::text as rls,
      c.relforcerowsecurity::text as force_rls, c.relreplident::text as replica_identity
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')`,
  columns: `
    select c.relname || '.' || a.attname as key, format_type(a.atttypid, a.atttypmod) as type,
      (not a.attnotnull)::text as nullable, pg_get_expr(d.adbin, d.adrelid) as "default",
      a.attgenerated::text as generated, a.attidentity::text as identity
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
      and a.attnum > 0 and not a.attisdropped`,
  // Newer Postgres also lists each NOT NULL here (contype 'n'); columns cover those.
  constraints: `
    select c.relname || ' ' || con.conname as key, con.contype::text as type, pg_get_constraintdef(con.oid) as def
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    where con.connamespace = 'public'::regnamespace and con.contype <> 'n'`,
  indexes: `
    select tablename || ' ' || indexname as key, indexdef as def
    from pg_indexes where schemaname = 'public'`,
  policies: `
    select schemaname || '.' || tablename || ' ' || policyname as key, permissive, roles::text[] as roles, cmd,
      qual, with_check
    from pg_policies where schemaname in ('public', 'storage', 'realtime')`,
  // The body as a hash; a function an extension owns (pg_trgm's) is left out.
  functions: `
    select p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as key,
      pg_get_function_result(p.oid) as returns, l.lanname as language, p.prosecdef::text as security_definer,
      p.provolatile::text as volatility, coalesce(p.proconfig, '{}')::text[] as config,
      md5(p.prosrc) as body_md5,
      array(
        select coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') || ':' || a.privilege_type
        from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a)::text[] as grants
    from pg_proc p
    join pg_language l on l.oid = p.prolang
    where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
  // Triggers on public's tables, and those elsewhere (auth.users) that call a public function.
  triggers: `
    select n.nspname || '.' || c.relname || ' ' || t.tgname as key, pg_get_triggerdef(t.oid) as def,
      t.tgenabled::text as enabled
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    where not t.tgisinternal and (c.relnamespace = 'public'::regnamespace or p.pronamespace = 'public'::regnamespace)`,
  // MAINTAIN is new in Postgres 17, where `grant all` includes it, so it is
  // left out: the two sides may run different versions.
  tableGrants: `
    select c.relname || ' ' || coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') as key,
      array_agg(a.privilege_type)::text[] as privileges
    from pg_class c
    cross join lateral aclexplode(c.relacl) a
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
      and a.privilege_type <> 'MAINTAIN'
    group by 1`,
  columnGrants: `
    select c.relname || '.' || att.attname || ' ' || coalesce(nullif(a.grantee::regrole::text, '-'), 'PUBLIC') as key,
      array_agg(a.privilege_type)::text[] as privileges
    from pg_class c
    join pg_attribute att on att.attrelid = c.oid
    cross join lateral aclexplode(att.attacl) a
    where c.relnamespace = 'public'::regnamespace
    group by 1`,
  publication: `
    select pubname || ' ' || schemaname || '.' || tablename as key
    from pg_publication_tables where pubname = 'supabase_realtime'`,
  buckets: `
    select id as key, coalesce(public::text, '') as public, coalesce(file_size_limit::text, '') as file_size_limit,
      coalesce(allowed_mime_types, '{}')::text[] as allowed_mime_types
    from storage.buckets`,
} as const

export type SectionName = keyof typeof SECTIONS
export const SECTION_NAMES = Object.keys(SECTIONS) as SectionName[]

export interface CatalogRow {
  readonly key: string
  readonly fields: Readonly<Record<string, string | null>>
}

export type Catalog = Readonly<Record<SectionName, readonly CatalogRow[]>>

/** A catalog query's row as text fields; a list is sorted by code unit, whatever the database's collation. */
export function catalogRow(row: Record<string, unknown>): CatalogRow {
  const { key, ...rest } = row
  const fields: Record<string, string | null> = {}
  for (const [name, value] of Object.entries(rest)) {
    if (value === null || value === undefined) fields[name] = null
    else if (Array.isArray(value)) fields[name] = value.map(String).sort().join(' ')
    else fields[name] = String(value)
  }
  return { key: String(key), fields }
}

/** The catalog of a Supabase database, live or replayed, in one read-only snapshot. */
export async function readCatalog(db: Kysely<any>): Promise<Catalog> {
  return inReadOnlySnapshot(db, async (trx) => {
    await sql`set local search_path to pg_catalog`.execute(trx)
    const catalog = {} as Record<SectionName, CatalogRow[]>
    for (const name of SECTION_NAMES) {
      const { rows } = await sql.raw<Record<string, unknown>>(SECTIONS[name]).execute(trx)
      catalog[name] = rows.map(catalogRow).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    }
    return catalog
  })
}

export interface FieldChange {
  readonly field: string
  readonly live: string | null
  readonly migrations: string | null
}

export type Drift =
  | { readonly section: SectionName; readonly key: string; readonly kind: 'only-on-live' | 'missing-on-live' }
  | { readonly section: SectionName; readonly key: string; readonly kind: 'differs'; readonly changes: readonly FieldChange[] }

/** What live has that the migrations don't, what it lacks, and what differs, section by section. */
export function diffCatalogs(live: Catalog, migrations: Catalog): Drift[] {
  const drift: Drift[] = []
  for (const section of SECTION_NAMES) {
    const ours = new Map(migrations[section].map((row) => [row.key, row]))
    const theirs = new Map(live[section].map((row) => [row.key, row]))
    const keys = [...new Set([...theirs.keys(), ...ours.keys()])].sort()
    for (const key of keys) {
      const a = theirs.get(key)
      const b = ours.get(key)
      if (!b) drift.push({ section, key, kind: 'only-on-live' })
      else if (!a) drift.push({ section, key, kind: 'missing-on-live' })
      else {
        const fields = [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])].sort()
        const changes = fields
          .filter((field) => (a.fields[field] ?? null) !== (b.fields[field] ?? null))
          .map((field) => ({ field, live: a.fields[field] ?? null, migrations: b.fields[field] ?? null }))
        if (changes.length > 0) drift.push({ section, key, kind: 'differs', changes })
      }
    }
  }
  return drift
}

const KIND_WORDS = { 'only-on-live': 'only on live', 'missing-on-live': 'missing on live', differs: 'differs' } as const

const shown = (value: string | null) => (value === null ? '(none)' : value.replace(/\s+/g, ' ').trim())

/** The differences as lines to print. */
export function formatDrift(drift: readonly Drift[]): string[] {
  const lines: string[] = []
  for (const d of drift) {
    lines.push(`${d.section}: ${d.key} (${KIND_WORDS[d.kind]})`)
    if (d.kind === 'differs') {
      for (const c of d.changes) {
        lines.push(`    ${c.field}`)
        lines.push(`      live:       ${shown(c.live)}`)
        lines.push(`      migrations: ${shown(c.migrations)}`)
      }
    }
  }
  return lines
}

/** A replay of the Supabase migrations to compare with (`testing/supabase.ts`), closed after use. */
export interface Replay {
  readonly db: Kysely<any>
  close(): Promise<void>
}

/** The whole check: live's catalog, then a replay's, and what differs. Throws when `db` isn't a Supabase database. */
export async function runDriftCheck(
  db: Kysely<any>,
  openReplay: () => Promise<Replay>,
): Promise<{ live: Catalog; expected: Catalog; drift: Drift[] }> {
  if (!(await inReadOnlySnapshot(db, (trx) => isSupabase(trx)))) {
    throw new Error('[drift] this database has no auth.users: it is not a Supabase database')
  }
  const live = await readCatalog(db)
  const replay = await openReplay()
  try {
    const expected = await readCatalog(replay.db)
    return { live, expected, drift: diffCatalogs(live, expected) }
  } finally {
    await replay.close()
  }
}

/** How many rows each section holds, for the summary line. */
export function catalogSize(catalog: Catalog): Record<SectionName, number> {
  const size = {} as Record<SectionName, number>
  for (const name of SECTION_NAMES) size[name] = catalog[name].length
  return size
}
