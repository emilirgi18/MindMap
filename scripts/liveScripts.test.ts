import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accessList, encodeAccess } from '../src/server/db/accessCheck'
import { encodeExport } from '../src/server/db/liveExport'
import { FIXTURE, fixtureExport, googleId } from '../src/server/db/testing/exportFixture'
import { testId } from '../src/server/db/testing/rows'

// The command-line side of the DL-T30 and DL-T31 scripts, run as Node runs
// them, with no database setting: the usage, the refusals, --compare, and the
// rehearsal, which read files only. What they do against a database is in
// the modules' tests.

const ROOT = fileURLToPath(new URL('../', import.meta.url))

interface Run {
  code: number
  out: string
  err: string
}

function run(script: string, args: string[], env: Record<string, string> = {}): Promise<Run> {
  const node = ['--conditions=react-server', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', script, ...args]
  return new Promise((resolve) => {
    execFile(process.execPath, node, { cwd: ROOT, env: { PATH: process.env.PATH, NODE_ENV: 'test', ...env } }, (error, stdout, stderr) => {
      resolve({ code: error ? Number((error as { code?: number }).code ?? 1) : 0, out: stdout.trim(), err: stderr.trim() })
    })
  })
}

const access = (args: string[], env?: Record<string, string>) => run('scripts/access-check.ts', args, env)
const importer = (args: string[], env?: Record<string, string>) => run('scripts/import-supabase-accounts.ts', args, env)
const rehearsal = (args: string[]) => run('scripts/rehearse-cutover.ts', args)

describe('scripts/access-check.ts', () => {
  let dir: string
  const NOW = new Date('2027-01-02T10:00:00Z')
  const [u, n1, n2] = [testId('cli-u'), testId('cli-n1'), testId('cli-n2')]

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'mindmap-access-cli-'))
    const before = accessList('before', [{ userId: u, readable: [n1, n2], editable: [n1, n2] }], NOW)
    const same = accessList('after', [{ userId: u, readable: [n1, n2], editable: [n1, n2] }], NOW)
    const viewer = accessList('after', [{ userId: u, readable: [n1, n2], editable: [] }], NOW)
    await writeFile(path.join(dir, 'before.json.gz'), encodeAccess(before))
    await writeFile(path.join(dir, 'same.json.gz'), encodeAccess(same))
    await writeFile(path.join(dir, 'viewer.json.gz'), encodeAccess(viewer))
    await writeFile(path.join(dir, 'other.json.gz'), 'not a list')
  })

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('wants exactly one mode, with its arguments', async () => {
    for (const args of [[], ['--before'], ['--before', '--out', 'x.json.gz', '--force'], ['--before', '--after', '--out', 'x.json.gz'], ['--compare', 'a'], ['--compare', 'a', 'b', '--out', 'x'], ['--after', 'x']]) {
      const result = await access(args)
      expect(result, args.join(' ')).toMatchObject({ code: 2, err: expect.stringContaining('[access] Pass --before --out <file>') })
    }
  }, 60_000)

  it('refuses a bad file name or a missing database setting before it reads anything, and writes nothing', async () => {
    expect(await access(['--before', '--out', path.join(dir, 'before.txt')])).toMatchObject({
      code: 2,
      err: '[access] [export] the file name must end in .json.gz',
    })
    expect(await access(['--after', '--out', path.join(dir, 'before.json.gz')])).toMatchObject({ code: 2, err: expect.stringContaining('already exists') })
    expect(await access(['--after', '--out', path.join(dir, 'after.json.gz')])).toMatchObject({
      code: 2,
      err: '[access] DATABASE_URL is not set. See .env.local.example.',
    })
    const sqlite = { DATABASE_DIALECT: 'sqlite', DATABASE_URL: `file:${path.join(dir, 'x.db')}` }
    expect(await access(['--before', '--out', path.join(dir, 'after.json.gz')], sqlite)).toMatchObject({
      code: 2,
      err: expect.stringContaining('DATABASE_DIALECT is not postgres'),
    })
    expect((await readdir(dir)).sort()).toEqual(['before.json.gz', 'other.json.gz', 'same.json.gz', 'viewer.json.gz'])
  }, 60_000)

  it('compares two files: 0 when the same, 1 when they differ, 2 when one is not a list', async () => {
    const same = await access(['--compare', path.join(dir, 'before.json.gz'), path.join(dir, 'same.json.gz')])
    expect(same.code).toBe(0)
    expect(same.out).toContain('[access] The same: every user reads and edits the same notes in both.')

    const differ = await access(['--compare', path.join(dir, 'before.json.gz'), path.join(dir, 'viewer.json.gz')])
    expect(differ.code).toBe(1)
    expect(differ.out).toContain('editable 2 missing and 0 extra')
    expect(differ.out).not.toContain(u)
    expect(differ.out).not.toContain(n1)

    expect(await access(['--compare', path.join(dir, 'before.json.gz'), path.join(dir, 'other.json.gz')])).toMatchObject({
      code: 2,
      err: '[access] Failed: [access] the file is not gzip JSON.',
    })
  }, 60_000)
})

