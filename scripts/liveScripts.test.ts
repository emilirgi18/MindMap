import { execFile } from 'node:child_process'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { accessList, encodeAccess } from '../src/server/db/accessCheck'
import { testId } from '../src/server/db/testing/rows'

// The command-line side of the DL-T30 scripts, run as Node runs them, with
// no database setting: the usage, the refusals and --compare, which reads
// files only. What they do against a database is in the modules' tests.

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
