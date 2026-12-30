import * as Y from 'yjs'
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
 * The doc route's contract in memory: version-checked saves, seed only into
 * an empty note, 409 with the stored state on a miss. Mirrors KyselyDocStore.
 */
export class FakeDocServer {
  state: string | null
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
    }
    this.requests.push({ payload, keepalive: Boolean(init?.keepalive) })
    await this.beforeAnswer?.()
    if (this.failNext && this.failNext.count > 0) {
      this.failNext.count--
      return json({ error: 'boom' }, this.failNext.status)
    }
    const fits = payload.seed ? this.version === 0 && this.state === null : payload.expectedVersion === this.version
    if (!fits) return json({ state: this.state, version: this.version }, 409)
    this.state = payload.state
    this.version += 1
    return json({ version: this.version }, 200)
  }
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
