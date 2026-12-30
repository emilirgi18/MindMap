// CollabTransport (ADR-003 §1): how peers editing one note reach each other.
// The provider only knows this interface; Supabase Realtime is one adapter.

export type CollabMessageType = 'sync-step-1' | 'sync-step-2' | 'update' | 'awareness'

export interface CollabMessage {
  type: CollabMessageType
  /** The sending provider's peer id. */
  from: string
  /** Set on answers meant for one peer; absent means everyone. */
  to?: string
  /** A sync-step-1 sent in answer to another; it is never answered with one again. */
  reply?: boolean
  /** Base64 of the Yjs state vector, update, or awareness update. */
  data: string
}

export type TransportStatus = 'connecting' | 'connected' | 'disconnected'

export interface TransportHandlers {
  onMessage(message: CollabMessage): void
  /** `connected` fires on the first join and again after every rejoin. */
  onStatus(status: TransportStatus): void
}

export interface CollabTransport {
  connect(handlers: TransportHandlers): void
  send(message: CollabMessage): void
  destroy(): void
}

const TYPES = new Set<CollabMessageType>(['sync-step-1', 'sync-step-2', 'update', 'awareness'])

/** Messages arrive from other browsers, so check their shape before use. */
export function isCollabMessage(value: unknown): value is CollabMessage {
  if (typeof value !== 'object' || value === null) return false
  const m = value as Record<string, unknown>
  return (
    typeof m.type === 'string' &&
    TYPES.has(m.type as CollabMessageType) &&
    typeof m.from === 'string' &&
    (m.to === undefined || typeof m.to === 'string') &&
    (m.reply === undefined || typeof m.reply === 'boolean') &&
    typeof m.data === 'string'
  )
}
