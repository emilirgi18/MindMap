import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearTables, testEngines, testId, testNote, testWorkspace, type TestDb } from '@/server/db/testing'
import { fromDbTime, toDbBool, toDbTime } from '@/server/db/values'
import { createKyselyDocStore, type DocStore } from './docStore'

// Contract tests for DocStore, on every engine available: SQLite and PGlite
// here, plus Postgres and MySQL in CI.
const WS = testId('workspace')
const N1 = testId('n1')
const LEGACY = testId('legacy')
const GONE = testId('gone')
const LONG_AGO = '2026-12-01T00:00:00.000Z'

for (const engine of testEngines()) {
  describe(`DocStore on ${engine.name}`, () => {
    let t: TestDb
    let store: DocStore

    beforeAll(async () => {
      t = await engine.open()
    }, 60_000)

    afterAll(async () => {
      await t?.close()
    })

    beforeEach(async () => {
      await clearTables(t.db)
      await t.db.insertInto('workspaces').values(testWorkspace(WS, null)).execute()
      await t.db
        .insertInto('notes')
        .values([
          testNote({ id: N1, workspace_id: WS, body: 'hello', yjs_state: 'AAA=', yjs_version: 0, restricted: toDbBool(false), updated_at: toDbTime(LONG_AGO) }),
          testNote({ id: LEGACY, workspace_id: WS, body: '# Old note', yjs_state: null, yjs_version: 0, restricted: toDbBool(false), updated_at: toDbTime(LONG_AGO) }),
          testNote({ id: GONE, workspace_id: WS, body: '', yjs_state: 'AAA=', yjs_version: 0, restricted: toDbBool(false), deleted_at: toDbTime('2026-12-01T00:00:00Z') }),
        ])
        .execute()
      store = createKyselyDocStore(t.db)
    })

    it('loads a stored document', async () => {
      expect(await store.load(N1)).toEqual({ state: 'AAA=', body: 'hello', version: 0 })
    })

    it('treats a deleted or missing note as absent', async () => {
      expect(await store.load(GONE)).toBeNull()
      expect(await store.load(testId('nope'))).toBeNull()
      expect(await store.save({ noteId: GONE, expectedVersion: 0, state: 'B', body: 'b' })).toEqual({
        ok: false,
        reason: 'not-found',
      })
    })

    it('saves on the expected version and bumps it', async () => {
      expect(await store.save({ noteId: N1, expectedVersion: 0, state: 'BBB=', body: 'two' })).toEqual({
        ok: true,
        version: 1,
      })
      expect(await store.load(N1)).toEqual({ state: 'BBB=', body: 'two', version: 1 })
    })

    it('refuses a stale version and returns the current document', async () => {
      await store.save({ noteId: N1, expectedVersion: 0, state: 'BBB=', body: 'two' })
      const stale = await store.save({ noteId: N1, expectedVersion: 0, state: 'CCC=', body: 'three' })
      expect(stale).toEqual({
        ok: false,
        reason: 'conflict',
        current: { state: 'BBB=', body: 'two', version: 1 },
      })
      expect((await store.load(N1))?.state).toBe('BBB=')
    })

    it('lets exactly one of two racing saves on the same version land', async () => {
      const results = await Promise.all([
        store.save({ noteId: N1, expectedVersion: 0, state: 'A1', body: 'a' }),
        store.save({ noteId: N1, expectedVersion: 0, state: 'B1', body: 'b' }),
      ])
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.filter((r) => !r.ok)).toHaveLength(1)
      expect((await store.load(N1))?.version).toBe(1)
    })

    it('seeds a legacy note once: the first seed wins, the second gets the winner', async () => {
      const first = await store.seed({ noteId: LEGACY, state: 'SEED1', body: '# Old note' })
      const second = await store.seed({ noteId: LEGACY, state: 'SEED2', body: '# Old note' })
      expect(first).toEqual({ ok: true, version: 1 })
      expect(second).toEqual({
        ok: false,
        reason: 'conflict',
        current: { state: 'SEED1', body: '# Old note', version: 1 },
      })
    })

    it('sets updated_at on a save and a seed that land, and leaves it on ones that are refused', async () => {
      const updatedAt = async (id: string) =>
        fromDbTime((await t.db.selectFrom('notes').select('updated_at').where('id', '=', id).executeTakeFirstOrThrow()).updated_at)
      // A second's slack: MySQL's DATETIME may drop the fraction.
      const startedAt = Date.now() - 1000

      expect(await store.save({ noteId: N1, expectedVersion: 0, state: 'BBB=', body: 'two' })).toMatchObject({ ok: true })
      expect(await store.seed({ noteId: LEGACY, state: 'SEED1', body: '# Old note' })).toMatchObject({ ok: true })
      const saved = await updatedAt(N1)
      const seeded = await updatedAt(LEGACY)
      expect(Date.parse(saved)).toBeGreaterThanOrEqual(startedAt)
      expect(Date.parse(seeded)).toBeGreaterThanOrEqual(startedAt)

      await t.db.updateTable('notes').set({ updated_at: toDbTime(LONG_AGO) }).where('id', 'in', [N1, LEGACY]).execute()
      expect(await store.save({ noteId: N1, expectedVersion: 0, state: 'CCC=', body: 'stale' })).toMatchObject({ reason: 'conflict' })
      expect(await store.seed({ noteId: LEGACY, state: 'SEED2', body: '# Old note' })).toMatchObject({ reason: 'conflict' })
      expect(await updatedAt(N1)).toBe(LONG_AGO)
      expect(await updatedAt(LEGACY)).toBe(LONG_AGO)
    })

    it('does not seed over a note that already has a document', async () => {
      const result = await store.seed({ noteId: N1, state: 'SEED', body: 'x' })
      expect(result).toMatchObject({ ok: false, reason: 'conflict', current: { state: 'AAA=' } })
    })
  })
}
