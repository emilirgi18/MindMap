// Lets a script load the app's own modules under plain Node (DL-T30). Code in
// src/ outside src/server/db imports with the `@/` alias and without file
// extensions, as Next's bundler allows, and Node resolves neither. After
// registerAppModules(), a dynamic import() of such a module works:
//
//   registerAppModules()
//   const { readAccessAfter } = await import('../src/server/services/accessAfter.ts')
//
// It must be a dynamic import: Node resolves a module's static imports before
// any of its code runs, so the hooks would come too late for them.
//
// What it changes, and nothing else:
// - `@/x` resolves to src/x.ts, or src/x/index.ts;
// - an import without an extension, from a file in src/, resolves the same way;
// - `next/navigation` resolves to the build Next itself gives server code
//   (the react-server layer, next/dist/build/create-compiler-aliases.js),
//   since the browser build needs React's client half.
// Scripts still run with --conditions=react-server, for `server-only`.
import module from 'node:module'
import { statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SRC = fileURLToPath(new URL('../src/', import.meta.url))

/** Next's server builds of the modules server code imports. */
export const SERVER_BUILDS: Readonly<Record<string, string>> = {
  'next/navigation': 'next/dist/client/components/navigation.react-server.js',
}

const HAS_EXTENSION = /\.(?:[cm]?[jt]sx?|json)$/

const isFile = (file: string) => {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * The file an app import points at, or null to leave it to Node: anything
 * that isn't `@/` or an extensionless import from a file in `src`.
 * Throws for an `@/` import with no file behind it.
 */
export function resolveAppModule(specifier: string, parentFile: string | null, src: string = SRC): string | null {
  const root = path.resolve(src)
  let base: string
  if (specifier.startsWith('@/')) base = path.join(root, specifier.slice(2))
  else if (specifier.startsWith('.') && parentFile !== null && parentFile.startsWith(root + path.sep) && !HAS_EXTENSION.test(specifier)) {
    base = path.resolve(path.dirname(parentFile), specifier)
  } else return null
  const candidates = HAS_EXTENSION.test(base) ? [base] : [`${base}.ts`, path.join(base, 'index.ts')]
  const found = candidates.find(isFile)
  if (found) return found
  if (specifier.startsWith('@/')) throw new Error(`[app] ${specifier} is not a file under src/`)
  return null
}

let registered = false

/** Installs the resolve hook for this process. Once is enough; later calls do nothing. */
export function registerAppModules(): void {
  if (registered) return
  const { registerHooks } = module as { registerHooks?: typeof module.registerHooks }
  if (typeof registerHooks !== 'function') throw new Error('[app] this Node has no module.registerHooks: use Node 22.15 or newer')
  registerHooks({
    resolve(specifier, context, nextResolve) {
      const server = SERVER_BUILDS[specifier]
      if (server) return nextResolve(server, context)
      const parent = context.parentURL?.startsWith('file:') ? fileURLToPath(context.parentURL) : null
      const file = resolveAppModule(specifier, parent)
      return file ? { url: pathToFileURL(file).href, shortCircuit: true } : nextResolve(specifier, context)
    },
  })
  registered = true
}
