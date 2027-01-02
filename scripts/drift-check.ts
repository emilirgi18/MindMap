// The drift check (DL-T29, spec §10): the Supabase database's catalog
// against the old Supabase migrations (000000 to 000014) replayed on PGlite,
// both read with the same queries. It prints every difference.
//
// Read-only: on the database it opens one read-only transaction and reads the
// catalog only (definitions, grants and hashes, never a row of app data). Even
// so, run it on live only with the user's go-ahead at that moment.
//
//   npm run drift:check                     # the database in .env.local
//   node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     --env-file=<a file whose DATABASE_URL is live> scripts/drift-check.ts
//
// Exit code 0: no drift. 1: drift, listed. 2: the check couldn't run.
// It prints the host and database name, never credentials.
import { catalogSize, formatDrift, runDriftCheck, type Catalog } from '../src/server/db/drift.ts'
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import { describeError, describeTarget } from '../src/server/db/scriptOutput.ts'
import { openSupabaseReplay } from '../src/server/db/testing/supabase.ts'

const sizes = (catalog: Catalog) =>
  Object.entries(catalogSize(catalog))
    .map(([name, n]) => `${n} ${name}`)
    .join(', ')

let config: DbConfig
try {
  config = readDbConfig()
} catch (error) {
  console.error(`[drift] ${(error as Error).message}`) // names the setting, never its value
  process.exit(2)
}
if (config.dialect !== 'postgres') {
  console.error('[drift] DATABASE_DIALECT is not postgres: the drift check is for the Supabase database.')
  process.exit(2)
}

const db = createDb(config)
try {
  console.log(`[drift] database: ${describeTarget(config)}, against supabase/migrations 000000 to 000014 replayed on PGlite`)
  const { live, expected, drift } = await runDriftCheck(db, openSupabaseReplay)
  console.log(`[drift]   database:   ${sizes(live)}`)
  console.log(`[drift]   migrations: ${sizes(expected)}`)
  if (drift.length === 0) {
    console.log('[drift] No drift: the database matches the migrations.')
  } else {
    for (const line of formatDrift(drift)) console.log(`  ${line}`)
    console.log(`[drift] ${drift.length} difference${drift.length === 1 ? '' : 's'}. Nothing was changed.`)
    process.exitCode = 1
  }
} catch (error) {
  console.error(`[drift] Failed: ${describeError(error)}.`)
  process.exitCode = 2
} finally {
  await db.destroy()
}
