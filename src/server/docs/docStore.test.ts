import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import { createDb, type Database } from '@/server/db'
import { createTestSchema } from '@/server/db/testing'
import { toDbBool, toDbTime } from '@/server/db/values'
import { createKyselyDocStore, type DocStore } from './docStore'

// Contract tests for DocStore. They run on in-memory SQLite here. The same
// cases run against Postgres and MySQL in CI once the data-layer work adds
// those engines (spec §11), by swapping the createDb config.
const engines: { name: string; make: () => Kysely<Database> }[] = [
  { name: 'sqlite', make: () => createDb({ dialect: 'sqlite', url: ':memory:' }) },
]

for (const engine of engines) {
  describe(`DocStore on ${engine.name}`, () => {
    let db: Kysely<Database>
    let store: DocStore

    beforeEach(async () => {
      db = engine.make()
      await createTestSchema(db)
      const at = { created_at: toDbTime(), updated_at: toDbTime() }
      await db
        .insertInto('notes')
        .values([
          { id: 'n1', workspace_id: 'w1', body: 'hello', yjs_state: 'AAA=', yjs_version: 0, dm_only: toDbBool(false), ...at },
          { id: 'legacy', workspace_id: 'w1', body: '# Old note', yjs_state: null, yjs_version: 0, dm_only: toDbBool(false), ...at },
          { id: 'gone', workspace_id: 'w1', body: '', yjs_state: 'AAA=', yjs_version: 0, dm_only: toDbBool(false), deleted_at: toDbTime('2026-12-01T00:00:00Z'), ...at },
        ])
        .execute()
      store = createKyselyDocStore(db)
    })

    afterEach(async () => {
      await db.destroy()
    })

    it('loads a stored document', async () => {
      expect(await store.load('n1')).toEqual({ state: 'AAA=', body: 'hello', version: 0 })
    })

    it('treats a deleted or missing note as absent', async () => {
      expect(await store.load('gone')).toBeNull()
      expect(await store.load('nope')).toBeNull()
      expect(await store.save({ noteId: 'gone', expectedVersion: 0, state: 'B', body: 'b' })).toEqual({
        ok: false,
        reason: 'not-found',
      })
    })

    it('saves on the expected version and bumps it', async () => {
      expect(await store.save({ noteId: 'n1', expectedVersion: 0, state: 'BBB=', body: 'two' })).toEqual({
        ok: true,
        version: 1,
      })
      expect(await store.load('n1')).toEqual({ state: 'BBB=', body: 'two', version: 1 })
    })

    it('refuses a stale version and returns the current document', async () => {
      await store.save({ noteId: 'n1', expectedVersion: 0, state: 'BBB=', body: 'two' })
      const stale = await store.save({ noteId: 'n1', expectedVersion: 0, state: 'CCC=', body: 'three' })
      expect(stale).toEqual({
        ok: false,
        reason: 'conflict',
        current: { state: 'BBB=', body: 'two', version: 1 },
      })
      expect((await store.load('n1'))?.state).toBe('BBB=')
    })

    it('lets exactly one of two racing saves on the same version land', async () => {
      const results = await Promise.all([
        store.save({ noteId: 'n1', expectedVersion: 0, state: 'A1', body: 'a' }),
        store.save({ noteId: 'n1', expectedVersion: 0, state: 'B1', body: 'b' }),
      ])
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.filter((r) => !r.ok)).toHaveLength(1)
      expect((await store.load('n1'))?.version).toBe(1)
    })

    it('seeds a legacy note once: the first seed wins, the second gets the winner', async () => {
      const first = await store.seed({ noteId: 'legacy', state: 'SEED1', body: '# Old note' })
      const second = await store.seed({ noteId: 'legacy', state: 'SEED2', body: '# Old note' })
      expect(first).toEqual({ ok: true, version: 1 })
      expect(second).toEqual({
        ok: false,
        reason: 'conflict',
        current: { state: 'SEED1', body: '# Old note', version: 1 },
      })
    })

    it('does not seed over a note that already has a document', async () => {
      const result = await store.seed({ noteId: 'n1', state: 'SEED', body: 'x' })
      expect(result).toMatchObject({ ok: false, reason: 'conflict', current: { state: 'AAA=' } })
    })
  })
}
