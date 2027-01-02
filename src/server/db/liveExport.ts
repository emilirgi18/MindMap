import 'server-only'
import { chmod, lstat, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { sql, type Kysely } from 'kysely'
import type { Replay } from './drift.ts'
import { isSupabase } from './migrateOps.ts'
import { inReadOnlySnapshot } from './readOnly.ts'
import { describeError } from './scriptOutput.ts'

// The backup before the cut-over (spec §10, DL-T29): every table in public
// but Better Auth's secrets, and of Supabase Auth only the columns the account
// import (DL-T30) needs, read in one read-only snapshot and written as gzip JSON.
//
// The file holds member data (emails, names, note text), so it goes to a
// folder the user picks outside any git repository, with file mode 600, and
// nothing here prints a row. The rehearsal (DL-T31) loads it into PGlite.

export const EXPORT_FORMAT = 'mindmap-supabase-export'
export const EXPORT_VERSION = 1
export const EXPORT_SUFFIX = '.json.gz'

/** Supabase Auth's columns in the export: no passwords, tokens or sessions. */
export const AUTH_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'auth.users': ['id', 'email', 'raw_user_meta_data'],
  'auth.identities': ['user_id', 'provider', 'provider_id', 'identity_data'],
}

/**
 * Better Auth's secrets, never in a backup (DL-T34): session tokens, sign-in
 * state, and the Google tokens and any password on each account. Before the
 * cut-over these tables are empty or hold ids only; after it they hold live
 * tokens. A restore signs everyone out, and the account rows still say whose
 * Google account is whose.
 */
export const OMITTED_TABLES: readonly string[] = ['public.session', 'public.verification']
export const OMITTED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  'public.account': ['access_token', 'refresh_token', 'id_token', 'password'],
}

export interface ExportedTable {
  /** In the table's own order. */
  readonly columns: readonly string[]
  /** Each row as Postgres's `to_jsonb` gives it, so the types load back as they were. */
  readonly rows: readonly Record<string, unknown>[]
}

export interface LiveExport {
  readonly format: typeof EXPORT_FORMAT
  readonly version: typeof EXPORT_VERSION
  readonly exportedAt: string
  /** Keyed `schema.table`. */
  readonly tables: Readonly<Record<string, ExportedTable>>
}

export type TableCounts = Readonly<Record<string, number>>

/** The file isn't an export this code wrote. */
export class ExportFormatError extends Error {
  override readonly name = 'ExportFormatError'
}

/** The export can't be written there. */
export class ExportPathError extends Error {
  override readonly name = 'ExportPathError'
}

const table = (name: string) => sql.table(name)

async function columnsOf(db: Kysely<any>, schema: string, name: string) {
  const { rows } = await sql<{ name: string; generated: string }>`
    select a.attname as name, a.attgenerated::text as generated
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relname = ${name} and a.attnum > 0 and not a.attisdropped
    order by a.attnum`.execute(db)
  return rows
}

/**
 * Every table in public but OMITTED_TABLES, and the auth columns, with each table's row count,
 * from one read-only snapshot. The counts come from `count(*)` in the same
 * snapshot, and must match the rows read.
 */
export async function readExport(db: Kysely<any>, now: Date = new Date()): Promise<{ data: LiveExport; counts: TableCounts }> {
  return inReadOnlySnapshot(db, async (trx) => {
    const { rows: publicTables } = await sql<{ name: string }>`
      select c.relname as name from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      order by 1`.execute(trx)
    const wanted: [string, readonly string[] | null][] = [
      ...publicTables.map((t): [string, null] => [`public.${t.name}`, null]).filter(([name]) => !OMITTED_TABLES.includes(name)),
      ...Object.entries(AUTH_COLUMNS),
    ]

    const tables: Record<string, ExportedTable> = {}
    const counts: Record<string, number> = {}
    for (const [name, only] of wanted) {
      const [schema, rel] = name.split('.')
      const omitted = OMITTED_COLUMNS[name] ?? []
      const columns = only ?? (await columnsOf(trx, schema, rel)).map((c) => c.name).filter((c) => !omitted.includes(c))
      const picked = sql`select ${sql.join(columns.map((c) => sql.ref(c)))} from ${table(name)}`
      const { rows } = await sql<{ row: Record<string, unknown> }>`select to_jsonb(t) as "row" from (${picked}) t`.execute(trx)
      const { rows: counted } = await sql<{ n: number }>`select count(*)::int as n from ${table(name)}`.execute(trx)
      if (counted[0].n !== rows.length) throw new Error(`[export] ${name}: read ${rows.length} rows of ${counted[0].n}`)
      tables[name] = { columns, rows: rows.map((r) => r.row) }
      counts[name] = counted[0].n
    }
    return { data: { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: now.toISOString(), tables }, counts }
  })
}

