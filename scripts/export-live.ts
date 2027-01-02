// The backup before the cut-over (DL-T29, spec §10): every table in public,
// plus auth.users (id, email, raw_user_meta_data) and auth.identities
// (user_id, provider, provider_id, identity_data), from one read-only
// snapshot, written as gzip JSON.
//
// The file holds member data (emails, names, notes). So:
// - it must go to a new *.json.gz file in a folder outside any git repository;
// - it is written with mode 600, readable by its owner only;
// - nothing here prints a row: only table names, counts and the file's size.
//
// After writing, it reads the file back and loads it into a PGlite replay of
// the Supabase migrations; both row counts must equal the snapshot's.
// Run it on live only with the user's go-ahead at that moment.
//
//   node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     --env-file=<a file whose DATABASE_URL is live> scripts/export-live.ts \
//     --out <a folder outside the repository>/mindmap-live-YYYY-MM-DD.json.gz
//
// Exit code 0: written and checked. 1: written, but a check failed (the file
// stays, for a look). 2: nothing written.
import { parseArgs } from 'node:util'
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import { runExport } from '../src/server/db/liveExport.ts'
import { describeError, describeTarget } from '../src/server/db/scriptOutput.ts'
import { openSupabaseReplay } from '../src/server/db/testing/supabase.ts'

const { values: args } = parseArgs({ options: { out: { type: 'string' } } })
if (!args.out) {
  console.error('[export] Pass --out <a new .json.gz file in a folder outside any git repository>.')
  process.exit(2)
}

let config: DbConfig
try {
  config = readDbConfig()
} catch (error) {
  console.error(`[export] ${(error as Error).message}`) // names the setting, never its value
  process.exit(2)
}
if (config.dialect !== 'postgres') {
  console.error('[export] DATABASE_DIALECT is not postgres: the export is for the Supabase database.')
  process.exit(2)
}

const db = createDb(config)
try {
  console.log(`[export] database: ${describeTarget(config)}`)
  const run = await runExport(db, args.out, openSupabaseReplay)
  console.log('[export] read in one read-only snapshot:')
  const width = Math.max(...Object.keys(run.counts).map((name) => name.length))
  for (const [name, n] of Object.entries(run.counts)) console.log(`  ${name.padEnd(width)}  ${n}`)
  console.log(`[export] wrote ${run.file} (${(run.bytes / 1024).toFixed(1)} KiB, mode 600)`)
  if (run.problems.length === 0) {
    console.log('[export] Checked: the file reads back and loads into a PGlite replay with the same row counts.')
  } else {
    for (const line of run.problems) console.log(`  ${line}`)
    console.log('[export] A check failed. The file stays where it is.')
    process.exitCode = 1
  }
} catch (error) {
  console.error(`[export] Failed: ${describeError(error)}. Nothing was written.`)
  process.exitCode = 2
} finally {
  await db.destroy()
}
