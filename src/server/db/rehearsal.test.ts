import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { sql } from 'kysely'
import { beforeAll, describe, expect, it } from 'vitest'
import { readAccessAfter } from '@/server/services/accessAfter'
import type { AccessList } from './accessCheck'
import type { LiveExport } from './liveExport'
import { REVERSE_SWITCH_FILE } from './migrateOps'
import {
  REVERSE_CHANGES,
  STEPS,
  SWITCH_CHANGES,
  checkChanges,
  rowChanges,
  runRehearsal,
  type ReadAccessAfter,
  type RehearsalReplay,
  type StepReport,
} from './rehearsal'
import { FIXTURE, fixtureExport, googleId } from './testing/exportFixture'
import { testId } from './testing/rows'
import { openSupabaseReplay } from './testing/supabase'

// The cut-over rehearsal (DL-T31) on a fixture export: every step passes on
// it as it is, and each check stops the run when its step goes wrong. The
// wrongs are made the ways live could differ from the replay: a trigger or a
// function that isn't in the migrations, an export the replay can't hold, an
// identity the import refuses, and an after list that lost a note.

const NOW = new Date('2027-01-02T10:00:00Z')
const REPO = fileURLToPath(new URL('../../../', import.meta.url))
const { users: U, notes: N } = FIXTURE

/** A fresh replay with `sql` run on it first; `closed` counts how often the rehearsal closes it. */
function replayWith(sql: string, closed = { n: 0 }): () => Promise<RehearsalReplay> {
  return async () => {
    const r = await openSupabaseReplay()
    if (sql) await r.exec(sql)
    return {
      db: r.db,
      root: r.root,
      close: async () => {
        closed.n += 1
        await r.close()
      },
    }
  }
}

const names = (reports: readonly StepReport[]) => reports.map((s) => s.step)
const upTo = (step: (typeof STEPS)[number]) => STEPS.slice(0, STEPS.indexOf(step))
/** An export to change in one place. */
const changed = (data: LiveExport, change: (tables: Record<string, { columns: string[]; rows: Record<string, any>[] }>) => void) => {
  const copy = structuredClone(data) as any
  change(copy.tables)
  return copy as LiveExport
}