export function encodeExport(data: LiveExport): Uint8Array {
  return gzipSync(Buffer.from(JSON.stringify(data), 'utf8'))
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads an export back, checking its shape. An error names what's wrong, never a value. */
export function decodeExport(bytes: Uint8Array): LiveExport {
  let parsed: unknown
  try {
    parsed = JSON.parse(gunzipSync(bytes).toString('utf8'))
  } catch {
    throw new ExportFormatError('[export] not gzip JSON')
  }
  if (!isObject(parsed) || parsed.format !== EXPORT_FORMAT) throw new ExportFormatError(`[export] not a ${EXPORT_FORMAT} file`)
  if (parsed.version !== EXPORT_VERSION) throw new ExportFormatError(`[export] version ${String(parsed.version)}, expected ${EXPORT_VERSION}`)
  if (typeof parsed.exportedAt !== 'string' || !isObject(parsed.tables)) throw new ExportFormatError('[export] no exportedAt or tables')
  for (const [name, t] of Object.entries(parsed.tables)) {
    const ok =
      isObject(t) &&
      Array.isArray(t.columns) &&
      t.columns.every((c) => typeof c === 'string') &&
      Array.isArray(t.rows) &&
      t.rows.every(isObject)
    if (!ok || !/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*$/.test(name)) throw new ExportFormatError(`[export] table ${JSON.stringify(name)} is malformed`)
  }
  return parsed as unknown as LiveExport
}

export function countsOf(data: LiveExport): TableCounts {
  return Object.fromEntries(Object.entries(data.tables).map(([name, t]) => [name, t.rows.length]))
}

/** Each table whose count differs, or that one side lacks. Empty when they agree. */
export function compareCounts(live: TableCounts, other: TableCounts, otherName: string): string[] {
  const names = [...new Set([...Object.keys(live), ...Object.keys(other)])].sort()
  return names
    .filter((name) => live[name] !== other[name])
    .map((name) => `${name}: ${live[name] ?? 'none'} on live, ${other[name] ?? 'none'} ${otherName}`)
}

/**
 * Loads an export into a database with the same tables (a replay of the
 * Supabase migrations), in one transaction. No trigger runs, so rows go in as
 * they were (the old sign-up trigger would add a profile per user), and
 * foreign keys aren't checked, so the tables can go in any order: the rows
 * come from a database where they held. Needs a superuser, which PGlite's
 * user is. A column the target lacks is refused, not dropped.
 */
export async function loadExport(db: Kysely<any>, data: LiveExport): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx)
    for (const [name, t] of Object.entries(data.tables)) {
      const [schema, rel] = name.split('.')
      const target = await columnsOf(trx, schema, rel)
      if (target.length === 0) throw new Error(`[export] ${name}: no such table to load into`)
      const missing = t.columns.filter((c) => !target.some((col) => col.name === c))
      if (missing.length > 0) throw new Error(`[export] ${name}: no column ${missing.join(', ')} to load into`)
      if (t.rows.length === 0) continue
      const columns = t.columns.filter((c) => target.find((col) => col.name === c)!.generated === '')
      const list = sql.join(columns.map((c) => sql.ref(c)))
      await sql`
        insert into ${table(name)} (${list})
        select ${list} from jsonb_populate_recordset(null::${table(name)}, ${JSON.stringify(t.rows)}::jsonb)`.execute(trx)
    }
  })
}

