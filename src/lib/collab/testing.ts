import * as Y from 'yjs'
import type { DocStore } from '@/server/docs/docStore'
import { saveWithMerge } from '@/server/docs/saveWithMerge'
import { fromBase64, toBase64 } from './encoding'
import type { CollabMessage, CollabTransport, TransportHandlers } from './transport'

// Test doubles for the collab modules. Not imported by app code.

/**
 * A broadcast room in memory. Messages are queued and delivered by
 * `drain()`, which also proves the exchange ends: it throws if delivery
 * goes on past a limit.
 */
export class TransportHub {
  private peers = new Map<number, { handlers: TransportHandlers; online: boolean }>()
  private queue: { target: number; message: CollabMessage }[] = []
  private nextId = 1
  delivered = 0
  sent: CollabMessage[] = []

  createTransport(): CollabTransport & { goOnline(): void; goOffline(): void } {
    const id = this.nextId++
    const hub = this
    return {
      connect(handlers) {
        hub.peers.set(id, { handlers, online: false })
        handlers.onStatus('connecting')
      },
      send(message) {
        const self = hub.peers.get(id)
        if (!self?.online) return
        hub.sent.push(message)
        for (const [peerId, peer] of Array.from(hub.peers)) {
          if (peerId !== id && peer.online) hub.queue.push({ target: peerId, message })
        }
      },
      destroy() {
        hub.peers.delete(id)
      },
      goOnline() {
        const peer = hub.peers.get(id)
        if (!peer) return
        peer.online = true
        peer.handlers.onStatus('connected')
      },
      goOffline() {
        const peer = hub.peers.get(id)
        if (!peer) return
        peer.online = false
        hub.queue = hub.queue.filter((q) => q.target !== id)
        peer.handlers.onStatus('disconnected')
      },
    }
  }

  /** Delivers a hand-made message to every online peer, as if from outside. */
  inject(message: CollabMessage) {
    for (const [peerId, peer] of Array.from(this.peers)) {
      if (peer.online) this.queue.push({ target: peerId, message })
    }
  }

  drain(limit = 1000) {
    let count = 0
    while (this.queue.length > 0) {
      if (++count > limit) throw new Error(`message exchange did not end after ${limit} deliveries`)
      const { target, message } = this.queue.shift()!
      const peer = this.peers.get(target)
      if (peer?.online) {
        this.delivered++
        peer.handlers.onMessage(message)
      }
    }
  }
}

/**
 * The doc route's contract in memory: seed only into an empty note, and
 * saves through the route's own `saveWithMerge` (ADR-006) over a store that
 * mirrors KyselyDocStore, so a stale save gets the same answer as in the app.
 */
export class FakeDocServer {
  state: string | null
  body = ''
  version: number
  requests: { payload: Record<string, unknown>; keepalive: boolean }[] = []
  /** Answer the next N requests with this status instead. */
  failNext: { status: number; count: number } | null = null
  /** Called before each request is answered, to let a test interleave. */
  beforeAnswer?: () => Promise<void> | void

  constructor(initial: { state: Uint8Array | null; version?: number }) {
    this.state = initial.state ? toBase64(initial.state) : null
    this.version = initial.version ?? 0
  }

  storedDoc(): Y.Doc {
    const doc = new Y.Doc()
    if (this.state) Y.applyUpdate(doc, fromBase64(this.state))
    return doc
  }

  fetch: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body)) as {
      state: string
      body: string
      expectedVersion: number
      seed?: boolean
      leaving?: boolean
    }
    this.requests.push({ payload, keepalive: Boolean(init?.keepalive) })
    await this.beforeAnswer?.()
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--
      return json({ error: 'boom' }, this.failNext.status)
    }
    if (payload.seed) {
      if (this.version !== 0 || this.state !== null) return json({ state: this.state, version: this.version }, 409)
      this.state = payload.state
      this.body = payload.body
      this.version += 1
      return json({ version: this.version }, 200)
    }
    const result = await saveWithMerge(this.store, {
      noteId: 'n1',
      expectedVersion: payload.expectedVersion,
      state: payload.state,
      body: payload.body,
      leaving: payload.leaving === true,
    })
    if (result.ok) return json(result.state ? { version: result.version, state: result.state } : { version: result.version }, 200)
    if (result.reason === 'not-found') return json({ error: 'Note not found' }, 404)
    return json({ state: result.current.state, version: result.current.version }, 409)
  }

  /** Another client's save: `value` appended to the stored document, on the stored version. */
  otherClientSaves(value: string) {
    const doc = this.storedDoc()
    const t = doc.getText('t')
    t.insert(t.length, value)
    this.state = toBase64(Y.encodeStateAsUpdate(doc))
    this.body = t.toString()
    this.version += 1
  }

  private store: DocStore = {
    load: async () => ({ state: this.state, body: this.body, version: this.version }),
    save: async ({ expectedVersion, state, body }) => {
      if (expectedVersion !== this.version) {
        return { ok: false, reason: 'conflict', current: { state: this.state, body: this.body, version: this.version } }
      }
      this.state = state
      this.body = body
      this.version += 1
      return { ok: true, version: this.version }
    },
    seed: async () => {
      throw new Error('seeds are answered in fetch')
    },
  }
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
