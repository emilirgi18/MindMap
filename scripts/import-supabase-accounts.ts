// The account import (spec §5, DL-T30): one Better Auth `account` row per
// Google identity in Supabase Auth, so existing users sign in with Google to
// the profile they have. A dry run by default, from one read-only snapshot;
// --apply writes in one transaction, and adds only what is new when run
// again. It runs after the expand step, and once more right after the switch.
//
// It prints counts only, never an email or a name. Each run on live needs
// the user's go-ahead at that moment, --apply most of all.
//
//   node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     --env-file=<a file whose DATABASE_URL is live> scripts/import-supabase-accounts.ts [--apply]
//
// Exit code 0: nothing to look at (and, with --apply, written). 1: read (and,
// with --apply, written), but something needs a look. 2: refused or failed,
// nothing written.
import { parseArgs } from 'node:util'
import { applyAccountImport, planAccountImport, planProblems, type ImportPlan } from '../src/server/db/accountImport.ts'
import { createDb, readDbConfig, type DbConfig } from '../src/server/db/index.ts'
import { describeError, describeTarget } from '../src/server/db/scriptOutput.ts'

let args
try {
  args = parseArgs({ options: { apply: { type: 'boolean', default: false } } }).values
} catch {
  console.error('[import] Pass nothing for a dry run, or --apply to write.')
  process.exit(2)
}

let config: DbConfig
try {
  config = readDbConfig()
} catch (error) {
  console.error(`[import] ${(error as Error).message}`) // names the setting, never its value
  process.exit(2)
}
if (config.dialect !== 'postgres') {
  console.error('[import] DATABASE_DIALECT is not postgres: the import reads Supabase Auth.')
  process.exit(2)
}

function report(plan: ImportPlan): void {
  console.log(`  Google identities          ${plan.identities}`)
  console.log(`  account rows to add        ${plan.toAdd.length}`)
  console.log(`  account rows already there ${plan.present}`)
  console.log(`  profiles to fill           ${plan.profileFixes ?? 'not known until the expand step has run'}`)
}

const db = createDb(config)
try {
  console.log(`[import] database: ${describeTarget(config)}`)
  let problems: string[]
  if (args.apply) {
    const result = await applyAccountImport(db)
    console.log('[import] read, in the same transaction as the writes:')
    report(result.plan)
    console.log(`[import] wrote ${result.added} account rows and filled ${result.profilesFixed} profiles.`)
    console.log('[import] Checked: every Google identity with a profile has its account row.')
    problems = planProblems(result.plan) // the writes change none of these
  } else {
    const plan = await planAccountImport(db)
    console.log('[import] dry run, from one read-only snapshot:')
    report(plan)
    console.log(plan.expanded ? '[import] Nothing was written. Pass --apply to write.' : '[import] Nothing was written. --apply needs the expand step first.')
    problems = planProblems(plan)
  }
  for (const line of problems) console.log(`  ! ${line}`)
  if (problems.length > 0) process.exitCode = 1
} catch (error) {
  console.error(`[import] Failed: ${describeError(error)}. Nothing was written.`)
  process.exitCode = 2
} finally {
  await db.destroy()
}
