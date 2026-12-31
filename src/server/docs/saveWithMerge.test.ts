import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Kysely } from 'kysely'
import * as Y from 'yjs'
import type { Database } from '@/server/db'
import { testEngine, testNote, testWorkspace } from '@/server/db/testing'
import { toDbBool } from '@/server/db/values'
import { createKyselyDocStore, type DocStore } from './docStore'
import { saveWithMerge } from './saveWithMerge'

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const textOf = (state: string | null) => {
  const doc = new Y.Doc()
  if (state) Y.applyUpdate(doc, new Uint8Array(Buffer.from(state, 'base64')))
  return doc.getText('t').toString()
}

/** A document built on `base` (base64, if given) with `value` appended. */
function edit(base: string | null, value: string): string {
  const doc = new Y.Doc()
  if (base) Y.applyUpdate(doc, new Uint8Array(Buffer.from(base, 'base64')))
  const t = doc.getText('t')
  t.insert(t.length, value)
  return b64(Y.encodeStateAsUpdate(doc))
}

describe('saveWithMerge (ADR-006) on sqlite', () => {
  let db: Kysely<Database>
  let close: () => Promise<void>
  let store: DocStore
  const v0 = edit(null, 'start ')

  beforeEach(async () => {
    ;({ db, close } = await testEngine('sqlite').open())
    await db.insertInto('workspaces').values(testWorkspace('w1', null)).execute()
    await db
      .insertInto('notes')
      .values(testNote({ id: 'n1', workspace_id: 'w1', body: 'start', yjs_state: v0, yjs_version: 0, restricted: toDbBool(false) }))
      .execute()
    store = createKyselyDocStore(db)
  })

  afterEach(async () => {
    await close()
  })

  it('saves on the expected version as before', async () => {
    const mine = edit(v0, 'mine')
    expect(await saveWithMerge(store, { noteId: 'n1', expectedVersion: 0, state: mine, body: 'b' })).toEqual({ ok: true, version: 1 })
  })

  it('accepts a stale save that already has everything stored (the R1-T6 case)', async () => {
    // Tab B saves. Tab A got B's edit through the relay, so its document has
    // it, but A still holds version 0.
    const fromB = edit(v0, 'from-b ')
    await store.save({ noteId: 'n1', expectedVersion: 0, state: fromB, body: 'b' })
    const fromA = edit(fromB, 'from-a')

    expect(await saveWithMerge(store, { noteId: 'n1', expectedVersion: 0, state: fromA, body: 'a' })).toEqual({ ok: true, version: 2 })
    const stored = await store.load('n1')
    expect(textOf(stored!.state)).toBe('start from-b from-a')
    expect(stored!.body).toBe('a')
  })

  it('refuses an ordinary stale save that lacks stored edits, with the stored document', async () => {
    const fromB = edit(v0, 'from-b')
    await store.save({ noteId: 'n1', expectedVersion: 0, state: fromB, body: 'b' })
    const fromA = edit(v0, 'from-a')

    const result = await saveWithMerge(store, { noteId: 'n1', expectedVersion: 0, state: fromA, body: 'a' })
    expect(result).toEqual({ ok: false, reason: 'conflict', current: { state: fromB, body: 'b', version: 1 } })
  })

  it('merges a leaving stale save that lacks stored edits and returns the merge', async () => {
    const fromB = edit(v0, 'from-b ')
    await store.save({ noteId: 'n1', expectedVersion: 0, state: fromB, body: 'b' })
    const fromA = edit(v0, 'from-a ')

    const result = await saveWithMerge(store, { noteId: 'n1', expectedVersion: 0, state: fromA, body: 'a', leaving: true })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.version).toBe(2)
    const stored = await store.load('n1')
    expect(result.state).toBe(stored!.state)
    for (const part of ['start', 'from-a', 'from-b']) expect(textOf(stored!.state)).toContain(part)
    // The body is the leaving client's until the next save (ADR-006).
    expect(stored!.body).toBe('a')
  })

  it('does not return a document when a leaving save simply fits', async () => {
    const result = await saveWithMerge(store, { noteId: 'n1', expectedVersion: 0, state: edit(v0, 'x'), body: 'x', leaving: true })
    expect(result).toEqual({ ok: true, version: 1 })
  })

  it('keeps everything when two saves from one tab land in either order', async () => {
    // A save is in flight with "one"; the leaving save has "one two".
    const inFlight = edit(v0, 'one ')
    const leaving = edit(inFlight, 'two')

    for (const order of [['inFlight', 'leaving'], ['leaving', 'inFlight']] as const) {
      await db.updateTable('notes').set({ yjs_state: v0, yjs_version: 0 }).where('id', '=', 'n1').execute()
      for (const which of order) {
        await saveWithMerge(store, {
          noteId: 'n1',
          expectedVersion: 0,
          state: which === 'leaving' ? leaving : inFlight,
          body: which,
          leaving: which === 'leaving',
        })
      }
      expect(textOf((await store.load('n1'))!.state)).toBe('start one two')
    }
  })

  it('repeats the check when another save lands in between, then gives up with a conflict', async () => {
    const fromB = edit(v0, 'from-b ')
    await store.save({ noteId: 'n1', expectedVersion: 0, state: fromB, body: 'b' })
    const fromA = edit(fromB, 'from-a')

    // Another writer saves the same content again just before each of our writes.
    let interfere = 0
    const racing: DocStore = {
      ...store,
      async save(input) {
        if (interfere-- > 0) {
          const current = (await store.load('n1'))!
          await store.save({ noteId: 'n1', expectedVersion: current.version, state: current.state!, body: current.body })
        }
        return store.save(input)
      },
    }

    interfere = 2
    expect(await saveWithMerge(racing, { noteId: 'n1', expectedVersion: 0, state: fromA, body: 'a' })).toEqual({ ok: true, version: 4 })

    interfere = 10
    const again = await saveWithMerge(racing, { noteId: 'n1', expectedVersion: 0, state: edit(fromA, '!'), body: 'a' })
    expect(again).toMatchObject({ ok: false, reason: 'conflict' })
  })

  it('reports a missing note', async () => {
    expect(await saveWithMerge(store, { noteId: 'nope', expectedVersion: 0, state: v0, body: '' })).toEqual({ ok: false, reason: 'not-found' })
  })
})
