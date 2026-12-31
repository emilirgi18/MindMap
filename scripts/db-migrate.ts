// Lists the Kysely migrations and which have run; with --apply, runs the
// pending ones. Without --apply it only reads.
//
//   npm run db:migrate                                  # list
//   npm run db:migrate -- --apply                       # run what's pending
//   npm run db:migrate -- --apply --to 0002_expand      # ... up to and including one
//   npm run db:migrate -- --apply --mark-applied 0001_baseline
//       records the baseline as applied without running it, for a database
//       that already has its tables (the live one, DL-T32)
//   npm run db:migrate -- --apply --with-supabase
//       on Supabase, runs each migration's Supabase step (supabase/migrations/)
//       in the same transaction; a migration that has one won't run there without it
//   npm run db:migrate -- --reverse-switch
//       on Supabase, undoes the switch (supabase/rollback/), as one transaction
//
// It reads DATABASE_DIALECT and DATABASE_URL (from .env.local when present).
// Never part of a build or deploy. On the live database every write needs
// the user's go-ahead at that moment.
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { Migration } from 'kysely/migration'
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import {
  SUPABASE_STEPS,
  isSupabase,
  planRun,
  reverseSwitch,
  stepFile,
  withBaselineMarked,
  withSupabaseSteps,
} from '../src/server/db/migrateOps.ts'
import { createMigrator } from '../src/server/db/migrator.ts'
import { migrations } from '../src/server/db/migrations/index.ts'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

/** Where the script points, without credentials. */
function describeTarget({ dialect, url }: DbConfig): string {
  if (dialect === 'sqlite') return `sqlite ${url.replace(/^file:/, '')}`
  const parsed = new URL(url)
  return `${dialect} ${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}`
}

/** The error's name and code only: a database message can quote row data. */
function describeError(error: unknown): string {
  let e = error as { name?: string; code?: unknown; message?: string; cause?: unknown }
  const where = e.message?.startsWith('[db] ') ? `${e.message} ` : ''
  while (e.cause && !e.code) e = e.cause as typeof e
  // The reverse switch's own refusal lists ids only, and says what to change.
  if (e.code === 'P0001' && e.message?.startsWith('reverse switch refused')) return e.message
  return `${where}${e.name ?? 'Error'}${e.code ? ` ${String(e.code)}` : ''}`
}

function fail(message: string): never {
  console.error(`[db:migrate] ${message}`)
  process.exit(1)
}

const { values: args } = parseArgs({
  options: {
    apply: { type: 'boolean', default: false },
    to: { type: 'string' },
    'mark-applied': { type: 'string' },
    'with-supabase': { type: 'boolean', default: false },
    'reverse-switch': { type: 'boolean', default: false },
  },
})

const config = readDbConfig()
const db = createDb(config)
try {
  const supabase = config.dialect === 'postgres' && (await isSupabase(db))
  console.log(`[db:migrate] ${describeTarget(config)}${supabase ? ' (Supabase)' : ''}`)

  if (args['reverse-switch']) {
    if (!supabase) fail('--reverse-switch is for the Supabase database only.')
    await reverseSwitch(db, ROOT)
    console.log('[db:migrate] Reverse switch done: the old names, policies, functions, triggers and grants are back.')
  } else {
    let list: Record<string, Migration> = migrations
    if (args['mark-applied']) list = await withBaselineMarked(db, list)
    if (args['with-supabase']) list = await withSupabaseSteps(list, ROOT)
    const migrator = createMigrator(db, list)

    const all = await migrator.getMigrations()
    for (const m of all) {
      const step = SUPABASE_STEPS[m.name]
      const extra = step ? `  (Supabase ${step.when}: ${stepFile(step)})` : ''
      console.log(`  ${m.executedAt ? 'applied' : 'pending'}  ${m.name}${extra}`)
    }

    let run: string[]
    try {
      run = planRun({
        migrations: all.map((m) => ({ name: m.name, applied: m.executedAt !== undefined })),
        to: args.to,
        markApplied: args['mark-applied'],
        withSupabase: args['with-supabase'],
        supabase,
      })
    } catch (error) {
      fail((error as Error).message)
    }

    if (run.length === 0) {
      console.log('[db:migrate] Nothing to run.')
    } else if (!args.apply) {
      console.log(`[db:migrate] Would run ${run.join(', ')}. Nothing changed; pass --apply to run.`)
    } else {
      const marked = args['mark-applied'] ? ' (0001_baseline recorded, not run)' : ''
      console.log(`[db:migrate] Running ${run.join(', ')}${marked}, in one transaction where the engine allows.`)
      const { error, results } = await (args.to ? migrator.migrateTo(args.to) : migrator.migrateToLatest())
      for (const r of results ?? []) console.log(`  ${r.status.toLowerCase()}  ${r.migrationName}`)
      if (error) {
        console.error(`[db:migrate] Failed: ${describeError(error)}.`)
        process.exitCode = 1
      } else {
        console.log('[db:migrate] Done.')
      }
    }
  }
} catch (error) {
  console.error(`[db:migrate] Failed: ${describeError(error)}.`)
  process.exitCode = 1
} finally {
  await db.destroy()
}
