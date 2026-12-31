import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RULES, compareWithAllowlist, findViolations, isTestCode, listSourceFiles } from './check-boundaries.mjs'

const SERVER_ONLY = "import 'server-only'\n"

/** The rule and file of each violation in these files, as `rule file`. */
const broken = (files: Record<string, string>) =>
  findViolations(Object.entries(files).map(([path, text]) => ({ path, text }))).map((v) => `${v.rule} ${v.file}`)

describe('the supabase rule', () => {
  it('allows @supabase/* only in the adapters and the Realtime transport', () => {
    expect(
      broken({
        'src/server/adapters/supabase/storage.supabase.ts': `${SERVER_ONLY}import { createClient } from '@supabase/supabase-js'`,
        'src/lib/collab/transport.supabase.ts': "import type { RealtimeChannel } from '@supabase/supabase-js'",
        'src/components/A.tsx': "import { createBrowserClient } from '@supabase/ssr'",
        'src/lib/B.ts': "import type { SupabaseClient } from '@supabase/supabase-js'",
      }),
    ).toEqual(['supabase src/components/A.tsx', 'supabase src/lib/B.ts'])
  })

  it('counts the wrapper in src/lib/supabase as Supabase, however it is imported', () => {
    expect(
      broken({
        'src/app/page.tsx': "import { createClient } from '@/lib/supabase/server'",
        'src/lib/sync.ts': "import { createClient } from './supabase/client'",
        'src/lib/supabase/client.ts': "import { createBrowserClient } from '@supabase/ssr'",
        'src/lib/other.ts': "import { createClient } from '@/lib/supabaseish'",
      }),
    ).toEqual(['supabase src/app/page.tsx', 'supabase src/lib/sync.ts', 'supabase src/lib/supabase/client.ts'])
  })
})

describe('the db rule', () => {
  it('lets only repositories, services, docs, auth, events, db and scripts import it', () => {
    const db = "import { getDb } from '@/server/db'\n"
    expect(
      broken({
        'src/app/api/notes/route.ts': db,
        'src/server/policy/notes.ts': `${SERVER_ONLY}import { fromDbBool } from '@/server/db/values'`,
        'src/server/storage/images.ts': `${SERVER_ONLY}import { getDb } from '../db'`,
        'src/server/repos/notes.ts': `${SERVER_ONLY}${db}`,
        'src/server/services/invites.ts': `${SERVER_ONLY}${db}`,
        'src/server/docs/docStore.ts': `${SERVER_ONLY}${db}`,
        'src/server/auth/session.ts': `${SERVER_ONLY}${db}`,
        'src/server/events/changed.ts': `${SERVER_ONLY}${db}`,
        'scripts/x.ts': "import { getDb } from '../src/server/db/index.ts'",
        'src/server/dbx/y.ts': `${SERVER_ONLY}import { a } from '@/server/dbx'`,
      }),
    ).toEqual(['db src/app/api/notes/route.ts', 'db src/server/policy/notes.ts', 'db src/server/storage/images.ts'])
  })

  it('allows types anywhere, and tests', () => {
    expect(
      broken({
        'src/server/policy/a.ts': `${SERVER_ONLY}import type { Database } from '@/server/db'\nexport type { Executor } from '@/server/db'`,
        'src/server/policy/b.ts': `${SERVER_ONLY}import { type Database } from '@/server/db'\ntype T = typeof import('@/server/db')`,
        'src/app/api/route.test.ts': "import { testEngine } from '@/server/db/testing'",
      }),
    ).toEqual([])
  })

  it('counts re-exports, dynamic imports and side-effect imports', () => {
    expect(
      broken({
        'src/lib/a.ts': "export { getDb } from '@/server/db'",
        'src/lib/b.ts': "const m = await import('@/server/db')",
        'src/lib/c.ts': "import '@/server/db'",
        'src/lib/d.ts': "import {} from '@/server/db'",
      }),
    ).toEqual(['db src/lib/a.ts', 'db src/lib/b.ts', 'db src/lib/c.ts', 'db src/lib/d.ts'])
  })
})

