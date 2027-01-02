// The cut-over rehearsal (spec §10, DL-T31): live's sequence on a replay of
// the Supabase database, in memory, loaded with the backup export. It stops
// at the first step whose check fails (src/server/db/rehearsal.ts):
//
//   load, drift, baseline, expand, import, before list, switch, import again,
//   after list, reverse switch, before list again
//
// It touches no database but the replay, and writes no file. The export holds
// member data, so nothing here prints a value: counts, steps, and the names of
// tables and columns only.
//
//   node --conditions=react-server --disable-warning=MODULE_TYPELESS_PACKAGE_JSON \
//     scripts/rehearse-cutover.ts --export <the user's folder>/mindmap-live-YYYY-MM-DD.json.gz
//
// Exit code 0: every step passed. 1: it stopped at a step. 2: refused or
// failed before the first step.
import { parseArgs } from 'node:util'
import { readExportFile, type LiveExport } from '../src/server/db/liveExport.ts'
import { STEPS, runRehearsal, type StepReport } from '../src/server/db/rehearsal.ts'
import { describeError } from '../src/server/db/scriptOutput.ts'
import { openSupabaseReplay } from '../src/server/db/testing/supabase.ts'
import { registerAppModules } from './appModules.ts'

const USAGE = '[rehearsal] Pass --export <file>: the backup export to rehearse on.'

let file: string | undefined
try {
  file = parseArgs({ options: { export: { type: 'string' } } }).values.export
} catch {
  // an option it doesn't know, or a stray argument
}
if (!file) {
  console.error(USAGE)
  process.exit(2)
}

let data: LiveExport
try {
  data = await readExportFile(file)
} catch (error) {
  console.error(`[rehearsal] Can't read the export: ${describeError(error)}. Nothing was run.`)
  process.exit(2)
}

const print = (mark: string, { step, lines }: StepReport) => {
  console.log(`  ${mark} ${step}`)
  for (const line of lines) console.log(`      ${line}`)
}

try {
  registerAppModules()
  const { readAccessAfter } = await import('../src/server/services/accessAfter.ts')
  console.log(`[rehearsal] the export of ${data.exportedAt}, on a replay in memory:`)
  const result = await runRehearsal(data, {
    openReplay: openSupabaseReplay,
    readAfter: readAccessAfter,
    onStep: (report) => print('✓', report),
  })
  if (result.stopped) {
    print('✗', result.stopped)
    console.log(`[rehearsal] Stopped at "${result.stopped.step}", step ${result.passed.length + 1} of ${STEPS.length}.`)
    process.exitCode = 1
  } else {
    console.log(`[rehearsal] Passed: all ${STEPS.length} steps.`)
  }
} catch (error) {
  console.error(`[rehearsal] Failed: ${describeError(error)}.`)
  process.exitCode = 2
}
