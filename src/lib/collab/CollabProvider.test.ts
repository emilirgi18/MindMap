import { afterEach, describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { CollabProvider } from './CollabProvider'
import { toBase64 } from './encoding'
import { TransportHub } from './testing'

function text(doc: Y.Doc) {
  return doc.getText('t').toString()
}

function edit(doc: Y.Doc, value: string) {
  const t = doc.getText('t')
  t.insert(t.length, value)
}

describe('CollabProvider catch-up', () => {
  let hub: TransportHub
  const providers: CollabProvider[] = []

  function peer(initial?: string) {
    const doc = new Y.Doc()
    if (initial) edit(doc, initial)
    const transport = hub.createTransport()
    const provider = new CollabProvider({ doc, transport })
    providers.push(provider)
    return { doc, provider, transport }
  }

  afterEach(() => {
    for (const p of providers.splice(0)) p.destroy()
  })

  it('gives a late joiner what it missed, and sends its own edits back', () => {
    hub = new TransportHub()
    const a = peer('alpha ')
    a.transport.goOnline()
    hub.drain()
    const b = peer('beta ')
    b.transport.goOnline()
    hub.drain()
    expect(text(a.doc)).toBe(text(b.doc))
    expect(text(a.doc)).toContain('alpha')
    expect(text(a.doc)).toContain('beta')
  })

  it('converges three peers and the exchange ends', () => {
    hub = new TransportHub()
    const peers = [peer('one '), peer('two '), peer('three ')]
    for (const p of peers) {
      p.transport.goOnline()
      hub.drain(200)
    }
    const [first, ...rest] = peers.map((p) => text(p.doc))
    for (const t of rest) expect(t).toBe(first)
    for (const word of ['one', 'two', 'three']) expect(first).toContain(word)
  })

  it('catches up again after a rejoin, both ways', () => {
    hub = new TransportHub()
    const a = peer()
    const b = peer()
    a.transport.goOnline()
    b.transport.goOnline()
    hub.drain()

    b.transport.goOffline()
    edit(a.doc, 'while-b-was-away ')
    edit(b.doc, 'b-offline-edit ')
    hub.drain()
    expect(text(b.doc)).not.toContain('while-b-was-away')

    b.transport.goOnline()
    hub.drain()
    expect(text(a.doc)).toBe(text(b.doc))
    expect(text(a.doc)).toContain('while-b-was-away')
    expect(text(a.doc)).toContain('b-offline-edit')
  })

  it('relays live edits and never re-broadcasts a peer update', () => {
    hub = new TransportHub()
    const a = peer()
    const b = peer()
    a.transport.goOnline()
    b.transport.goOnline()
    hub.drain()

    hub.sent = []
    edit(a.doc, 'live')
    hub.drain()
    expect(text(b.doc)).toBe('live')
    const updates = hub.sent.filter((m) => m.type === 'update')
    expect(updates).toHaveLength(1)
    expect(updates[0].from).toBe(a.provider.peerId)
  })

  it('shows existing cursors to a newcomer', () => {
    hub = new TransportHub()
    const a = peer()
    a.provider.setUser({ name: 'Ana', color: '#b4501c' })
    a.transport.goOnline()
    hub.drain()

    const b = peer()
    b.transport.goOnline()
    hub.drain()
    const seen = Array.from(b.provider.awareness.getStates().values()).map((s) => (s as { user?: { name: string } }).user?.name)
    expect(seen).toContain('Ana')
  })

  it('removes its cursor from peers when destroyed', () => {
    hub = new TransportHub()
    const a = peer()
    const b = peer()
    a.provider.setUser({ name: 'Ana', color: '#b4501c' })
    a.transport.goOnline()
    b.transport.goOnline()
    hub.drain()
    expect(b.provider.awareness.getStates().has(a.doc.clientID)).toBe(true)

    a.provider.destroy()
    hub.drain()
    expect(b.provider.awareness.getStates().has(a.doc.clientID)).toBe(false)
  })

  it('applies an addressed answer only on the peer it is addressed to', () => {
    hub = new TransportHub()
    const b = peer()
    const c = peer()
    b.transport.goOnline()
    c.transport.goOnline()
    hub.drain()

    const outside = new Y.Doc()
    edit(outside, 'for-b-only')
    const data = toBase64(Y.encodeStateAsUpdate(outside))
    hub.inject({ type: 'sync-step-2', from: 'outsider', to: b.provider.peerId, data })
    hub.drain()
    expect(text(b.doc)).toBe('for-b-only')
    expect(text(c.doc)).toBe('')
  })

  it('ignores its own messages coming back', () => {
    hub = new TransportHub()
    const a = peer()
    a.transport.goOnline()
    hub.drain()
    const outside = new Y.Doc()
    edit(outside, 'echo')
    hub.inject({ type: 'update', from: a.provider.peerId, data: toBase64(Y.encodeStateAsUpdate(outside)) })
    hub.drain()
    expect(text(a.doc)).toBe('')
  })
})
