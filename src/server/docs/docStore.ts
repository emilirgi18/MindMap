import 'server-only'
import type { Kysely } from 'kysely'
import type { Database } from '@/server/db'
import { toDbTime } from '@/server/db/values'

/** A note's collaborative document as stored. `state` is base64 Yjs. */
export interface StoredDoc {
  state: string | null
  body: string
  version: number
}

export type SaveResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'conflict'; current: StoredDoc }
  | { ok: false; reason: 'not-found' }

export interface SaveInput {
  noteId: string
  expectedVersion: number
  state: string
  body: string
}

export interface SeedInput {
  noteId: string
  state: string
  body: string
}

/**
 * Where note documents live (ADR-003). Saves are version-checked: a save lands
 * only on the version the client last saw, so a stale client can never
 * overwrite newer edits. It gets the current document back and merges first.
 */
export interface DocStore {
  load(noteId: string): Promise<StoredDoc | null>
  save(input: SaveInput): Promise<SaveResult>
  /** First conversion of a legacy note: lands only while no document is stored. */
  seed(input: SeedInput): Promise<SaveResult>
}

/**
 * Portable SQL only (spec §11): no RETURNING, so success is "exactly one row
 * updated". The version always changes, so the row always changes, which
 * keeps MySQL's affected-rows count right. Every write sets `updated_at`,
 * which orders the tree, search and "Recent notes": no trigger does it since
 * the switch (000016).
 */
export function createKyselyDocStore(db: Kysely<Database>): DocStore {
  async function load(noteId: string): Promise<StoredDoc | null> {
    const row = await db
      .selectFrom('notes')
      .select(['yjs_state', 'body', 'yjs_version'])
      .where('id', '=', noteId)
      .where('deleted_at', 'is', null)
      .executeTakeFirst()
    if (!row) return null
    return { state: row.yjs_state, body: row.body, version: Number(row.yjs_version) }
  }

  async function missed(noteId: string): Promise<SaveResult> {
    const current = await load(noteId)
    return current ? { ok: false, reason: 'conflict', current } : { ok: false, reason: 'not-found' }
  }

  return {
    load,

    async save({ noteId, expectedVersion, state, body }) {
      const result = await db
        .updateTable('notes')
        .set((eb) => ({ yjs_state: state, body, yjs_version: eb('yjs_version', '+', 1), updated_at: toDbTime() }))
        .where('id', '=', noteId)
        .where('yjs_version', '=', expectedVersion)
        .where('deleted_at', 'is', null)
        .executeTakeFirst()
      if (Number(result.numUpdatedRows) === 1) return { ok: true, version: expectedVersion + 1 }
      return missed(noteId)
    },

    async seed({ noteId, state, body }) {
      const result = await db
        .updateTable('notes')
        .set((eb) => ({ yjs_state: state, body, yjs_version: eb('yjs_version', '+', 1), updated_at: toDbTime() }))
        .where('id', '=', noteId)
        .where('yjs_version', '=', 0)
        .where('yjs_state', 'is', null)
        .where('deleted_at', 'is', null)
        .executeTakeFirst()
      if (Number(result.numUpdatedRows) === 1) return { ok: true, version: 1 }
      return missed(noteId)
    },
  }
}