const exists = async (file: string) =>
  lstat(file).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return false
      throw err
    },
  )

/** The nearest folder at or above `dir` that holds a `.git`, if any. */
async function repositoryAround(dir: string): Promise<string | null> {
  for (let d = dir; ; d = path.dirname(d)) {
    if (await exists(path.join(d, '.git'))) return d
    if (path.dirname(d) === d) return null
  }
}

/**
 * Where to write the export: an absolute path to a new `*.json.gz` file in a
 * folder that exists and isn't inside any git repository (this one, its main
 * checkout or another), following symbolic links.
 */
export async function exportTarget(out: string, cwd: string = process.cwd()): Promise<string> {
  const wanted = path.resolve(cwd, out)
  if (!wanted.endsWith(EXPORT_SUFFIX)) throw new ExportPathError(`[export] the file name must end in ${EXPORT_SUFFIX}`)
  let dir: string
  try {
    dir = await realpath(path.dirname(wanted))
  } catch {
    throw new ExportPathError(`[export] the folder ${path.dirname(wanted)} doesn't exist`)
  }
  const repo = await repositoryAround(dir)
  if (repo) throw new ExportPathError(`[export] ${dir} is inside the git repository at ${repo}; pick a folder outside any repository`)
  const file = path.join(dir, path.basename(wanted))
  if (await exists(file)) throw new ExportPathError(`[export] ${file} already exists`)
  return file
}

/**
 * Writes a new file readable by its owner only (mode 600), never over an
 * existing one. If anything fails once the file exists, it is removed, so a
 * half-written or readable-by-others file never stays.
 */
export async function writeExportFile(file: string, bytes: Uint8Array): Promise<void> {
  try {
    await writeFile(file, bytes, { mode: 0o600, flag: 'wx' })
    await chmod(file, 0o600)
    const mode = (await stat(file)).mode & 0o777
    if (mode !== 0o600) throw new Error(`[export] ${file} has mode ${mode.toString(8)}, not 600`)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') await rm(file, { force: true })
    throw error
  }
}

export async function readExportFile(file: string): Promise<LiveExport> {
  return decodeExport(await readFile(file))
}

export interface ExportRun {
  readonly file: string
  readonly bytes: number
  /** From the snapshot. */
  readonly counts: TableCounts
  /** Empty when the file reads back and loads into a replay with the same counts. */
  readonly problems: readonly string[]
}

/**
 * The whole export, in this order: the path is checked before the database is
 * touched; the snapshot is read and written; the file is read back and loaded
 * into a fresh replay, and both counts are compared with the snapshot's.
 *
 * It throws only while nothing is on disk. Once the file is written, a failed
 * check becomes a problem in the result, and the file stays for a look.
 */
export async function runExport(
  db: Kysely<any>,
  out: string,
  openReplay: () => Promise<Replay>,
  { now = new Date(), cwd = process.cwd() }: { now?: Date; cwd?: string } = {},
): Promise<ExportRun> {
  const file = await exportTarget(out, cwd)
  if (!(await inReadOnlySnapshot(db, (trx) => isSupabase(trx)))) {
    throw new Error('[export] this database has no auth.users: it is not a Supabase database')
  }
  const { data, counts } = await readExport(db, now)
  const bytes = encodeExport(data)
  await writeExportFile(file, bytes)

  const problems: string[] = []
  try {
    const back = await readExportFile(file)
    problems.push(...compareCounts(counts, countsOf(back), 'in the file'))
    const replay = await openReplay()
    try {
      await loadExport(replay.db, back)
      problems.push(...compareCounts(counts, (await readExport(replay.db)).counts, 'loaded into PGlite'))
    } finally {
      await replay.close()
    }
  } catch (error) {
    problems.push(`the check failed: ${describeError(error)}`)
  }
  return { file, bytes: bytes.length, counts, problems }
}
