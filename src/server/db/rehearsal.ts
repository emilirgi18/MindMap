import 'server-only'
import { sql, type Kysely } from 'kysely'
import type { Migrator } from 'kysely/migration'
import { accessTotals, compareAccess, formatComparison, isSameAccess, readAccessBefore, type AccessList } from './accessCheck.ts'
import { applyAccountImport, planAccountImport, planProblems } from './accountImport.ts'
import { diffCatalogs, formatDrift, readCatalog, type Catalog, type Replay } from './drift.ts'
import { compareCounts, countsOf, loadExport, readExport, type LiveExport } from './liveExport.ts'
import { reverseSwitch, withBaselineMarked, withSupabaseSteps } from './migrateOps.ts'
import { MIGRATION_SCHEMA, createMigrator } from './migrator.ts'
import { migrations } from './migrations/index.ts'
import { describeError } from './scriptOutput.ts'

// The cut-over rehearsal (spec §10, DL-T31), on a replay of the Supabase
// database loaded with the backup export. It runs the live sequence in order
// and stops at the first step whose check fails:
//
//   load, drift, baseline, expand, import, before list, switch, import again,
//   after list, reverse switch, before list again
//
// Each step checks what it leaves: the counts after the load, the account
// rows, the data the switch and its reverse change (only the values they are
// meant to), the catalog after the reverse (the expanded one again), and the
// access lists (the after list and the second before list both the same as
// the first). Nothing is written anywhere but the replay, which is in memory.
// The reports hold counts and names of tables and columns, never a value.

/** A replay of the Supabase migrations (`testing/supabase.ts`), closed after use. */
export interface RehearsalReplay extends Replay {
  /** The repository root, where the Supabase steps and the reverse switch are read from. */
  readonly root: string
}

/** The after list: `readAccessAfter` from src/server/services/accessAfter.ts, passed in so this module needs no app code. */
export type ReadAccessAfter = (db: Kysely<any>, now: Date) => Promise<AccessList>

export interface StepReport {
  readonly step: string
  readonly lines: readonly string[]
}

export interface RehearsalResult {
  /** The steps that passed, in order. */
  readonly passed: readonly StepReport[]
  /** The step that failed and why, or null when every step passed. */
  readonly stopped: StepReport | null
}

/** A `table.column` a step may change, and the value pairs (before, after) it may change it between. */
export type AllowedChanges = Readonly<Record<string, readonly (readonly [unknown, unknown])[]>>

/** What the switch changes: the new role and type names, and restricted copied from dm_only. */
export const SWITCH_CHANGES: AllowedChanges = {
  'public.workspace_members.role': [
    ['dm', 'admin'],
    ['player', 'editor'],
  ],
  'public.workspaces.type': [['campaign', 'shared']],
  'public.notes.restricted': [[false, true]],
}

/** What the reverse switch leaves changed against the data before the switch: restricted stays copied. */
export const REVERSE_CHANGES: AllowedChanges = {
  'public.notes.restricted': [[false, true]],
}

/** The steps, in the order they run. */
export const STEPS = [
  'load',
  'drift',
  'baseline',
  'expand',
  'import',
  'before list',
  'switch',
  'import again',
  'after list',
  'reverse switch',
  'before list again',
] as const

class StepFailed extends Error {
  readonly lines: readonly string[]
  constructor(lines: readonly string[]) {
    super('[rehearsal] the step failed its check')
    this.lines = lines // no parameter property: Node's type stripping refuses them
  }
}

const fail = (...lines: string[]): never => {
  throw new StepFailed(lines)
}

/** `1 row`, `2 rows`. */
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A JSON text with object keys sorted, so the same row reads the same way twice. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'undefined'
}

export interface RowChanges {
  /** Changed cells by `table.column`, as [before, after] pairs. */
  readonly cells: Readonly<Record<string, readonly (readonly [unknown, unknown])[]>>
  /** Rows only in the second snapshot, by table. */
  readonly added: Readonly<Record<string, number>>
  /** Rows only in the first snapshot, by table. */
  readonly removed: Readonly<Record<string, number>>
}

/**
 * What changed between two snapshots of the same database, row by row. Rows
 * are matched on their table's key columns when the snapshot holds them all,
 * else on the whole row, so a changed row in such a table shows as one
 * removed and one added. A table in one snapshot only counts all its rows.
 */
