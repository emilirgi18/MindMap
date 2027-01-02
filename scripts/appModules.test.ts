import { execFile } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { resolveAppModule } from './appModules'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SRC = path.join(ROOT, 'src')
const at = (file: string) => path.join(ROOT, file)

/** Runs an ES module snippet under plain Node, as the scripts run. */
async function node(code: string): Promise<{ ok: boolean; out: string }> {
  const args = ['--conditions=react-server', '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', '--input-type=module', '-e', code]
  try {
    const { stdout } = await promisify(execFile)(process.execPath, args, { cwd: ROOT, env: { PATH: process.env.PATH, NODE_ENV: 'test' } })
    return { ok: true, out: stdout.trim() }
  } catch (error) {
    return { ok: false, out: String((error as { stderr?: string }).stderr ?? error) }
  }
}

describe('resolveAppModule', () => {
  it('resolves the @/ alias to a .ts file or a folder’s index.ts', () => {
    expect(resolveAppModule('@/server/errors', null, SRC)).toBe(at('src/server/errors.ts'))
    expect(resolveAppModule('@/server/db', null, SRC)).toBe(at('src/server/db/index.ts'))
    expect(resolveAppModule('@/server/db/values.ts', null, SRC)).toBe(at('src/server/db/values.ts'))
  })

  it('resolves an extensionless import from a file in src/, and leaves the rest to Node', () => {
    expect(resolveAppModule('./facts', at('src/server/repos/scope.ts'), SRC)).toBe(at('src/server/repos/facts.ts'))
    expect(resolveAppModule('./facts.ts', at('src/server/repos/scope.ts'), SRC)).toBeNull()
    expect(resolveAppModule('./appModules', at('scripts/x.ts'), SRC)).toBeNull() // scripts/appModules.ts exists, but is outside src/
    expect(resolveAppModule('kysely', at('src/server/repos/scope.ts'), SRC)).toBeNull()
    expect(resolveAppModule('./nothing-here', at('src/server/repos/scope.ts'), SRC)).toBeNull()
  })

  it('throws for an @/ import with no file behind it', () => {
    expect(() => resolveAppModule('@/server/nothing-here', null, SRC)).toThrow('[app] @/server/nothing-here is not a file under src/')
  })
})

describe('registerAppModules', () => {
  it('lets plain Node load the access check’s after half, which it can’t without it', async () => {
    const load = "const m = await import('./src/server/services/accessAfter.ts'); console.log(typeof m.readAccessAfter)"
    expect(await node(`const { registerAppModules } = await import('./scripts/appModules.ts'); registerAppModules(); ${load}`)).toEqual({
      ok: true,
      out: 'function',
    })
    const without = await node(load)
    expect(without.ok).toBe(false)
    expect(without.out).toContain('ERR_MODULE_NOT_FOUND')
  }, 30_000)
})
