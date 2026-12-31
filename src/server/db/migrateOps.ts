import 'server-only'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { sql, type Kysely } from 'kysely'
import type { Migration } from 'kysely/migration'
import { engineOf } from './migrations/_types.ts'

// What scripts/db-migrate.ts does beyond Kysely's migrator, kept here so the
// tests can run it:
// - Supabase steps: Supabase-only SQL in supabase/migrations/ that runs inside
//   a Kysely migration's transaction, before or after its up().
// - Marking the baseline as applied on a database that already has its tables.
// - The reverse of the switch, from supabase/rollback/.
// Never imported by the app.

export interface SupabaseStep {
  /** The file in supabase/migrations/ is `${version}_${name}.sql`. */
  readonly version: string
  readonly name: string
  readonly when: 'before' | 'after'
}

/** The Kysely migrations that have a Supabase step, and where it runs. */
export const SUPABASE_STEPS: Readonly<Record<string, SupabaseStep>> = {
  '0002_expand': { version: '20240101000015', name: 'data_layer_expand', when: 'after' },
  '0003_switch': { version: '20240101000016', name: 'data_layer_switch', when: 'before' },
  '0004_cleanup': { version: '20240101000017', name: 'data_layer_cleanup', when: 'after' },
}

export const REVERSE_SWITCH_FILE = 'supabase/rollback/data_layer_reverse_switch.sql'

/** The baseline's tables, which must exist before it can be marked as applied. */
const BASELINE_TABLES = [
  'profiles',
  'workspaces',
  'workspace_members',
  'folders',
  'kanban_columns',
  'notes',
  'note_links',
  'tags',
  'invites',
]

export const stepFile = (step: SupabaseStep) => `supabase/migrations/${step.version}_${step.name}.sql`

/**
 * Splits a SQL file into statements at each top-level `;`. Knows `--` and
 * `/* *\/` comments, '…' strings, "…" names and $tag$…$tag$ bodies, which is
 * all the files in supabase/ use (no E'…' strings). Comments before a
 * statement are left out, and comment-only pieces dropped.
 */
export function splitSqlStatements(text: string): string[] {
  const statements: string[] = []
  // Where the current statement's code starts (comments before it are left
  // out), or -1 before any code.
  let start = -1
  let i = 0
  const code = () => {
    if (start === -1) start = i
  }
  const push = (end: number) => {
    if (start !== -1) statements.push(text.slice(start, end).trim())
    start = -1
  }
  while (i < text.length) {
    const ch = text[i]
    const next = text[i + 1]
    if (ch === '-' && next === '-') {
      const end = text.indexOf('\n', i)
      i = end === -1 ? text.length : end + 1
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) throw new Error('[db] SQL has an unclosed /* comment')
      i = end + 2
    } else if (ch === "'" || ch === '"') {
      code()
      let j = i + 1
      for (;;) {
        j = text.indexOf(ch, j)
        if (j === -1) throw new Error(`[db] SQL has an unclosed ${ch}`)
        if (text[j + 1] === ch) j += 2
        else break
      }
      i = j + 1
    } else if (ch === '$') {
      code()
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i))
      if (tag) {
        const end = text.indexOf(tag[0], i + tag[0].length)
        if (end === -1) throw new Error(`[db] SQL has an unclosed ${tag[0]} body`)
        i = end + tag[0].length
      } else {
        i += 1
      }
    } else if (ch === ';') {
      push(i)
      i += 1
    } else {
      if (!/\s/.test(ch)) code()
      i += 1
    }
  }
  push(text.length)
  return statements
}

export interface RunRequest {
  /** Every migration in order, and whether it has run. */
  readonly migrations: readonly { readonly name: string; readonly applied: boolean }[]
  readonly to?: string
  readonly markApplied?: string
  readonly withSupabase: boolean
  /** The database is Supabase's (auth.users exists). */
  readonly supabase: boolean
}

/**
 * Which migrations a db:migrate run would run, or why it refuses: an unknown
 * or finished target, a baseline mark that isn't first, Supabase steps on a
 * database that isn't Supabase's, or a Supabase database without them.
 */
