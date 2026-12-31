'use client'

import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from './supabase/client'

// The cross-tab "refresh" broadcast for a workspace travels on one realtime
// channel, `workspace-sync-<id>`, shared by every view in the tab.
//
// realtime-js keeps one channel per name on a client: asking for a name that is
// already open hands back that same channel. Views that each opened their own
// copy were really sharing one, so the first view to unmount tore it down for
// the rest, and listeners for database changes added after it had joined were
// never registered with the server (supabase-js 2.121 throws on them). Views
// that also want database changes open their own channel under a different
// name; this module only carries the refresh broadcast.

/** How long an unused channel stays open, so a quick remount reuses it. */
export const RELEASE_DELAY_MS = 3_000

type Entry = {
  channel: RealtimeChannel | null
  listeners: Set<() => void>
  joined: boolean
  wantsSend: boolean
  releaseTimer: ReturnType<typeof setTimeout> | undefined
}

const entries = new Map<string, Entry>()
// removeChannel waits for the server to confirm the leave, and until then the
// old channel is still registered under the same name. A new channel for that
// workspace is only opened once the old one is gone.
const closing = new Map<string, Promise<unknown>>()

function acquire(workspaceId: string): Entry {
  const existing = entries.get(workspaceId)
  if (existing) {
    clearTimeout(existing.releaseTimer)
    existing.releaseTimer = undefined
    return existing
  }

  const entry: Entry = { channel: null, listeners: new Set(), joined: false, wantsSend: false, releaseTimer: undefined }
  entries.set(workspaceId, entry)

  const open = () => {
    if (entries.get(workspaceId) !== entry) return
    const channel = createClient().channel(`workspace-sync-${workspaceId}`, {
      config: { broadcast: { self: false } },
    })
    entry.channel = channel
    channel
      .on('broadcast', { event: 'refresh' }, () => {
        entry.listeners.forEach((listener) => listener())
      })
      // Called again with SUBSCRIBED after every automatic rejoin.
      .subscribe((status) => {
        entry.joined = status === 'SUBSCRIBED'
        if (entry.joined) flush(workspaceId, entry)
      })
  }

  const previous = closing.get(workspaceId)
  if (previous) void previous.then(open, open)
  else open()
  return entry
}

function flush(workspaceId: string, entry: Entry) {
  if (!entry.wantsSend || !entry.joined || !entry.channel) return
  entry.wantsSend = false
  void entry.channel.send({ type: 'broadcast', event: 'refresh', payload: {} })
  releaseIfUnused(workspaceId, entry)
}

function releaseIfUnused(workspaceId: string, entry: Entry) {
  if (entry.listeners.size > 0 || entry.wantsSend || entry.releaseTimer) return
  entry.releaseTimer = setTimeout(() => {
    if (entries.get(workspaceId) !== entry) return
    entries.delete(workspaceId)
    if (!entry.channel) return
    const done: Promise<unknown> = createClient()
      .removeChannel(entry.channel)
      .finally(() => {
        if (closing.get(workspaceId) === done) closing.delete(workspaceId)
      })
    closing.set(workspaceId, done)
  }, RELEASE_DELAY_MS)
}

let channelSeq = 0

/**
 * A channel name no other channel on this client uses, for channels whose name
 * other tabs never need to match (database changes). A fixed name could hand
 * back a channel that is still leaving after a quick remount.
 */
export function freshChannelName(prefix: string) {
  channelSeq += 1
  return `${prefix}-${channelSeq}`
}

/** Calls `listener` whenever another tab broadcasts a refresh for this workspace. */
export function onWorkspaceRefresh(workspaceId: string, listener: () => void): () => void {
  const entry = acquire(workspaceId)
  // Wrapped so the same function registered twice is still two subscriptions.
  const subscription = () => listener()
  entry.listeners.add(subscription)
  return () => {
    entry.listeners.delete(subscription)
    releaseIfUnused(workspaceId, entry)
  }
}

/** Tells every other tab viewing this workspace to refetch. */
export function broadcastRefresh(workspaceId: string) {
  const entry = acquire(workspaceId)
  entry.wantsSend = true
  flush(workspaceId, entry)
}