describe('scripts/import-supabase-accounts.ts', () => {
  it('refuses an unknown option, or no Postgres database setting, and opens no database', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'mindmap-import-cli-'))
    try {
      expect(await importer(['--yes'])).toMatchObject({ code: 2, err: '[import] Pass nothing for a dry run, or --apply to write.' })
      expect(await importer([])).toMatchObject({ code: 2, err: '[import] DATABASE_URL is not set. See .env.local.example.' })
      expect(await importer(['--apply'], { DATABASE_DIALECT: 'sqlite', DATABASE_URL: `file:${path.join(dir, 'x.db')}` })).toMatchObject({
        code: 2,
        err: '[import] DATABASE_DIALECT is not postgres: the import reads Supabase Auth.',
      })
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 60_000)
})

describe('scripts/rehearse-cutover.ts', () => {
  let dir: string
  const NOW = new Date('2027-01-02T10:00:00Z')
  const file = (name: string) => path.join(dir, name)
  const USAGE = '[rehearsal] Pass --export <file>: the backup export to rehearse on.'

  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'mindmap-rehearsal-cli-'))
    const data = await fixtureExport(NOW)
    await writeFile(file('export.json.gz'), encodeExport(data))
    const mismatched = structuredClone(data) as any
    mismatched.tables['auth.identities'].rows[0].identity_data = { sub: 'g-someone-else' }
    await writeFile(file('mismatched.json.gz'), encodeExport(mismatched))
    await writeFile(file('other.json.gz'), 'not an export')
  }, 60_000)

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true })
  })

  it('wants --export and a file it can read, and runs nothing otherwise', async () => {
    for (const args of [[], ['--export'], ['--nope'], ['--export', file('export.json.gz'), 'more']]) {
      expect(await rehearsal(args), args.join(' ')).toMatchObject({ code: 2, out: '', err: USAGE })
    }
    expect(await rehearsal(['--export', file('missing.json.gz')])).toMatchObject({
      code: 2,
      out: '',
      err: "[rehearsal] Can't read the export: Error ENOENT. Nothing was run.",
    })
    expect(await rehearsal(['--export', file('other.json.gz')])).toMatchObject({
      code: 2,
      out: '',
      err: "[rehearsal] Can't read the export: [export] not gzip JSON. Nothing was run.",
    })
  }, 60_000)

  it('runs the steps on an export: 0 when every one passes, 1 when it stops, printing no value', async () => {
    const passed = await rehearsal(['--export', file('export.json.gz')])
    expect(passed).toMatchObject({ code: 0, err: '' })
    expect(passed.out.split('\n')[0]).toBe(`[rehearsal] the export of ${NOW.toISOString()}, on a replay in memory:`)
    expect(passed.out).toContain('  ✓ after list\n      3 users, 6 readable and 6 editable user-note pairs: the same as the before list')
    expect(passed.out.split('\n').at(-1)).toBe('[rehearsal] Passed: all 11 steps.')

    const stopped = await rehearsal(['--export', file('mismatched.json.gz')])
    expect(stopped).toMatchObject({ code: 1, err: '' })
    expect(stopped.out).toContain("  ✗ import\n      1 Google identities have an identity_data.sub that isn't their provider_id")
    expect(stopped.out.split('\n').at(-1)).toBe('[rehearsal] Stopped at "import", step 5 of 11.')

    for (const value of [...Object.values(FIXTURE.users), ...Object.values(FIXTURE.notes), '@example.test', googleId('owner')]) {
      expect(passed.out + stopped.out).not.toContain(value)
    }
  }, 60_000)
})
