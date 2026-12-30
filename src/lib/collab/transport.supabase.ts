import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { isCollabMessage, type CollabTransport } from './transport'

const EVENT = 'collab'

/**
 * Supabase Realtime adapter: the private broadcast channel `collab:<noteId>`.
 * Realtime checks the realtime.messages policies (can_access_collab_topic,
 * ADR-001) when joining, so only people who can read the note get in.
 */
export function createSupabaseTransport(supabase: SupabaseClient, noteId: string): CollabTransport {
  let channel: RealtimeChannel | null = null
  let destroyed = false

  return {
    connect({ onMessage, onStatus }) {
      if (channel || destroyed) return
      const ch = supabase.channel(`collab:${noteId}`, {
        config: { private: true, broadcast: { self: false, ack: false } },
      })
      channel = ch
      ch.on('broadcast', { event: EVENT }, ({ payload }) => {
        if (isCollabMessage(payload)) onMessage(payload)
      })
      onStatus('connecting')
      // Private channels are authorized with the user's JWT at join time, so
      // hand it to the realtime client before subscribing.
      void supabase.realtime.setAuth().then(() => {
        if (destroyed) return
        // realtime-js calls this again with SUBSCRIBED after every automatic
        // rejoin, which is what starts the catch-up again.
        ch.subscribe((status) => {
          if (destroyed) return
          if (status === 'SUBSCRIBED') onStatus('connected')
          else onStatus('disconnected')
        })
      })
    },

    send(message) {
      void channel?.send({ type: 'broadcast', event: EVENT, payload: message })
    },

    destroy() {
      destroyed = true
      if (channel) void supabase.removeChannel(channel)
      channel = null
    },
  }
}