describe('the client-server rule', () => {
  it("refuses a 'use client' file a value import from src/server", () => {
    expect(
      broken({
        'src/components/A.tsx': "'use client'\nimport { canEditNote } from '@/server/policy/notes'",
        'src/components/B.tsx': "'use client'\nimport type { NoteAccess } from '@/server/policy/notes'",
        'src/components/C.tsx': "import { canEditNote } from '@/server/policy/notes'",
        'src/lib/D.ts': '"use client"\nimport { x } from "../server/x"',
      }),
    ).toEqual(['client-server src/components/A.tsx', 'client-server src/lib/D.ts'])
  })
})

describe('the copy rule', () => {
  it('finds the stored words in text and literals of screens', () => {
    const hits = findViolations([
      {
        path: 'src/components/Members.tsx',
        text: [
          "import { CampaignList } from '@/components/campaign/CampaignList'",
          "const Lazy = dynamic(() => import('@/components/PlayerCard'))",
          '// a campaign has one DM',
          'const campaignId = props.campaignId',
          "const ok = role === 'dm'",
          'export const P = () => <p>Invite a Player</p>',
          'const q = `id, ${col}, dm_only`',
          'const label = "Display mode"',
          'const admins = "admin, admins, Dmitri, players2"',
          'type Kind = "personal" | "campaign"',
        ].join('\n'),
      },
      { path: 'src/lib/labels.ts', text: "export const DM = 'DM'" },
      { path: 'src/app/x.test.tsx', text: "const role = 'player'" },
    ])
    expect(hits.map((h) => `${h.rule}:${h.line} ${h.detail}`)).toEqual([
      'copy:5 spells "dm"',
      'copy:6 spells "Player"',
      'copy:7 spells "dm_only"',
      'copy:10 spells "campaign"',
    ])
  })
})

describe('the server-only rule', () => {
  it('wants it first in every file under src/server', () => {
    expect(
      broken({
        'src/server/a.ts': `${SERVER_ONLY}export const a = 1`,
        'src/server/b.ts': "'use server'\nimport 'server-only'\nexport async function b() {}",
        'src/server/c.ts': `import { x } from 'y'\n${SERVER_ONLY}`,
        'src/server/d.ts': 'export const d = 1',
        'src/lib/e.ts': 'export const e = 1',
      }),
    ).toEqual(['server-only src/server/c.ts', 'server-only src/server/d.ts'])
  })

  it('skips pure type files, tests, test helpers and migrations', () => {
    expect(
      broken({
        'src/server/db/schema.ts': "import type { Generated } from 'kysely'\nexport interface T { id: Generated<string> }\nexport type U = T",
        'src/server/db/ambient.ts': 'declare const x: number',
        'src/server/errors.test.ts': 'export const t = 1',
        'src/server/db/testing/engines.ts': 'export const e = 1',
        'src/server/db/migrations/0001_baseline.ts': "import type { Kysely } from 'kysely'\nexport async function up() {}",
        'src/server/db/enum.ts': 'export enum E { A }',
      }),
    ).toEqual(['server-only src/server/db/enum.ts'])
  })
})

describe('the migrations rule', () => {
  it('allows only kysely and the migrations folder', () => {
    expect(
      broken({
        'src/server/db/migrations/0001_a.ts': "import { sql } from 'kysely'\nimport type { Migration } from 'kysely/migration'\nimport { col } from './_types.ts'",
        'src/server/db/migrations/0002_b.ts': "import { newId } from '../values.ts'",
        'src/server/db/migrations/0003_c.ts': "import { v7 } from 'uuid'",
        'src/server/db/migrations/0004_d.ts': "import type { Database } from '@/server/db'",
      }),
    ).toEqual(['migrations src/server/db/migrations/0002_b.ts', 'migrations src/server/db/migrations/0003_c.ts', 'migrations src/server/db/migrations/0004_d.ts'])
  })
})

