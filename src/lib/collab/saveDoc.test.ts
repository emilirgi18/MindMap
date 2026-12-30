import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { KEEPALIVE_LIMIT, putDoc } from './docApi'
import { STORE, REMOTE } from './origins'
import { createDocSaver, onLocalEdits, seedDoc, type SaveStatus } from './saveDoc'
import { FakeDocServer } from './testing'

function textOf(doc: Y.Doc) {
  return doc.getText('t').toString()
}

function append(doc: Y.Doc, value: string) {
  const t = doc.getText('t')
  t.insert(t.length, value)
}

/** A client that loaded the note from the server, as NoteView does. */
function client(server: FakeDocServer, opts: { delayMs?: number; maxAttempts?: number } = {}) {
  const doc = server.storedDoc()
  const statuses: SaveStatus[] = []
  const saver = createDocSaver({
    noteId: 'n1',
    doc,
    getBody: () => textOf(doc),
    initialVersion: server.version,
    fetchImpl: server.fetch,
    onStatus: (s) => statuses.push(s),
    delayMs: opts.delayMs ?? 5,
    maxAttempts: opts.maxAttempts,
  })
  const stop = onLocalEdits(doc, () => saver.markDirty())
  return { doc, saver, statuses, stop }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('createDocSaver', () => {
  it('saves after a pause and keeps the new version', async () => {
    const server = new FakeDocServer({ state: null })
    const a = client(server, { delayMs: 20 })
    append(a.doc, 'hello')
    expect(server.requests).toHaveLength(0)
    expect(a.statuses.at(-1)).toBe('unsaved')
    await sleep(40)
    await a.saver.flush()
    expect(server.requests).toHaveLength(1)
    expect(a.saver.version).toBe(1)
    expect(a.statuses.at(-1)).toBe('saved')
    expect(server.requests[0].payload.body).toBe('hello')
  })

  it('keeps both edits when two clients that never saw each other save on the same version', async () => {
    const seed = new Y.Doc()
    append(seed, 'start ')
    const server = new FakeDocServer({ state: Y.encodeStateAsUpdate(seed), version: 4 })
    const a = client(server)
    const b = client(server)

    append(a.doc, 'from-a ')
    append(b.doc, 'from-b ')
    await Promise.all([a.saver.flush(), b.saver.flush()])

    const stored = textOf(server.storedDoc())
    expect(stored).toContain('start')
    expect(stored).toContain('from-a')
    expect(stored).toContain('from-b')
    expect(server.version).toBe(6)
    // The client that lost the race merged and saved the merged body.
    expect(server.requests.at(-1)?.payload.body).toBe(stored)
  })

  it('saves an edit made while a save is running, right after it', async () => {
    const server = new FakeDocServer({ state: null })
    const a = client(server, { delayMs: 1000 })
    let release!: () => void
    server.beforeAnswer = () => new Promise<void>((r) => (release = r))

    append(a.doc, 'one ')
    const first = a.saver.flush()
    append(a.doc, 'two ')
    await sleep(0)
    release()
    server.beforeAnswer = undefined
    await first
    expect(textOf(server.storedDoc())).toBe('one two ')
    expect(a.statuses.at(-1)).toBe('saved')
  })

  it('gives up after three conflicts in a row and tries again on the next flush', async () => {
    const server = new FakeDocServer({ state: null })
    const a = client(server)
    // Another writer saves before every attempt.
    let interfere = 3
    server.beforeAnswer = () => {
      if (interfere-- > 0) server.version += 1
    }
    append(a.doc, 'mine')
    await a.saver.flush()
    expect(server.requests).toHaveLength(3)
    expect(a.statuses.at(-1)).toBe('unsaved')

    server.beforeAnswer = undefined
    await a.saver.flush()
    expect(a.statuses.at(-1)).toBe('saved')
    expect(textOf(server.storedDoc())).toBe('mine')
  })

  it('stays unsaved on a server error and saves on the next try', async () => {
    const server = new FakeDocServer({ state: null })
    const a = client(server)
    server.failNext = { status: 500, count: 1 }
    append(a.doc, 'x')
    await a.saver.flush()
    expect(a.statuses.at(-1)).toBe('unsaved')
    await a.saver.flush()
    expect(a.statuses.at(-1)).toBe('saved')
    expect(server.version).toBe(1)
  })

  it('tries again by itself after a server error, but not after a refusal', async () => {
    const server = new FakeDocServer({ state: null })
    const statuses: SaveStatus[] = []
    const doc = new Y.Doc()
    const saver = createDocSaver({
      noteId: 'n1', doc, getBody: () => textOf(doc), initialVersion: 0,
      fetchImpl: server.fetch, onStatus: (s) => statuses.push(s), delayMs: 5, retryMs: 20,
    })
    onLocalEdits(doc, () => saver.markDirty())

    server.failNext = { status: 503, count: 1 }
    append(doc, 'x')
    await saver.flush()
    expect(statuses.at(-1)).toBe('unsaved')
    await sleep(60)
    expect(statuses.at(-1)).toBe('saved')
    expect(server.version).toBe(1)

    server.failNext = { status: 404, count: 1 }
    append(doc, 'y')
    await saver.flush()
    await sleep(60)
    expect(statuses.at(-1)).toBe('unsaved')
    expect(server.requests).toHaveLength(3)
    saver.destroy()
  })

  it('does nothing when there is nothing to save', async () => {
    const server = new FakeDocServer({ state: null })
    const a = client(server)
    await a.saver.flush()
    expect(server.requests).toHaveLength(0)
  })

  it('only marks local edits as unsaved, not peer updates or merged stored state', () => {
    const doc = new Y.Doc()
    let calls = 0
    onLocalEdits(doc, () => calls++)
    const other = new Y.Doc()
    append(other, 'remote')
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), REMOTE)
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), STORE)
    expect(calls).toBe(0)
    append(doc, 'local')
    expect(calls).toBe(1)
  })
})

