// The per-user access check (spec §12, DL-T30). Three modes:
//
//   --before --out <file>   on the Supabase database before the switch: each
//                           profile's readable and editable notes under its
//                           row-level security, as `authenticated`
//   --after --out <file>    once the switch has run: the same lists through
//                           the app's openWorkspace, notes repository and can()
//   --compare <first> <second>
//
// Both lists come from one read-only snapshot and hold ids only. They are
// written as the export is: a new *.json.gz file in a folder outside any git
// repository, mode 600. Nothing here prints an id, an email or a name: counts
// only; the files hold the ids. Run it on live only with the user's go-ahead
// at that moment.
//
//   node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     --env-file=<a file whose DATABASE_URL is live> scripts/access-check.ts --before --out <folder>/access-before.json.gz
//
// Exit code 0: written, or the two lists are the same. 1: the two lists
// differ. 2: refused or failed, nothing written.
import { parseArgs } from 'node:util'
import {
  accessTotals,
  compareAccess,
  encodeAccess,
  formatComparison,
  isSameAccess,
  readAccessBefore,
  readAccessFile,
  type AccessList,
} from '../src/server/db/accessCheck.ts'
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import { exportTarget, writeExportFile } from '../src/server/db/liveExport.ts'
import { describeError, describeTarget } from '../src/server/db/scriptOutput.ts'
import { registerAppModules } from './appModules.ts'

const USAGE = '[access] Pass --before --out <file>, --after --out <file>, or --compare <first file> <second file>.'

let parsed
try {
  parsed = parseArgs({
    options: { before: { type: 'boolean' }, after: { type: 'boolean' }, compare: { type: 'boolean' }, out: { type: 'string' } },
    allowPositionals: true,
  })
} catch {
  console.error(USAGE) // an option it doesn't know
  process.exit(2)
}
const { values: args, positionals } = parsed
const modes = [args.before, args.after, args.compare].filter(Boolean).length
if (modes !== 1 || (args.compare ? positionals.length !== 2 || args.out : positionals.length > 0 || !args.out)) {
  console.error(USAGE)
  process.exit(2)
}

if (args.compare) {
  try {
    const [first, second] = await Promise.all(positionals.map((file) => readAccessFile(file)))
    console.log(`[access] first: the ${first.side} list of ${first.takenAt}; second: the ${second.side} list of ${second.takenAt}`)
    const comparison = compareAccess(first, second)
    for (const line of formatComparison(comparison)) console.log(`  ${line}`)
    if (isSameAccess(comparison)) console.log('[access] The same: every user reads and edits the same notes in both.')
    else {
      console.log('[access] They differ. The files hold the ids.')
      process.exitCode = 1
    }
  } catch (error) {
    console.error(`[access] Failed: ${describeError(error)}.`)
    process.exitCode = 2
  }
} else {
  const side = args.before ? 'before' : 'after'
  let file: string
  let config: DbConfig
  try {
    file = await exportTarget(args.out!) // checked before the database is touched
  } catch (error) {
    console.error(`[access] ${describeError(error)}`)
    process.exit(2)
  }
  try {
    config = readDbConfig()
  } catch (error) {
    console.error(`[access] ${(error as Error).message}`) // names the setting, never its value
    process.exit(2)
  }
  if (config.dialect !== 'postgres') {
    console.error('[access] DATABASE_DIALECT is not postgres: the lists are for the live database and its rehearsal.')
    process.exit(2)
  }

  const db = createDb(config)
  try {
    console.log(`[access] database: ${describeTarget(config)}`)
    let list: AccessList
    if (side === 'before') list = await readAccessBefore(db)
    else {
      registerAppModules()
      const { readAccessAfter } = await import('../src/server/services/accessAfter.ts')
      list = await readAccessAfter(db)
    }
    await writeExportFile(file, encodeAccess(list))
    const totals = accessTotals(list)
    console.log(`[access] the ${side} list, from one read-only snapshot: ${totals.users} users, ${totals.readable} readable and ${totals.editable} editable user-note pairs`)
    console.log(`[access] wrote ${file} (mode 600)`)
  } catch (error) {
    console.error(`[access] Failed: ${describeError(error)}. Nothing was written.`)
    process.exitCode = 2
  } finally {
    await db.destroy()
  }
}