export function rowChanges(first: LiveExport, second: LiveExport, keys: Readonly<Record<string, readonly string[]>>): RowChanges {
  const cells: Record<string, [unknown, unknown][]> = {}
  const added: Record<string, number> = {}
  const removed: Record<string, number> = {}
  const names = [...new Set([...Object.keys(first.tables), ...Object.keys(second.tables)])].sort()
  for (const name of names) {
    const a = first.tables[name]
    const b = second.tables[name]
    const columns = [...new Set([...(a?.columns ?? []), ...(b?.columns ?? [])])]
    const key = keys[name]?.length && keys[name].every((c) => columns.includes(c)) ? keys[name] : null
    const keyOf = (row: Record<string, unknown>) => (key ? stable(key.map((c) => row[c])) : stable(row))
    const before = new Map((a?.rows ?? []).map((row) => [keyOf(row), row]))
    const after = new Map((b?.rows ?? []).map((row) => [keyOf(row), row]))
    for (const [k, row] of after) {
      const old = before.get(k)
      if (!old) {
        added[name] = (added[name] ?? 0) + 1
        continue
      }
      for (const column of columns) {
        if (stable(old[column]) !== stable(row[column])) (cells[`${name}.${column}`] ??= []).push([old[column], row[column]])
      }
    }
    for (const k of before.keys()) if (!after.has(k)) removed[name] = (removed[name] ?? 0) + 1
  }
  return { cells, added, removed }
}

/** The changes a step may make, counted, and the ones it may not, as the lines that stop it. Counts only. */
export function checkChanges(changes: RowChanges, allowed: AllowedChanges): { expected: string[]; unexpected: string[] } {
  const expected: string[] = []
  const unexpected: string[] = []
  for (const [cell, pairs] of Object.entries(changes.cells).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const may = allowed[cell] ?? []
    const ok = pairs.filter(([from, to]) => may.some(([f, t]) => stable(f) === stable(from) && stable(t) === stable(to))).length
    if (ok > 0) expected.push(`${cell}: ${count(ok, 'row')} changed, as the step means to`)
    if (ok < pairs.length) unexpected.push(`${cell}: ${count(pairs.length - ok, 'row')} changed that the step shouldn't change`)
  }
  for (const [name, n] of Object.entries(changes.added)) unexpected.push(`${name}: ${count(n, 'row')} added`)
  for (const [name, n] of Object.entries(changes.removed)) unexpected.push(`${name}: ${count(n, 'row')} gone`)
  return { expected, unexpected }
}

/** formatDrift's lines, labelled for two states of one database rather than live and the migrations. */
const relabel = (line: string) => line.replace(/^(\s+)live:       /, '$1expanded: ').replace(/^(\s+)migrations: /, '$1reversed: ')

/** Each exported table's primary key columns, keyed `schema.table`. */
async function keysOf(db: Kysely<any>): Promise<Record<string, string[]>> {
  const { rows } = await sql<{ name: string; columns: string[] }>`
    select n.nspname || '.' || c.relname as name, array_agg(a.attname::text order by k.ord) as columns
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    cross join lateral unnest(i.indkey::int2[]) with ordinality as k(attnum, ord)
    join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
    where i.indisprimary and n.nspname in ('public', 'auth')
    group by n.nspname, c.relname`.execute(db)
  return Object.fromEntries(rows.map((r) => [r.name, r.columns]))
}

/**
 * The whole rehearsal on a fresh replay, closed at the end. `onStep` hears
 * each step as it passes, so a long run shows where it is. It never throws
 * for a step: a step that fails its check, or errors, is `stopped`, with
 * messages as scriptOutput.describeError gives them (no values).
 */