describe('the cut-over rehearsal on a fixture export', () => {
  let data: LiveExport
  const rehearse = (d: LiveExport, openReplay = replayWith(''), readAfter: ReadAccessAfter = readAccessAfter) =>
    runRehearsal(d, { openReplay, readAfter, now: NOW })

  beforeAll(async () => {
    data = await fixtureExport(NOW)
  }, 60_000)

  it('passes every step, saying what each did, and closes the replay', async () => {
    const closed = { n: 0 }
    const heard: string[] = []
    const result = await runRehearsal(data, { openReplay: replayWith('', closed), readAfter: readAccessAfter, now: NOW, onStep: (s) => heard.push(s.step) })
    expect(result.stopped).toBeNull()
    expect(names(result.passed)).toEqual([...STEPS])
    expect(heard).toEqual([...STEPS])
    expect(closed.n).toBe(1)

    const lines = Object.fromEntries(result.passed.map((s) => [s.step, s.lines]))
    const rows = Object.values(data.tables).reduce((n, t) => n + t.rows.length, 0)
    expect(lines).toEqual({
      load: [`11 tables, ${rows} rows, the same counts as the export of ${NOW.toISOString()}`],
      drift: ["no fix migration; the replay's publication emptied, as live's is (DL-T29): 3 tables out, 0 left"],
      baseline: ['0001_baseline recorded as applied'],
      expand: ['0002_expand and 20240101000015, in one transaction'],
      // The expand step fills the owner's image itself, so the import finds nothing to fill.
      import: ['3 Google identities: 3 account rows written, 0 profiles filled'],
      'before list': ['3 users, 6 readable and 6 editable user-note pairs'],
      switch: [
        '20240101000016 and 0003_switch, in one transaction',
        'public.notes.restricted: 1 row changed, as the step means to',
        'public.workspace_members.role: 2 rows changed, as the step means to',
        'public.workspaces.type: 1 row changed, as the step means to',
      ],
      'import again': ['0 account rows added; 3 account rows in all'],
      'after list': ['3 users, 6 readable and 6 editable user-note pairs: the same as the before list'],
      'reverse switch': ['the catalog is the expanded one again; 0003_switch is forgotten', 'public.notes.restricted: 1 row changed, as the step means to'],
      'before list again': ['the same as the first before list'],
    })
    const printed = JSON.stringify(result)
    for (const value of [...Object.values(U), ...Object.values(N), '@example.test', googleId('owner')]) expect(printed).not.toContain(value)
  }, 60_000)

  it('stops at the load when the replay has no table for part of the export', async () => {
    const closed = { n: 0 }
    const ghost = changed(data, (t) => {
      t['public.ghost'] = { columns: ['id'], rows: [{ id: 1 }] }
    })
    expect(await rehearse(ghost, replayWith('', closed))).toEqual({
      passed: [],
      stopped: { step: 'load', lines: ['[export] public.ghost: no such table to load into'] },
    })
    expect(closed.n).toBe(1)
  }, 60_000)

  it('stops at the load when the replay already holds rows', async () => {
    // A sign-up on the replay before the load: the old trigger gives it a profile and a workspace.
    const signUp = `insert into auth.users (id, email) values ('${testId('rh-early')}', 'early@example.test');`
    expect(await rehearse(data, replayWith(signUp))).toEqual({
      passed: [],
      stopped: {
        step: 'load',
        lines: [
          'auth.users: 3 on live, 4 in the replay',
          'public.profiles: 3 on live, 4 in the replay',
          'public.workspace_members: 6 on live, 7 in the replay',
          'public.workspaces: 4 on live, 5 in the replay',
        ],
      },
    })
  }, 60_000)

  it('stops at the import when an identity’s sub isn’t its Google id', async () => {
    const mismatched = changed(data, (t) => {
      t['auth.identities'].rows[0].identity_data = { sub: 'g-someone-else' }
    })
    const result = await rehearse(mismatched)
    expect(names(result.passed)).toEqual(upTo('import'))
    expect(result.stopped).toEqual({ step: 'import', lines: ["1 Google identities have an identity_data.sub that isn't their provider_id"] })
  }, 60_000)

  it('stops at the switch when it changes a value it isn’t meant to', async () => {
    // A trigger live might have and the migrations don't: the switch drops the old ones by name only.
    const stamp = `
      create function public.probe_stamp() returns trigger language plpgsql as $$
      begin new.joined_at := new.joined_at + interval '1 second'; return new; end $$;
      create trigger probe_stamp before update on public.workspace_members for each row execute function public.probe_stamp();`
    const result = await rehearse(data, replayWith(stamp))
    expect(names(result.passed)).toEqual(upTo('switch'))
    expect(result.stopped).toEqual({
      step: 'switch',
      lines: [
        "public.workspace_members.joined_at: 2 rows changed that the step shouldn't change",
        'public.notes.restricted: 1 row changed, as the step means to',
        'public.workspace_members.role: 2 rows changed, as the step means to',
        'public.workspaces.type: 1 row changed, as the step means to',
      ],
    })
  }, 60_000)

  it('stops at the after list when a user would lose a note, printing counts only', async () => {
    const lost: ReadAccessAfter = async (db, now) => {
      const list: AccessList = await readAccessAfter(db, now)
      const drop = (ids: readonly string[]) => ids.filter((id) => id !== N.secret)
      return { ...list, users: list.users.map((u) => (u.userId === U.dm ? { ...u, readable: drop(u.readable), editable: drop(u.editable) } : u)) }
    }
    const result = await rehearse(data, replayWith(''), lost)
    expect(names(result.passed)).toEqual(upTo('after list'))
    expect(result.stopped).toEqual({
      step: 'after list',
      lines: [
        '3 users in both lists',
        '1 users whose notes differ: readable 1 missing and 0 extra, editable 1 missing and 0 extra (in the second list, against the first)',
      ],
    })
  }, 60_000)

  it('stops at the reverse switch when it would bring back a function unlike the one before', async () => {
    // Live's is_approved() written differently from the reverse switch's copy, with the same meaning.
    const reworded = `
      create or replace function public.is_approved() returns boolean language sql security definer stable set search_path = public as $$
        select coalesce((select approved from public.profiles where id = auth.uid()), false) and true
      $$;`
    const result = await rehearse(data, replayWith(reworded))
    expect(names(result.passed)).toEqual(upTo('reverse switch'))
    expect(result.stopped?.step).toBe('reverse switch')
    expect(result.stopped?.lines[0]).toBe('the catalog differs from the expanded one:')
    expect(result.stopped?.lines.join('\n')).toMatch(/functions: .*is_approved/)
    expect(result.stopped?.lines.join('\n')).toMatch(/expanded: .*\n.*reversed: /)
  }, 60_000)

  it('stops at the second before list when the old rules read differently, though catalog and data match', async () => {
    // auth.uid() is outside what the catalog check reads: made to answer for the player whoever asks.
    const everyoneThePlayer: ReadAccessAfter = async (db, now) => {
      const list = await readAccessAfter(db, now)
      await sql`create or replace function auth.uid() returns uuid language sql stable as $$ select ${sql.lit(U.player)}::uuid $$`.execute(db)
      return list
    }
    const result = await rehearse(data, replayWith(''), everyoneThePlayer)
    expect(names(result.passed)).toEqual(upTo('before list again'))
    expect(result.stopped).toEqual({
      step: 'before list again',
      lines: [
        '3 users in both lists',
        '2 users whose notes differ: readable 2 missing and 2 extra, editable 2 missing and 2 extra (in the second list, against the first)',
      ],
    })
  }, 60_000)

  it('stops at the reverse switch when the reverse file leaves the switch recorded', async () => {
    // A copy of supabase/ whose reverse switch forgets to forget 0003_switch.
    const root = await mkdtemp(path.join(os.tmpdir(), 'mindmap-rehearsal-root-'))
    try {
      await cp(path.join(REPO, 'supabase'), path.join(root, 'supabase'), { recursive: true })
      const file = path.join(root, REVERSE_SWITCH_FILE)
      const text = await readFile(file, 'utf8')
      const forget = "delete from app_migrations.kysely_migration where name = '0003_switch';\n"
      expect(text.split(forget)).toHaveLength(2)
      await writeFile(file, text.replace(forget, ''))
      const open = replayWith('')
      const result = await rehearse(data, async () => ({ ...(await open()), root }))
      expect(names(result.passed)).toEqual(upTo('reverse switch'))
      expect(result.stopped).toEqual({
        step: 'reverse switch',
        lines: ['the migrations recorded are 0001_baseline, 0002_expand, 0003_switch, not 0001_baseline, 0002_expand'],
      })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }, 60_000)

  it('stops at the reverse switch when the data isn’t as it was before the switch', async () => {
    // The DM made an editor between the switch and the reverse: the reverse makes them a player.
    const demoted: ReadAccessAfter = async (db, now) => {
      const list = await readAccessAfter(db, now)
      await db.updateTable('workspace_members').set({ role: 'editor' }).where('user_id', '=', U.dm).where('role', '=', 'admin').execute()
      return list
    }
    const result = await rehearse(data, replayWith(''), demoted)
    expect(names(result.passed)).toEqual(upTo('reverse switch'))
    expect(result.stopped).toEqual({
      step: 'reverse switch',
      lines: ["public.workspace_members.role: 1 row changed that the step shouldn't change", 'public.notes.restricted: 1 row changed, as the step means to'],
    })
  }, 60_000)
})

describe('rowChanges and checkChanges', () => {
  const snapshot = (tables: Record<string, Record<string, unknown>[]>): LiveExport => ({
    format: 'mindmap-supabase-export',
    version: 1,
    exportedAt: NOW.toISOString(),
    tables: Object.fromEntries(Object.entries(tables).map(([name, rows]) => [name, { columns: Object.keys(rows[0] ?? { id: 0 }), rows }])),
  })

  it('matches rows on their key, and counts rows added and gone', () => {
    const first = snapshot({ 'public.t': [{ id: 1, x: 'a' }, { id: 2, x: 'b' }, { id: 3, x: 'c' }] })
    const second = snapshot({ 'public.t': [{ id: 1, x: 'A' }, { id: 3, x: 'c' }, { id: 4, x: 'd' }] })
    expect(rowChanges(first, second, { 'public.t': ['id'] })).toEqual({
      cells: { 'public.t.x': [['a', 'A']] },
      added: { 'public.t': 1 },
      removed: { 'public.t': 1 },
    })
  })

  it('matches on the whole row without a key, or when the snapshot lacks a key column', () => {
    const first = snapshot({ 'public.t': [{ a: 1, b: 'x' }] })
    const second = snapshot({ 'public.t': [{ a: 1, b: 'y' }] })
    const whole = { cells: {}, added: { 'public.t': 1 }, removed: { 'public.t': 1 } }
    expect(rowChanges(first, second, {})).toEqual(whole)
    expect(rowChanges(first, second, { 'public.t': ['id'] })).toEqual(whole)
    expect(rowChanges(first, second, { 'public.t': ['a'] })).toEqual({ cells: { 'public.t.b': [['x', 'y']] }, added: {}, removed: {} })
  })

  it('reads the same object in any key order as the same, and counts a table in one snapshot only', () => {
    const first = snapshot({ 'public.t': [{ id: 1, meta: { a: 1, b: [1, { c: 2, d: 3 }] } }] })
    const second = snapshot({ 'public.t': [{ id: 1, meta: { b: [1, { d: 3, c: 2 }], a: 1 } }], 'public.u': [{ id: 1 }, { id: 2 }] })
    expect(rowChanges(first, second, { 'public.t': ['id'], 'public.u': ['id'] })).toEqual({ cells: {}, added: { 'public.u': 2 }, removed: {} })
    expect(rowChanges(second, first, { 'public.t': ['id'], 'public.u': ['id'] })).toEqual({ cells: {}, added: {}, removed: { 'public.u': 2 } })
  })

  it('allows only the value pairs a step means to change', () => {
    const changes = {
      cells: {
        'public.workspace_members.role': [['dm', 'admin'], ['player', 'editor'], ['owner', 'admin']] as [unknown, unknown][],
        'public.notes.restricted': [[true, false]] as [unknown, unknown][],
      },
      added: { 'public.account': 1 },
      removed: { 'public.notes': 2 },
    }
    expect(checkChanges(changes, SWITCH_CHANGES)).toEqual({
      expected: ['public.workspace_members.role: 2 rows changed, as the step means to'],
      unexpected: [
        "public.notes.restricted: 1 row changed that the step shouldn't change",
        "public.workspace_members.role: 1 row changed that the step shouldn't change",
        'public.account: 1 row added',
        'public.notes: 2 rows gone',
      ],
    })
    expect(checkChanges({ cells: { 'public.workspace_members.role': [['dm', 'admin']] }, added: {}, removed: {} }, REVERSE_CHANGES)).toEqual({
      expected: [],
      unexpected: ["public.workspace_members.role: 1 row changed that the step shouldn't change"],
    })
    expect(checkChanges({ cells: {}, added: {}, removed: {} }, REVERSE_CHANGES)).toEqual({ expected: [], unexpected: [] })
  })
})
