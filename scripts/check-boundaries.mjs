// The boundary check: `npm run check:boundaries`, run in CI.
//
// It reads every import in src/ and scripts/ with the TypeScript parser and
// checks the rules in .10x/decisions/staff-engineer/data-layer.md, listed in
// RULES below. Files that break a rule today are listed, rule by rule, in
// scripts/boundary-allowlist.json. The check fails on:
// - a file that breaks a rule and isn't listed for it, and
// - a listed file that no longer breaks that rule (or no longer exists).
// So the list only shrinks: take a file off it once it is clean, and never
// add one. DL-T28 runs this with an empty list.
//
// Test code (*.test.*, files named testing.*, and anything in a testing/
// folder) is exempt from every rule: tests build their own databases and
// doubles.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

export const RULES = {
  supabase:
    '@supabase/* and the Supabase wrapper in src/lib/supabase/ are imported only in src/server/adapters/supabase/ and src/lib/collab/transport.supabase.ts',
  db: 'src/server/db (other than `import type`) is imported only by src/server/{repos,services,docs,auth,events,db}/ and scripts/',
  'client-server': "a 'use client' file imports src/server/ only with `import type`",
  copy: 'screens (src/app, src/components) never spell campaign, DM, dm only or player: words come from src/lib/labels.ts',
  'server-only': "every file under src/server/ starts with `import 'server-only'`, except pure type files and migrations",
  migrations: 'migrations import only kysely, kysely/migration and files in their own folder',
  'node-imports':
    'code that scripts run (scripts/, src/server/db/) gives relative imports their extension and never uses the @/ alias, as Node needs',
}

const SOURCE_DIRS = ['src', 'scripts']
const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const COPY_WORDS = /\b(campaigns?|dms?|dm[ _-]?only|players?)\b/i
const DB_USERS = ['src/server/repos', 'src/server/services', 'src/server/docs', 'src/server/auth', 'src/server/events', 'src/server/db', 'scripts']
const SUPABASE_HOMES = ['src/server/adapters/supabase', 'src/lib/collab/transport.supabase.ts']
const MIGRATIONS = 'src/server/db/migrations'

const under = (file, dir) => file === dir || file.startsWith(`${dir}/`)
const underAny = (file, dirs) => dirs.some((dir) => under(file, dir))

/** Tests, test doubles and test helpers. */
export function isTestCode(file) {
  const parts = file.split('/')
  return /\.test\.[cm]?[jt]sx?$/.test(file) || parts.includes('testing') || /^testing\.[cm]?[jt]sx?$/.test(parts.at(-1))
}

/** Where an import points: a repo path for `@/` and relative imports, else a package. */
function resolve(file, specifier) {
  if (specifier.startsWith('@/')) return { local: `src/${specifier.slice(2)}` }
  if (specifier.startsWith('.')) return { local: path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier)) }
  return { pkg: specifier }
}

function isTypeOnlyImport(node) {
  const clause = node.importClause
  if (!clause) return false // import 'x' runs the module
  if (clause.isTypeOnly) return true
  if (clause.name) return false
  const bindings = clause.namedBindings
  return Boolean(bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every((e) => e.isTypeOnly))
}

function isTypeOnlyExport(node) {
  if (node.isTypeOnly) return true
  const clause = node.exportClause
  return Boolean(clause && ts.isNamedExports(clause) && clause.elements.length > 0 && clause.elements.every((e) => e.isTypeOnly))
}

const isImportCall = (node) =>
  ts.isCallExpression(node) &&
  node.arguments.length > 0 &&
  ts.isStringLiteralLike(node.arguments[0]) &&
  (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))

/** Every import, export-from, import() and require() in the file. */
function importsOf(sf) {
  const found = []
  const add = (node, specifier, typeOnly) =>
    found.push({ specifier, typeOnly, line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, ...resolve(sf.fileName, specifier) })
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) add(node, node.moduleSpecifier.text, isTypeOnlyImport(node))
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier))
      add(node, node.moduleSpecifier.text, isTypeOnlyExport(node))
    else if (isImportCall(node)) add(node, node.arguments[0].text, false)
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal))
      add(node, node.argument.literal.text, true)
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return found
}

/** The directive prologue: 'use client', 'use server' and the like. */
function directivesOf(sf) {
  const directives = []
  for (const statement of sf.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) break
    directives.push(statement.expression.text)
  }
  return directives
}

function startsWithServerOnly(sf) {
  const first = sf.statements.find((s) => !(ts.isExpressionStatement(s) && ts.isStringLiteral(s.expression)))
  return Boolean(first && ts.isImportDeclaration(first) && !first.importClause && first.moduleSpecifier.text === 'server-only')
}

/** Only types: nothing in it survives compilation. */
function isPureTypes(sf) {
  return sf.statements.every(
    (s) =>
      ts.isInterfaceDeclaration(s) ||
      ts.isTypeAliasDeclaration(s) ||
      (ts.isImportDeclaration(s) && isTypeOnlyImport(s)) ||
      (ts.isExportDeclaration(s) && isTypeOnlyExport(s)) ||
      (ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)),
  )
}

/** Text a screen could show: string literals, template text and JSX text, but not module paths. */
function copyHits(sf) {
  const hits = []
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isImportTypeNode(node) || isImportCall(node)) return
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) return
    const text =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)
        ? node.text
        : null
    const word = text?.match(COPY_WORDS)?.[0]
    if (word) hits.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, detail: `spells "${word}"` })
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return hits
}

/** @typedef {{ rule: string, file: string, line: number, detail: string }} Violation */

