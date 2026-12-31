import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  REVERSE_SWITCH_FILE,
  SUPABASE_STEPS,
  isSupabase,
  planRun,
  splitSqlStatements,
  stepFile,
  withBaselineMarked,
} from './migrateOps'
import { migrations } from './migrations'
import { testEngine } from './testing'
import { openSupabaseReplay } from './testing/supabase'

const ROOT = path.resolve(__dirname, '../../..')

describe('splitSqlStatements', () => {
  it('splits at top-level semicolons and leaves comments out', () => {
    expect(splitSqlStatements('-- head\nselect 1;\n\n/* a; b */ select 2 ;\n-- tail;\n')).toEqual(['select 1', 'select 2'])
  })

  it('keeps semicolons inside strings, quoted names and dollar-quoted bodies', () => {
    const text = [
      `drop policy if exists "a; b" on t;`,
      `select 'it''s; fine';`,
      `create function f() returns int language plpgsql as $fn$ begin return 1; end $fn$;`,
      `do $$ begin perform 1; end $$;`,
      `select $1;`,
    ].join('\n')
    expect(splitSqlStatements(text)).toEqual([
      `drop policy if exists "a; b" on t`,
      `select 'it''s; fine'`,
      `create function f() returns int language plpgsql as $fn$ begin return 1; end $fn$`,
      `do $$ begin perform 1; end $$`,
      `select $1`,
    ])
  })

  it('refuses unclosed quotes and bodies', () => {
    expect(() => splitSqlStatements(`select 'open`)).toThrow(/unclosed '/)
    expect(() => splitSqlStatements(`do $x$ begin`)).toThrow(/unclosed \$x\$/)
    expect(() => splitSqlStatements(`/* never closed`)).toThrow(/unclosed/)
  })
})

describe('the Supabase steps', () => {
  it('name Kysely migrations that exist, and files that exist', async () => {
    for (const [name, step] of Object.entries(SUPABASE_STEPS)) {
      expect(Object.keys(migrations)).toContain(name)
      await expect(access(path.join(ROOT, stepFile(step)))).resolves.toBeUndefined()
    }
    await expect(access(path.join(ROOT, REVERSE_SWITCH_FILE))).resolves.toBeUndefined()
  })

  it('have no BEGIN or COMMIT: they run inside the migration transaction', async () => {
    for (const file of [...Object.values(SUPABASE_STEPS).map(stepFile), REVERSE_SWITCH_FILE]) {
      const statements = splitSqlStatements(await readFile(path.join(ROOT, file), 'utf8'))
      expect(statements.filter((s) => /^(begin|commit|rollback|start transaction)\b/i.test(s)), file).toEqual([])
    }
  })
})

describe('planRun', () => {
  const state = (applied: number) => Object.keys(migrations).map((name, i) => ({ name, applied: i < applied }))
  const base = { withSupabase: false, supabase: false }

  it('runs what is pending, or up to and including a target', () => {
    expect(planRun({ ...base, migrations: state(1) })).toEqual(['0002_expand', '0003_switch', '0004_cleanup'])
    expect(planRun({ ...base, migrations: state(0), to: '0002_expand' })).toEqual(['0001_baseline', '0002_expand'])
    expect(planRun({ ...base, migrations: state(4) })).toEqual([])
  })

  it('refuses an unknown or finished target', () => {
    expect(() => planRun({ ...base, migrations: state(2), to: '0009_nope' })).toThrow(/No migration 0009_nope/)
    expect(() => planRun({ ...base, migrations: state(2), to: '0002_expand' })).toThrow(/already run/)
  })

  it('marks only the baseline, and only as the first of the run', () => {
    expect(planRun({ ...base, migrations: state(0), to: '0002_expand', markApplied: '0001_baseline' })).toEqual(['0001_baseline', '0002_expand'])
    expect(() => planRun({ ...base, migrations: state(1), markApplied: '0001_baseline' })).toThrow(/not the first pending/)
    expect(() => planRun({ ...base, migrations: state(0), markApplied: '0002_expand' })).toThrow(/0001_baseline only/)
  })

  it('on Supabase, refuses a migration with a Supabase step unless the steps run too', () => {
    const supabase = { supabase: true, migrations: state(1), to: '0002_expand' }
    expect(() => planRun({ ...supabase, withSupabase: false })).toThrow(/0002_expand has a Supabase step here/)
    expect(planRun({ ...supabase, withSupabase: true })).toEqual(['0002_expand'])
    expect(planRun({ supabase: true, withSupabase: false, migrations: state(0), to: '0001_baseline' })).toEqual(['0001_baseline'])
  })

  it('refuses Supabase steps on any other database', () => {
    expect(() => planRun({ supabase: false, withSupabase: true, migrations: state(1) })).toThrow(/needs a Supabase database/)
  })
})

describe('withBaselineMarked', () => {
  it('refuses a database without the baseline tables', async () => {
    const t = await testEngine('sqlite').open()
    try {
      const { db } = t
      for (const table of ['tags', 'note_links']) await db.schema.dropTable(table).execute()
      await expect(withBaselineMarked(db, migrations)).rejects.toThrow(/no table note_links, tags/)
    } finally {
      await t.close()
    }
  })

  it('makes the baseline a no-op and keeps the rest', async () => {
    const t = await testEngine('sqlite').open()
    try {
      const list = await withBaselineMarked(t.db, migrations)
      expect(Object.keys(list)).toEqual(Object.keys(migrations))
      expect(list['0001_baseline']).not.toBe(migrations['0001_baseline'])
      expect(list['0002_expand']).toBe(migrations['0002_expand'])
    } finally {
      await t.close()
    }
  })
})

describe('isSupabase', () => {
  it('is true only where auth.users exists', async () => {
    const sqlite = await testEngine('sqlite').open()
    const pglite = await testEngine('pglite').open()
    const replay = await openSupabaseReplay()
    try {
      expect(await isSupabase(sqlite.db)).toBe(false)
      expect(await isSupabase(pglite.db)).toBe(false)
      expect(await isSupabase(replay.db)).toBe(true)
    } finally {
      await Promise.all([sqlite.close(), pglite.close(), replay.close()])
    }
  }, 60_000)
})