describe('putDoc keepalive', () => {
  it('asks for keepalive only when the request fits the browser limit', async () => {
    const server = new FakeDocServer({ state: null })
    await putDoc('n1', { state: 'AQID', body: 'small', expectedVersion: 0 }, { fetchImpl: server.fetch, keepalive: true })
    await putDoc(
      'n1',
      { state: 'AQID', body: 'x'.repeat(KEEPALIVE_LIMIT), expectedVersion: 1 },
      { fetchImpl: server.fetch, keepalive: true },
    )
    expect(server.requests.map((r) => r.keepalive)).toEqual([true, false])
  })

  it('reports a network failure as offline', async () => {
    const failing: typeof fetch = async () => {
      throw new TypeError('network')
    }
    expect(await putDoc('n1', { state: 'AQID', body: '', expectedVersion: 0 }, { fetchImpl: failing })).toEqual({
      kind: 'failed',
      status: 0,
      error: 'offline',
    })
  })
})

describe('seedDoc', () => {
  function seedFor(markdown: string) {
    const d = new Y.Doc()
    append(d, markdown)
    return Y.encodeStateAsUpdate(d)
  }

  it('converts a legacy note once when two clients open it together', async () => {
    const server = new FakeDocServer({ state: null })
    const docA = new Y.Doc()
    const docB = new Y.Doc()
    // Each client builds its own seed from the same Markdown.
    const [ra, rb] = await Promise.all([
      seedDoc({ noteId: 'n1', doc: docA, seedUpdate: seedFor('# Old note'), body: '# Old note', fetchImpl: server.fetch }),
      seedDoc({ noteId: 'n1', doc: docB, seedUpdate: seedFor('# Old note'), body: '# Old note', fetchImpl: server.fetch }),
    ])
    expect(ra).toEqual({ ok: true, version: 1 })
    expect(rb).toEqual({ ok: true, version: 1 })
    expect(textOf(docA)).toBe('# Old note')
    expect(textOf(docB)).toBe('# Old note')

    // Even after they meet, the content is there once.
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB))
    expect(textOf(docA)).toBe('# Old note')
  })

  it('reports a failure without touching the document', async () => {
    const server = new FakeDocServer({ state: null })
    server.failNext = { status: 404, count: 1 }
    const doc = new Y.Doc()
    const result = await seedDoc({ noteId: 'n1', doc, seedUpdate: seedFor('x'), body: 'x', fetchImpl: server.fetch })
    expect(result.ok).toBe(false)
    expect(textOf(doc)).toBe('')
  })
})