export async function runRehearsal(
  data: LiveExport,
  {
    openReplay,
    readAfter,
    now = new Date(),
    onStep = () => {},
  }: { openReplay: () => Promise<RehearsalReplay>; readAfter: ReadAccessAfter; now?: Date; onStep?: (report: StepReport) => void },
): Promise<RehearsalResult> {
  const passed: StepReport[] = []
  const replay = await openReplay()
  const db = replay.db
  let migrator: Migrator | undefined
  const migrate = async (to: string) => {
    const { error } = await migrator!.migrateTo(to)
    if (error) throw error
  }
  const snapshot = async () => (await readExport(db, now)).data

  let keys: Record<string, string[]> = {}
  let expanded: Catalog | undefined
  let before: AccessList | undefined
  let beforeSwitch: LiveExport | undefined

  const run: Record<(typeof STEPS)[number], () => Promise<string[]>> = {
    async load() {
      await loadExport(db, data)
      const { counts } = await readExport(db, now)
      const problems = compareCounts(countsOf(data), counts, 'in the replay')
      if (problems.length > 0) fail(...problems)
      keys = await keysOf(db)
      const rows = Object.values(counts).reduce((n, c) => n + c, 0)
      return [`${count(Object.keys(counts).length, 'table')}, ${count(rows, 'row')}, the same counts as the export of ${data.exportedAt}`]
    },

    async drift() {
      // DL-T29: live's supabase_realtime publication holds none of the tables
      // 000008 adds, and no fix migration is planned. The replay is made the same.
      const { rows } = await sql<{ name: string }>`
        select schemaname || '.' || tablename as name from pg_publication_tables where pubname = 'supabase_realtime' order by 1`.execute(db)
      for (const { name } of rows) await sql`alter publication supabase_realtime drop table ${sql.table(name)}`.execute(db)
      const { rows: left } = await sql<{ n: number }>`
        select count(*)::int as n from pg_publication_tables where pubname = 'supabase_realtime'`.execute(db)
      return [`no fix migration; the replay's publication emptied, as live's is (DL-T29): ${count(rows.length, 'table')} out, ${left[0].n} left`]
    },

    async baseline() {
      // Marking the baseline needs its tables, which the load has filled.
      migrator = createMigrator(db, await withSupabaseSteps(await withBaselineMarked(db, migrations), replay.root))
      await migrate('0001_baseline')
      return ['0001_baseline recorded as applied']
    },

    async expand() {
      await migrate('0002_expand')
      expanded = await readCatalog(db)
      return ['0002_expand and 20240101000015, in one transaction']
    },

    async import() {
      const dry = await planAccountImport(db)
      const problems = planProblems(dry)
      if (problems.length > 0) fail(...problems)
      // The import checks, before it commits, that every identity has its row.
      const result = await applyAccountImport(db, now)
      return [`${dry.identities} Google ${dry.identities === 1 ? 'identity' : 'identities'}: ${count(result.added, 'account row')} written, ${count(result.profilesFixed, 'profile')} filled`]
    },

    async 'before list'() {
      before = await readAccessBefore(db, now)
      beforeSwitch = await snapshot()
      const t = accessTotals(before)
      return [`${count(t.users, 'user')}, ${t.readable} readable and ${t.editable} editable user-note pairs`]
    },

    async switch() {
      await migrate('0003_switch')
      const { expected, unexpected } = checkChanges(rowChanges(beforeSwitch!, await snapshot(), keys), SWITCH_CHANGES)
      if (unexpected.length > 0) fail(...unexpected, ...expected)
      return ['20240101000016 and 0003_switch, in one transaction', ...expected]
    },

    async 'import again'() {
      // On live this adds the rows of anyone who signed up since the first run.
      // Nobody signs up on a replay, and any row a sign-up added would have
      // stopped the switch's check, so here it shows the import runs on the
      // switched database.
      const result = await applyAccountImport(db, now)
      return [`${count(result.added, 'account row')} added; ${count(result.plan.present + result.added, 'account row')} in all`]
    },

    async 'after list'() {
      const after = await readAfter(db, now)
      const comparison = compareAccess(before!, after)
      if (!isSameAccess(comparison)) fail(...formatComparison(comparison))
      const t = accessTotals(after)
      return [`${count(t.users, 'user')}, ${t.readable} readable and ${t.editable} editable user-note pairs: the same as the before list`]
    },

    async 'reverse switch'() {
      await reverseSwitch(db, replay.root)
      const drift = diffCatalogs(expanded!, await readCatalog(db))
      if (drift.length > 0) fail('the catalog differs from the expanded one:', ...formatDrift(drift).map(relabel))
      const { rows } = await sql<{ name: string }>`
        select name from ${sql.table(`${MIGRATION_SCHEMA}.kysely_migration`)} order by name`.execute(db)
      const ran = rows.map((r) => r.name).join(', ')
      if (ran !== '0001_baseline, 0002_expand') fail(`the migrations recorded are ${ran}, not 0001_baseline, 0002_expand`)
      const { expected, unexpected } = checkChanges(rowChanges(beforeSwitch!, await snapshot(), keys), REVERSE_CHANGES)
      if (unexpected.length > 0) fail(...unexpected, ...expected)
      return ['the catalog is the expanded one again; 0003_switch is forgotten', ...expected]
    },

    async 'before list again'() {
      const again = await readAccessBefore(db, now)
      const comparison = compareAccess(before!, again)
      if (!isSameAccess(comparison)) fail(...formatComparison(comparison))
      return ['the same as the first before list']
    },
  }

  try {
    for (const step of STEPS) {
      let lines: string[]
      try {
        lines = await run[step]()
      } catch (error) {
        return { passed, stopped: { step, lines: error instanceof StepFailed ? error.lines : [describeError(error)] } }
      }
      const report = { step, lines }
      passed.push(report)
      onStep(report)
    }
    return { passed, stopped: null }
  } finally {
    await replay.close()
  }
}
