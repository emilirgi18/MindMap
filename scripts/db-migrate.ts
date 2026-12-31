// Lists the Kysely migrations and which have run; with --apply, runs the
// pending ones. Without --apply it only reads.
//
//   npm run db:migrate              # list
//   npm run db:migrate -- --apply   # run what's pending
//
// It reads DATABASE_DIALECT and DATABASE_URL (from .env.local when present).
// Never part of a build or deploy. On the live database, --apply needs the
// user's go-ahead at that moment.
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import { createMigrator } from '../src/server/db/migrator.ts'

/** Where the script points, without credentials. */
function describeTarget({ dialect, url }: DbConfig): string {
  if (dialect === 'sqlite') return `sqlite ${url.replace(/^file:/, '')}`
  const parsed = new URL(url)
  return `${dialect} ${parsed.hostname}${parsed.port ? `:${parsed.port}` : ''}${parsed.pathname}`
}

const apply = process.argv.includes('--apply')
const config = readDbConfig()
const db = createDb(config)
try {
  console.log(`[db:migrate] ${describeTarget(config)}`)
  const migrator = createMigrator(db)
  const all = await migrator.getMigrations()
  for (const m of all) console.log(`  ${m.executedAt ? 'applied' : 'pending'}  ${m.name}`)
  const pending = all.filter((m) => !m.executedAt)
  if (pending.length === 0) {
    console.log('[db:migrate] Nothing to run.')
  } else if (!apply) {
    console.log(`[db:migrate] ${pending.length} pending. Nothing changed; pass --apply to run them.`)
  } else {
    const { error, results } = await migrator.migrateToLatest()
    for (const r of results ?? []) console.log(`  ${r.status.toLowerCase()}  ${r.migrationName}`)
    if (error) {
      // The name and code only: a database message can quote row data.
      const e = error as { name?: string; code?: unknown }
      console.error(`[db:migrate] Failed: ${e.name ?? 'Error'}${e.code ? ` ${String(e.code)}` : ''}.`)
      process.exitCode = 1
    } else {
      console.log('[db:migrate] Done.')
    }
  }
} finally {
  await db.destroy()
}
