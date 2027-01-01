import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js'
import { CollabTokenSource } from './realtimeToken'
import { isCollabMessage, type CollabTransport, type TransportHandlers } from './transport'

const EVENT = 'collab'

/** Waits before joining again after a refusal, a timeout or a close: longer each time, reset once joined. */
export const REJOIN_DELAYS_MS = [1000, 2000, 5000, 10_000, 30_000] as const

export type RealtimeClientLike = Pick<SupabaseClient, 'channel' | 'removeChannel' | 'realtime'>

export interface RealtimeDeps {
  client: RealtimeClientLike
  tokens: CollabTokenSource
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

let shared: RealtimeDeps | null = null

/**
 * The page's one Realtime connection for note editing, with its own client:
 * its accessToken callback returns the app's token. The app's Supabase client
 * can't carry it, because its built-in callback would put the anonymous key
 * back on every heartbeat. Null without the two public settings, so a local
 * run without Supabase edits alone.
 */
export function sharedRealtime(): RealtimeDeps | null {
  if (shared) return shared
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return null
  const tokens = new CollabTokenSource()
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'mindmap-collab' },
    realtime: { accessToken: () => tokens.get() },
  })
  shared = { client, tokens }
  return shared
}

/**
 * Supabase Realtime adapter: the private broadcast channel `collab:<noteId>`.
 * Realtime lets the page in when the token's `collab` claim lists the topic
 * (the claim policies in 000015): `read` to join, `write` to send.
 */
export function createSupabaseTransport(noteId: string, deps: RealtimeDeps | null = sharedRealtime()): CollabTransport {
  const setTimer = deps?.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = deps?.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>))
  let handlers: TransportHandlers | null = null
  let channel: RealtimeChannel | null = null
  let retry: unknown = null
  let attempt = 0
  let destroyed = false

  function join() {
    if (destroyed || !deps || !handlers) return
    const { client, tokens } = deps
    const on = handlers
    const ch = client.channel(`collab:${noteId}`, { config: { private: true, broadcast: { self: false, ack: false } } })
    channel = ch
    ch.on('broadcast', { event: EVENT }, ({ payload }) => {
      if (channel === ch && isCollabMessage(payload)) on.onMessage(payload)
    })
    // The token must be on the socket before the join goes out (DL-T1):
    // setAuth() with no argument asks the token source, through the callback.
    // Realtime keeps the last token when the request fails; should setAuth
    // fail anyway, it joins regardless, and a refusal starts the retries.
    const ready = client.realtime.setAuth().catch(() => undefined)
    void ready.then(() => {
      if (destroyed || channel !== ch) return
      ch.subscribe((status) => {
        if (destroyed || channel !== ch) return
        if (status === 'SUBSCRIBED') {
          attempt = 0
          on.onStatus('connected')
          return
        }
        // Refused (the token lacks the topic, or ran out), timed out, or
        // closed by the server: start again with a new token, a little later.
        on.onStatus('disconnected')
        tokens.invalidate()
        channel = null
        void client.removeChannel(ch)
        const delay = REJOIN_DELAYS_MS[Math.min(attempt, REJOIN_DELAYS_MS.length - 1)]
        attempt++
        retry = setTimer(() => {
          retry = null
          join()
        }, delay)
      })
    })
  }

  return {
    connect(h) {
      if (handlers || destroyed) return
      handlers = h
      h.onStatus('connecting')
      if (!deps) {
        h.onStatus('disconnected')
        return
      }
      deps.tokens.add(noteId)
      join()
    },

    send(message) {
      void channel?.send({ type: 'broadcast', event: EVENT, payload: message })
    },

    destroy() {
      if (destroyed) return
      destroyed = true
      if (retry !== null) clearTimer(retry)
      retry = null
      deps?.tokens.remove(noteId)
      if (channel && deps) void deps.client.removeChannel(channel)
      channel = null
    },
  }
}
