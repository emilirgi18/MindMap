import { afterEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'
import { CollabProvider } from './CollabProvider'
import { GAP_RELOAD_FIRST_MS, GAP_RELOAD_MAX_MS, hasGaps, reloadOnGaps } from './gaps'
import { STORE } from './origins'
import { TransportHub } from './testing'

// Viewers (ADR-008): they never send on the channel, so they can't ask peers
// for what they missed, and reload the stored document instead.

const text = (doc: Y.Doc) => doc.getText('t').toString()
function edit(doc: Y.Doc, value: string) {
  const t = doc.getText('t')
  t.insert(t.length, value)
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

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
    /** Runs the next live timer and waits for its reload; returns how long it was set for. */
    async next() {
      const timer = queue.shift()!
      if (!timer.cleared) timer.fn()
      await settle()
      return timer.ms
    },
    pending: () => queue.filter((t) => !t.cleared).length,
  }
}

describe('a viewer', () => {
  const providers: CollabProvider[] = []
  afterEach(() => {
    for (const p of providers.splice(0)) p.destroy()
    vi.restoreAllMocks()
  })

  function peer(hub: TransportHub, doc: Y.Doc, canSend = true) {
    const transport = hub.createTransport()
    const provider = new CollabProvider({ doc, transport, canSend })
    providers.push(provider)
    return { doc, provider, transport }
  }

  it('sends nothing at all: no state vector, no presence, no answers, no edits', () => {
    const hub = new TransportHub()
    const editor = peer(hub, new Y.Doc())
    editor.provider.setUser({ name: 'E', color: '#000' })
    editor.transport.goOnline()
    const viewer = peer(hub, new Y.Doc(), false)
    viewer.provider.setUser({ name: 'V', color: '#111' })
    viewer.transport.goOnline()
    hub.drain()
    edit(editor.doc, 'hello')
    edit(viewer.doc, ' from the viewer')
    editor.transport.goOffline()
    editor.transport.goOnline()
    hub.drain()
    expect(hub.sent.filter((m) => m.from === viewer.provider.peerId)).toEqual([])
    expect(text(viewer.doc)).toContain('hello')
    expect(text(editor.doc)).toBe('hello')
    // Nobody sees the viewer in presence.
    expect([...editor.provider.awareness.getStates().values()].map((s) => s.user?.name)).toEqual(['E'])
  })

  it('joins late beside two editors, waits on what it missed, and converges after reloading the stored document', async () => {
    const hub = new TransportHub()
    const a = peer(hub, new Y.Doc())
    const b = peer(hub, new Y.Doc())
    a.transport.goOnline()
    b.transport.goOnline()
    hub.drain()
    edit(a.doc, 'hello ')
    hub.drain()
    let stored = Y.encodeStateAsUpdate(a.doc)
    edit(b.doc, 'there ')
    hub.drain()

    // The viewer opens the note from the store, which doesn't have B's edit yet.
    const viewerDoc = new Y.Doc()
    Y.applyUpdate(viewerDoc, stored, STORE)
    const viewer = peer(hub, viewerDoc, false)
    const clock = timers()
    const loads = vi.fn(async () => stored)
    const stop = reloadOnGaps(viewerDoc, loads, clock.options)
    viewer.transport.goOnline()
    hub.drain()
    expect(clock.pending()).toBe(0)

    edit(b.doc, 'again')
    hub.drain()
    expect(hasGaps(viewerDoc)).toBe(true)
    expect(text(viewerDoc)).toBe('hello ')
    expect(clock.pending()).toBe(1)

    // B's save lands before the viewer's reload, which comes in as the
    // stored document, never as a local edit that would need saving.
    stored = Y.encodeStateAsUpdate(b.doc)
    const origins: unknown[] = []
    viewerDoc.on('update', (_update: Uint8Array, origin: unknown) => origins.push(origin))
    expect(await clock.next()).toBe(GAP_RELOAD_FIRST_MS)
    expect(origins).toEqual([STORE])
    expect(loads).toHaveBeenCalledOnce()
    expect(hasGaps(viewerDoc)).toBe(false)
    expect(text(viewerDoc)).toBe('hello there again')
    expect(text(viewerDoc)).toBe(text(a.doc))
    expect(clock.pending()).toBe(0)

    // From here it follows live.
    edit(a.doc, '!')
    hub.drain()
    expect(text(viewerDoc)).toBe('hello there again!')
    expect(hub.sent.filter((m) => m.from === viewer.provider.peerId)).toEqual([])
    stop()
  })

  it('tries again, waiting longer each time, while the store is behind, and starts over after', async () => {
    const source = new Y.Doc()
    edit(source, 'one ')
    const first = Y.encodeStateAsUpdate(source)
    const vector = Y.encodeStateVector(source)
    edit(source, 'two')
    const missing = Y.encodeStateAsUpdate(source, vector)

    const viewerDoc = new Y.Doc()
    const clock = timers()
    let stored: Uint8Array | null = null
    const stop = reloadOnGaps(viewerDoc, async () => stored, clock.options)
    Y.applyUpdate(viewerDoc, missing)
    expect(hasGaps(viewerDoc)).toBe(true)

    const waits: number[] = []
    for (let i = 0; i < 5; i++) waits.push(await clock.next())
    expect(waits).toEqual([3000, 6000, 12_000, 24_000, GAP_RELOAD_MAX_MS])

    stored = first
    await clock.next()
    expect(text(viewerDoc)).toBe('one two')
    expect(clock.pending()).toBe(0)

    // A new gap waits the first delay again.
    const later = new Y.Doc()
    Y.applyUpdate(later, Y.encodeStateAsUpdate(source))
    edit(later, ' three')
    const v3 = Y.encodeStateVector(later)
    edit(later, ' four')
    Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(later, v3))
    expect(clock.queue.at(-1)!.ms).toBe(GAP_RELOAD_FIRST_MS)
    stop()
  })

  it('reloads for a deletion it can’t place, too', async () => {
    const source = new Y.Doc()
    edit(source, 'abc')
    const stored = Y.encodeStateAsUpdate(source)
    const vector = Y.encodeStateVector(source)
    source.getText('t').delete(1, 1)
    const deletion = Y.encodeStateAsUpdate(source, vector)

    const viewerDoc = new Y.Doc()
    const clock = timers()
    const stop = reloadOnGaps(viewerDoc, async () => stored, clock.options)
    Y.applyUpdate(viewerDoc, deletion)
    expect(viewerDoc.store.pendingStructs).toBeNull()
    expect(hasGaps(viewerDoc)).toBe(true)
    await clock.next()
    expect(text(viewerDoc)).toBe('ac')
    expect(hasGaps(viewerDoc)).toBe(false)
    stop()
  })

  it('logs a failed reload by name only, tries again, and stops cleanly', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const source = new Y.Doc()
    edit(source, 'a')
    const vector = Y.encodeStateVector(source)
    edit(source, 'b')
    const viewerDoc = new Y.Doc()
    const clock = timers()
    const loads = vi.fn(async (): Promise<Uint8Array | null> => {
      throw new Error('secret-detail')
    })
    const on = vi.spyOn(viewerDoc, 'on')
    const off = vi.spyOn(viewerDoc, 'off')
    const stop = reloadOnGaps(viewerDoc, loads, clock.options)
    Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(source, vector))
    await clock.next()
    expect(logged.mock.calls).toEqual([['[collab] could not reload the stored document', { error: 'Error' }]])
    expect(clock.pending()).toBe(1)

    stop()
    expect(clock.pending()).toBe(0)
    expect(off).toHaveBeenCalledWith('afterTransaction', on.mock.calls[0][1])
    Y.applyUpdate(viewerDoc, Y.encodeStateAsUpdate(source))
    expect(clock.pending()).toBe(0)
  })
})
