import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { CollabProvider } from './CollabProvider'
import { toBase64 } from './encoding'
import { GAP_RELOAD_FIRST_MS } from './gaps'
import { STORE } from './origins'
import { TransportHub } from './testing'
import { startForViewer, watchForStoredDoc } from './viewerStart'

// A viewer opening a note with no stored document (QA-2): it reads its own
// conversion, never saved, and reopens from the stored one once an editor
// has made it.

const text = (doc: Y.Doc) => doc.getText('t').toString()
function edit(doc: Y.Doc, value: string) {
  const t = doc.getText('t')
  t.insert(t.length, value)
}
/** A conversion of the note's text: a new Yjs client each time, as buildSeedUpdate. */
function convert(value: string): Uint8Array {
  const doc = new Y.Doc()
  doc.getText('t').insert(0, value)
  const update = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return update
}

function timers() {
  const queue: { fn: () => void; ms: number; cleared: boolean }[] = []
  return {
    queue,
    options: {
      setTimer: (fn: () => void, ms: number) => {
        const timer = { fn, ms, cleared: false }
        queue.push(timer)
        return timer
      },
      clearTimer: (timer: unknown) => {
        ;(timer as { cleared: boolean }).cleared = true
      },
    },
    pending: () => queue.filter((t) => !t.cleared),
  }
}

describe('startForViewer', () => {
  afterEach(() => vi.restoreAllMocks())

  it('uses the stored document when an editor has converted the note since the page was rendered', async () => {
    const seed = convert('Plan')
    const buildSeed = vi.fn(() => convert('Plan'))
    const start = await startForViewer({
      loadStored: async () => ({ kind: 'loaded', state: toBase64(seed), version: 3 }),
      buildSeed,
    })
    expect(start).toEqual({ kind: 'stored', state: seed, version: 3 })
    expect(buildSeed).not.toHaveBeenCalled()
  })

  it('converts the text itself when nothing is stored yet', async () => {
    const own = convert('Plan')
    const start = await startForViewer({
      loadStored: async () => ({ kind: 'loaded', state: null, version: 0 }),
      buildSeed: () => own,
    })
    expect(start).toEqual({ kind: 'own', seed: own })
  })

  it('still shows the text when the check fails, and logs only the status', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const own = convert('Plan')
    const start = await startForViewer({ loadStored: async () => ({ kind: 'failed', status: 0 }), buildSeed: () => own })
    expect(start).toEqual({ kind: 'own', seed: own })
    expect(warn).toHaveBeenCalledOnce()
    expect(warn.mock.calls[0][1]).toEqual({ status: 0 })
  })
})

describe('watchForStoredDoc', () => {
  const providers: CollabProvider[] = []
  afterEach(() => {
    for (const p of providers.splice(0)) p.destroy()
  })

  function peer(hub: TransportHub, doc: Y.Doc, canSend = true) {
    const transport = hub.createTransport()
    const provider = new CollabProvider({ doc, transport, canSend })
    providers.push(provider)
    return { doc, provider, transport }
  }

  it('keeps the viewer’s own conversion apart, and reopens once, a gap’s wait after an editor’s first edit', () => {
    const hub = new TransportHub()
    const clock = timers()

    // The viewer reads its own conversion; the channel gets an empty document.
    const ownDoc = new Y.Doc()
    Y.applyUpdate(ownDoc, convert('Plan'), STORE)
    const liveDoc = new Y.Doc()
    const viewer = peer(hub, liveDoc, false)
    viewer.transport.goOnline()
    const onStored = vi.fn()
    const stop = watchForStoredDoc(liveDoc, onStored, clock.options)

    // An editor opens the note: it stores its own conversion, then joins.
    // Joining (its state vector and presence) brings the viewer nothing.
    const editorDoc = new Y.Doc()
    Y.applyUpdate(editorDoc, convert('Plan'), STORE)
    const editor = peer(hub, editorDoc)
    editor.provider.setUser({ name: 'E', color: '#000' })
    editor.transport.goOnline()
    hub.drain()
    expect(clock.pending()).toEqual([])

    // Its first edit builds on text the empty document doesn't have.
    edit(editorDoc, ' now')
    hub.drain()
    edit(editorDoc, '!')
    hub.drain()
    expect(clock.pending().map((t) => t.ms)).toEqual([GAP_RELOAD_FIRST_MS])
    expect(onStored).not.toHaveBeenCalled()

    // What the viewer reads never took in the editor's conversion: no text twice.
    expect(text(ownDoc)).toBe('Plan')
    expect(text(liveDoc)).toBe('')

    clock.pending()[0].fn()
    expect(onStored).toHaveBeenCalledOnce()
    expect(hub.sent.filter((m) => m.from === viewer.provider.peerId)).toEqual([])

    // Reopened from the stored document, it reads the editor's text once.
    const reopened = new Y.Doc()
    Y.applyUpdate(reopened, Y.encodeStateAsUpdate(editorDoc), STORE)
    expect(text(reopened)).toBe('Plan now!')
    stop()
  })

  it('ignores the viewer’s own transactions, and stops cleanly before or after', () => {
    const clock = timers()
    const liveDoc = new Y.Doc()
    const onStored = vi.fn()
    const stop = watchForStoredDoc(liveDoc, onStored, clock.options)
    edit(liveDoc, 'local')
    Y.applyUpdate(liveDoc, convert('stored'), STORE)
    expect(clock.pending()).toEqual([])
    stop()
    stop()
    expect(onStored).not.toHaveBeenCalled()
  })

  it('never calls back once stopped while waiting', () => {
    const hub = new TransportHub()
    const clock = timers()
    const liveDoc = new Y.Doc()
    const viewer = peer(hub, liveDoc, false)
    viewer.transport.goOnline()
    const onStored = vi.fn()
    const stop = watchForStoredDoc(liveDoc, onStored, clock.options)
    const editor = peer(hub, new Y.Doc())
    editor.transport.goOnline()
    hub.drain()
    edit(editor.doc, 'hi')
    hub.drain()
    const [timer] = clock.pending()
    stop()
    expect(timer.cleared).toBe(true)
    timer.fn()
    expect(onStored).not.toHaveBeenCalled()
  })
})