describe('the node-imports rule', () => {
  it('wants extensions on relative imports and no @/ in what scripts run', () => {
    const hits = findViolations([
      { path: 'scripts/a.ts', text: "import { createDb } from '../src/server/db/index'\nimport type { Database } from '../src/server/db/schema'" },
      { path: 'scripts/b.mjs', text: "import ts from 'typescript'\nimport { x } from './x.mjs'\nimport data from './d.json' with { type: 'json' }" },
      { path: 'src/server/db/c.ts', text: `${SERVER_ONLY}import { labels } from '@/lib/labels'\nimport { a } from './a.ts'` },
      { path: 'src/server/docs/d.ts', text: `${SERVER_ONLY}import { a } from './a'` },
    ])
    expect(hits.map((h) => `${h.rule} ${h.file}:${h.line} ${h.detail}`)).toEqual([
      'node-imports scripts/a.ts:1 imports ../src/server/db/index without its extension',
      "node-imports src/server/db/c.ts:2 imports @/lib/labels: Node can't resolve @/",
    ])
  })
})

describe('compareWithAllowlist', () => {
  const violations = findViolations([
    { path: 'src/app/a.tsx', text: "import { createClient } from '@/lib/supabase/server'" },
    { path: 'src/app/b.tsx', text: "import { createClient } from '@/lib/supabase/server'\nimport { getDb } from '@/server/db'" },
  ])

  it('passes when the list names exactly the files that break each rule', () => {
    expect(compareWithAllowlist(violations, { '//': 'note', supabase: ['src/app/a.tsx', 'src/app/b.tsx'], db: ['src/app/b.tsx'], copy: [] })).toEqual({
      unlisted: [],
      stale: [],
    })
  })

  it('fails on a file the list does not name for that rule', () => {
    const { unlisted } = compareWithAllowlist(violations, { supabase: ['src/app/a.tsx', 'src/app/b.tsx'], db: ['src/app/a.tsx'] })
    expect(unlisted.map((v) => `${v.rule} ${v.file}`)).toEqual(['db src/app/b.tsx'])
  })

  it('fails on a listed file that is clean, gone, twice listed, or under an unknown rule', () => {
    const { stale } = compareWithAllowlist(violations, {
      supabase: ['src/app/a.tsx', 'src/app/b.tsx', 'src/app/b.tsx', 'src/app/gone.tsx'],
      db: ['src/app/b.tsx', 'src/app/a.tsx'],
      boundaries: ['src/app/a.tsx'],
    })
    expect(stale.map((s) => `${s.rule} ${s.file} ${s.reason}`)).toEqual([
      'supabase src/app/b.tsx is listed twice',
      'supabase src/app/gone.tsx is clean now, or gone',
      'db src/app/a.tsx is clean now, or gone',
      'boundaries  is not a rule',
    ])
  })
})

describe('the repository', () => {
  it('has every file the check reads, and an allowlist that holds only known rules', () => {
    const files = listSourceFiles(process.cwd())
    expect(files).toContain('src/server/db/index.ts')
    expect(files).toContain('scripts/check-boundaries.mjs')
    expect(files.some((f: string) => f.includes('node_modules'))).toBe(false)
    const allowlist = JSON.parse(readFileSync('scripts/boundary-allowlist.json', 'utf8'))
    expect(Object.keys(allowlist).filter((k) => k !== '//')).toEqual(Object.keys(RULES))
    for (const [rule, list] of Object.entries(allowlist)) if (rule !== '//') expect(list).toEqual([...(list as string[])].sort())
  })

  it('treats tests and test helpers as test code', () => {
    expect(['src/a.test.ts', 'src/lib/collab/testing.ts', 'src/server/db/testing/rows.ts', 'scripts/x.test.mjs'].every(isTestCode)).toBe(true)
    expect(['src/lib/testingTools.ts', 'src/server/db/index.ts', 'src/app/contest/page.tsx'].some(isTestCode)).toBe(false)
  })
})