export function planRun(request: RunRequest): string[] {
  const { migrations: all, to, markApplied, withSupabase, supabase } = request
  if (withSupabase && !supabase) throw new Error('--with-supabase needs a Supabase database (no auth.users here).')
  if (markApplied !== undefined && markApplied !== '0001_baseline') throw new Error('--mark-applied takes 0001_baseline only.')
  const pending = all.filter((m) => !m.applied).map((m) => m.name)
  if (to !== undefined && !all.some((m) => m.name === to)) throw new Error(`No migration ${to}.`)
  if (to !== undefined && !pending.includes(to)) throw new Error(`${to} has already run.`)
  const run = to === undefined ? pending : pending.slice(0, pending.indexOf(to) + 1)
  if (markApplied && run[0] !== markApplied) throw new Error(`${markApplied} is not the first pending migration.`)
  const withStep = run.filter((name) => SUPABASE_STEPS[name])
  if (supabase && withStep.length > 0 && !withSupabase) {
    throw new Error(`${withStep.join(', ')} has a Supabase step here; pass --with-supabase.`)
  }
  return run
}

/** Runs a SQL file's statements in order on `db`: give it a transaction. */
export async function runSqlScript(db: Kysely<any>, text: string, label: string): Promise<void> {
  const statements = splitSqlStatements(text)
  for (const [index, statement] of statements.entries()) {
    try {
      await sql.raw(statement).execute(db)
    } catch (err) {
      throw new Error(`[db] ${label}: statement ${index + 1} of ${statements.length} failed`, { cause: err })
    }
  }
}

/** A Postgres database with Supabase's auth schema. */
export async function isSupabase(db: Kysely<any>): Promise<boolean> {
  try {
    const { rows } = await sql<{ present: boolean }>`select to_regclass('auth.users') is not null as present`.execute(db)
    return rows[0]?.present === true
  } catch {
    return false // to_regclass is Postgres-only
  }
}

async function runStep(db: Kysely<any>, step: SupabaseStep, text: string): Promise<void> {
  await runSqlScript(db, text, `supabase ${step.version}_${step.name}`)
  // Recorded where the Supabase CLI looks, so `supabase db push` won't run it.
  const { rows } = await sql<{ present: boolean }>`
    select to_regclass('supabase_migrations.schema_migrations') is not null as present`.execute(db)
  if (rows[0]?.present) {
    const statements = splitSqlStatements(text)
    await sql`
      insert into supabase_migrations.schema_migrations (version, name, statements)
      values (${step.version}, ${step.name}, array[${sql.join(statements)}]::text[])
      on conflict (version) do nothing`.execute(db)
  }
}

/** The list with each Supabase step folded into its migration's up(), in the same transaction. */
export async function withSupabaseSteps(list: Record<string, Migration>, root: string): Promise<Record<string, Migration>> {
  const out: Record<string, Migration> = {}
  for (const [name, migration] of Object.entries(list)) {
    const step = SUPABASE_STEPS[name]
    if (!step) {
      out[name] = migration
      continue
    }
    const text = await readFile(path.join(root, stepFile(step)), 'utf8')
    out[name] = {
      async up(db) {
        if (step.when === 'before') await runStep(db, step, text)
        await migration.up(db)
        if (step.when === 'after') await runStep(db, step, text)
      },
    }
  }
  return out
}

/**
 * The list with the baseline's up() a no-op, so the migrator records it as
 * applied without running it. Refuses unless the database already has the
 * baseline's tables: the live one, whose tables came from supabase/migrations.
 */
export async function withBaselineMarked(db: Kysely<any>, list: Record<string, Migration>): Promise<Record<string, Migration>> {
  const postgres = engineOf(db) === 'postgres'
  const tables = await db.introspection.getTables()
  const names = new Set(tables.filter((t) => !postgres || t.schema === 'public').map((t) => t.name))
  const missing = BASELINE_TABLES.filter((t) => !names.has(t))
  if (missing.length > 0) throw new Error(`[db] can't mark 0001_baseline as applied: no table ${missing.join(', ')}`)
  return { ...list, '0001_baseline': { async up() {} } }
}

/** Runs the reverse of the switch as one transaction. */
export async function reverseSwitch(db: Kysely<any>, root: string): Promise<void> {
  const text = await readFile(path.join(root, REVERSE_SWITCH_FILE), 'utf8')
  await db.transaction().execute((trx) => runSqlScript(trx, text, 'reverse switch'))
}
