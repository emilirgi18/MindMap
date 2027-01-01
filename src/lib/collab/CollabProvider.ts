import * as Y from 'yjs'
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'
import { fromBase64, toBase64 } from './encoding'
import { REMOTE } from './origins'
import type { CollabMessage, CollabTransport, TransportStatus } from './transport'

interface ProviderOptions {
  doc: Y.Doc
  transport: CollabTransport
  onStatus?: (status: TransportStatus) => void
  /**
   * False for a viewer: it sends nothing at all, neither edits nor its state
   * vector nor presence, because Realtime refuses its sends (ADR-008). It
   * follows others' edits, and reloads the stored document for what it
   * missed (gaps.ts).
   */
  canSend?: boolean
  /** For tests; a random id otherwise. */
  peerId?: string
}

/**
 * Relays one note's Yjs document between peers (ADR-003 §2).
 *
 * Catch-up: every time the transport connects (first join and every rejoin)
 * the provider sends its state vector (sync-step-1). Each peer answers with
 * what the sender is missing (sync-step-2) and, unless the step-1 was itself
 * a reply, its own state vector, so the sender's edits flow back too. Replies
 * are addressed and never answered with another step-1, so it always ends.
 */
export class CollabProvider {
  readonly doc: Y.Doc
  readonly awareness: Awareness
  readonly peerId: string

  private readonly transport: CollabTransport
  private readonly onStatus?: (status: TransportStatus) => void
  private readonly canSend: boolean
  private connected = false
  private destroyed = false

  constructor({ doc, transport, onStatus, canSend = true, peerId }: ProviderOptions) {
    this.doc = doc
    this.transport = transport
    this.onStatus = onStatus
    this.canSend = canSend
    this.peerId = peerId ?? crypto.randomUUID()
    this.awareness = new Awareness(doc)

    doc.on('update', this.handleDocUpdate)
    this.awareness.on('update', this.handleAwarenessUpdate)
    transport.connect({ onMessage: this.handleMessage, onStatus: this.handleStatus })
  }

  get isConnected(): boolean {
    return this.connected
  }

  setUser(user: { name: string; color: string }) {
    this.awareness.setLocalStateField('user', user)
  }

  destroy() {
    if (this.destroyed) return
    // Tell peers this cursor is gone while the channel is still open.
    this.awareness.setLocalState(null)
    this.destroyed = true
    this.doc.off('update', this.handleDocUpdate)
    this.awareness.off('update', this.handleAwarenessUpdate)
    this.awareness.destroy()
    this.transport.destroy()
  }

  private send(message: Omit<CollabMessage, 'from'>) {
    if (this.destroyed || !this.connected || !this.canSend) return
    this.transport.send({ ...message, from: this.peerId })
  }

  private stateVector(): string {
    return toBase64(Y.encodeStateVector(this.doc))
  }

  private sendAwareness() {
    if (this.awareness.getLocalState() === null) return
    this.send({ type: 'awareness', data: toBase64(encodeAwarenessUpdate(this.awareness, [this.awareness.clientID])) })
  }

  private handleStatus = (status: TransportStatus) => {
    if (this.destroyed) return
    this.connected = status === 'connected'
    if (this.connected) {
      this.send({ type: 'sync-step-1', data: this.stateVector() })
      this.sendAwareness()
    }
    this.onStatus?.(status)
  }

  private handleMessage = (message: CollabMessage) => {
    if (this.destroyed) return
    if (message.from === this.peerId) return
    if (message.to !== undefined && message.to !== this.peerId) return
    try {
      this.apply(message)
    } catch (error) {
      // A malformed message from one peer must not stop the relay.
      console.error('[collab] ignored a message that could not be applied', { type: message.type, error })
    }
  }

  private apply(message: CollabMessage) {
    switch (message.type) {
      case 'sync-step-1': {
        const theirVector = fromBase64(message.data)
        this.send({ type: 'sync-step-2', to: message.from, data: toBase64(Y.encodeStateAsUpdate(this.doc, theirVector)) })
        if (!message.reply) {
          this.send({ type: 'sync-step-1', to: message.from, reply: true, data: this.stateVector() })
          // A newcomer has no cursors yet: show it ours.
          this.sendAwareness()
        }
        return
      }
      case 'sync-step-2':
      case 'update':
        Y.applyUpdate(this.doc, fromBase64(message.data), REMOTE)
        return
      case 'awareness':
        applyAwarenessUpdate(this.awareness, fromBase64(message.data), REMOTE)
        return
    }
  }

  private handleDocUpdate = (update: Uint8Array, origin: unknown) => {
    // Peers' updates are theirs to relay. Everything else (local edits and
    // merged stored state) goes out so every peer converges.
    if (origin === REMOTE) return
    this.send({ type: 'update', data: toBase64(update) })
  }

  private handleAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ) => {
    if (origin === REMOTE) return
    const changed = [...added, ...updated, ...removed]
    this.send({ type: 'awareness', data: toBase64(encodeAwarenessUpdate(this.awareness, changed)) })
  }
}
