'use client'

import { useEffect, useEffectEvent } from 'react'
import { fetchJson, FetchJsonError } from './fetchJson'

// Other people's changes reach an open tab by polling (ADR-008, DL-T24).
// Every write adds 1 to its workspace's revision; each tab asks
// GET /api/w/<id>/revision and tells the views that listen when the number
// moves, and each view then refetches its own route.
//
// One poller per workspace per tab, however many views listen:
// - every 5 s while the tab is visible, at once when it becomes visible or
//   gets focus, and not at all while hidden;
// - after failures in a row, 5, 10, 20, 40, then every 60 s, and back to
//   5 s after a success;
// - at once when another tab of this browser says it wrote
//   (BroadcastChannel `mindmap:workspace:<id>`), and when this tab did
//   (notifyWorkspaceChanged). A poll then runs again after one in flight,
//   which may have been answered before the write landed.
// The first poll only learns the number. With nobody listening the poller
// asks nothing, and a view that starts listening again within 3 s is told of
// what changed meanwhile; after that the poller closes.

/** How often a visible tab asks. */
export const POLL_MS = 5_000
/** The longest wait after failures. */
export const MAX_BACKOFF_MS = 60_000
/** How long a poller with nobody listening stays, so moving between a workspace's pages keeps its revision. */
export const RELEASE_DELAY_MS = 3_000

/** The wait before the next poll after `failures` failed polls in a row. */
export function nextPollDelay(failures: number): number {
  return failures <= 0 ? POLL_MS : Math.min(POLL_MS * 2 ** (failures - 1), MAX_BACKOFF_MS)
}

/** The channel a workspace's tabs share in this browser. */
export const channelName = (workspaceId: string) => `mindmap:workspace:${workspaceId}`

type Listener = () => void

interface Poller {
  readonly workspaceId: string
  readonly listeners: Set<Listener>
  readonly channel: BroadcastChannel | null
  detach: () => void
  /** The last revision the route answered, or null before the first answer. */
  revision: number | null
  /** The last answer was 401 or 404: signed out, or no longer a member. */
  refused: boolean
  failures: number
  timer: ReturnType<typeof setTimeout> | undefined
  releaseTimer: ReturnType<typeof setTimeout> | undefined
  request: AbortController | null
  /** Poll again once the request in flight is answered. */
  again: boolean
  closed: boolean
}

const pollers = new Map<string, Poller>()

const visible = () => document.visibilityState === 'visible'

function tell(p: Poller) {
  for (const listener of [...p.listeners]) {
    try {
      listener()
    } catch (err) {
      // One view's refetch failing to start doesn't keep the others stale.
      console.error('[data-layer] a revision listener threw', err)
    }
  }
}

/**
 * Asks for the revision now. `fresh`: a write has just landed, so a request
 * already in flight may be too early and another follows it.
 */
async function poll(p: Poller, fresh = false): Promise<void> {
  if (p.closed) return
  if (p.request) {
    if (fresh) p.again = true
    return
  }
  clearTimeout(p.timer)
  p.timer = undefined
  // Hidden, or nobody listening: ask nothing until that changes.
  if (!visible() || p.listeners.size === 0) return

  const request = new AbortController()
  p.request = request
  let changed = false
  try {
    const { revision } = await fetchJson<{ revision: unknown }>(`/api/w/${encodeURIComponent(p.workspaceId)}/revision`, { signal: request.signal })
    if (typeof revision !== 'number') throw new FetchJsonError('server', 200)
    changed = p.refused || (p.revision !== null && revision !== p.revision)
    p.revision = revision
    p.refused = false
    p.failures = 0
  } catch (err) {
    if (p.closed) return
    p.failures += 1
    // Signed out, or removed from the workspace: the views' own reads say so, so they're told, once.
    const refused = err instanceof FetchJsonError && (err.failure === 'signed-out' || err.failure === 'not-found')
    changed = refused && !p.refused
    if (refused) p.refused = true
  } finally {
    if (p.request === request) p.request = null
  }
  if (p.closed) return
  if (changed) tell(p)
  if (p.again) {
    p.again = false
    return poll(p)
  }
  p.timer = setTimeout(() => void poll(p), nextPollDelay(p.failures))
}

function open(workspaceId: string): Poller {
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(channelName(workspaceId)) : null
  const p: Poller = {
    workspaceId,
    listeners: new Set(),
    channel,
    detach: () => {},
    revision: null,
    refused: false,
    failures: 0,
    timer: undefined,
    releaseTimer: undefined,
    request: null,
    again: false,
    closed: false,
  }
  const onVisibility = () => {
    if (visible()) void poll(p)
  }
  const onFocus = () => void poll(p)
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('focus', onFocus)
  if (channel) channel.onmessage = () => void poll(p, true)
  p.detach = () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('focus', onFocus)
    channel?.close()
  }
  pollers.set(workspaceId, p)
  return p
}

function close(p: Poller) {
  p.closed = true
  clearTimeout(p.timer)
  clearTimeout(p.releaseTimer)
  p.request?.abort()
  p.detach()
  pollers.delete(p.workspaceId)
}

/**
 * Calls `onChange` whenever the workspace's revision moves, or this user
 * loses access to it, until the returned function is called.
 */
export function subscribeWorkspaceRevision(workspaceId: string, onChange: () => void): () => void {
  const p = pollers.get(workspaceId) ?? open(workspaceId)
  clearTimeout(p.releaseTimer)
  p.releaseTimer = undefined
  // A wrapper, so one callback listening twice is two listeners.
  const listener: Listener = () => onChange()
  p.listeners.add(listener)
  if (p.listeners.size === 1) void poll(p)
  return () => {
    if (!p.listeners.delete(listener) || p.listeners.size > 0 || p.closed) return
    clearTimeout(p.timer)
    p.timer = undefined
    p.releaseTimer = setTimeout(() => close(p), RELEASE_DELAY_MS)
  }
}

/**
 * For after a write that landed (an action's `{ data }`): this tab's views
 * refetch once the revision has moved, and so do this browser's other tabs
 * on the workspace.
 */
export function notifyWorkspaceChanged(workspaceId: string): void {
  const p = pollers.get(workspaceId)
  if (p) void poll(p, true)
  if (p?.channel) {
    p.channel.postMessage('changed')
  } else if (typeof BroadcastChannel === 'function') {
    const channel = new BroadcastChannel(channelName(workspaceId))
    channel.postMessage('changed')
    channel.close()
  }
}

/** subscribeWorkspaceRevision for a mounted view; the latest `onChange` is the one called. */
export function useWorkspaceRevision(workspaceId: string, onChange: () => void): void {
  const changed = useEffectEvent(onChange)
  useEffect(() => subscribeWorkspaceRevision(workspaceId, () => changed()), [workspaceId])
}