/**
 * Every rule broken.
 * @param {{ path: string, text: string }[]} files repo-relative posix paths
 * @returns {Violation[]}
 */
export function findViolations(files) {
  /** @type {Violation[]} */
  const violations = []
  for (const { path: file, text } of files) {
    if (isTestCode(file)) continue
    const kind = file.endsWith('x') ? ts.ScriptKind.TSX : file.endsWith('.ts') || file.endsWith('.mts') ? ts.ScriptKind.TS : ts.ScriptKind.JS
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind)
    const imports = importsOf(sf)
    const flag = (rule, line, detail) => violations.push({ rule, file, line, detail })

    for (const i of imports) {
      const supabase = i.pkg?.startsWith('@supabase/') || (i.local && under(i.local, 'src/lib/supabase'))
      if (supabase && !underAny(file, SUPABASE_HOMES)) flag('supabase', i.line, `imports ${i.specifier}`)
      if (!i.typeOnly && i.local && under(i.local, 'src/server/db') && !underAny(file, DB_USERS)) flag('db', i.line, `imports ${i.specifier}`)
    }

    if (directivesOf(sf).includes('use client')) {
      for (const i of imports) if (!i.typeOnly && i.local && under(i.local, 'src/server')) flag('client-server', i.line, `imports ${i.specifier}`)
    }

    if (under(file, 'src/app') || under(file, 'src/components')) {
      for (const hit of copyHits(sf)) flag('copy', hit.line, hit.detail)
    }

    if (under(file, MIGRATIONS)) {
      for (const i of imports) {
        const allowed = i.pkg === 'kysely' || i.pkg === 'kysely/migration' || (i.specifier.startsWith('.') && under(i.local, MIGRATIONS))
        if (!allowed) flag('migrations', i.line, `imports ${i.specifier}`)
      }
    } else if (under(file, 'src/server') && !isPureTypes(sf) && !startsWithServerOnly(sf)) {
      flag('server-only', 1, "doesn't start with import 'server-only'")
    }

    if (under(file, 'scripts') || under(file, 'src/server/db')) {
      for (const i of imports) {
        if (i.typeOnly) continue // erased before Node resolves anything
        if (i.specifier.startsWith('@/')) flag('node-imports', i.line, `imports ${i.specifier}: Node can't resolve @/`)
        else if (i.specifier.startsWith('.') && !/\.(?:[cm]?[jt]sx?|json)$/.test(i.specifier))
          flag('node-imports', i.line, `imports ${i.specifier} without its extension`)
      }
    }
  }
  return violations
}

/**
 * Compares the violations with the allowlist.
 * @param {Violation[]} violations
 * @param {Record<string, string[] | string>} allowlist rule → files, plus a "//" note
 * @returns {{ unlisted: Violation[], stale: { rule: string, file: string, reason: string }[] }}
 */
export function compareWithAllowlist(violations, allowlist) {
  const listed = (rule, file) => (allowlist[rule] ?? []).includes(file)
  const unlisted = violations.filter((v) => !listed(v.rule, v.file))
  const broken = new Set(violations.map((v) => `${v.rule}\0${v.file}`))
  const stale = []
  for (const [rule, files] of Object.entries(allowlist)) {
    if (rule === '//') continue
    if (!(rule in RULES)) {
      stale.push({ rule, file: '', reason: 'is not a rule' })
      continue
    }
    const seen = new Set()
    for (const file of files) {
      if (seen.has(file)) stale.push({ rule, file, reason: 'is listed twice' })
      else if (!broken.has(`${rule}\0${file}`)) stale.push({ rule, file, reason: 'is clean now, or gone' })
      seen.add(file)
    }
  }
  return { unlisted, stale }
}

/** The source files under src/ and scripts/, as repo-relative posix paths. */
export function listSourceFiles(root) {
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') walk(rel)
      } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) files.push(rel)
    }
  }
  for (const dir of SOURCE_DIRS) walk(dir)
  return files.sort()
}

function main() {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const allowlistPath = 'scripts/boundary-allowlist.json'
  const allowlist = JSON.parse(readFileSync(path.join(root, allowlistPath), 'utf8'))
  const files = listSourceFiles(root).map((file) => ({ path: file, text: readFileSync(path.join(root, file), 'utf8') }))
  const violations = findViolations(files)
  const { unlisted, stale } = compareWithAllowlist(violations, allowlist)

  for (const rule of Object.keys(RULES)) {
    const mine = unlisted.filter((v) => v.rule === rule)
    if (mine.length === 0) continue
    console.error(`\n✗ ${rule}: ${RULES[rule]}`)
    for (const v of mine) console.error(`    ${v.file}:${v.line}  ${v.detail}`)
  }
  if (stale.length > 0) {
    console.error(`\n✗ ${allowlistPath} lists what it shouldn't. Take these off it:`)
    for (const s of stale) console.error(`    ${s.rule}: ${s.file || s.rule} ${s.reason}`)
  }
  if (unlisted.length > 0 || stale.length > 0) {
    if (unlisted.length > 0) console.error(`\nFix the files above. The allowlist only shrinks: don't add to it.`)
    process.exit(1)
  }
  const left = Object.keys(RULES)
    .map((rule) => [rule, (allowlist[rule] ?? []).length])
    .filter(([, n]) => n > 0)
    .map(([rule, n]) => `${rule} ${n}`)
  console.log(
    `[boundaries] ${files.length} files pass ${Object.keys(RULES).length} rules.` +
      (left.length > 0 ? ` Still listed: ${left.join(', ')}.` : ' Nothing is listed.'),
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
