'use client'

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { fetchJson, FetchJsonError } from './fetchJson'
import { nextPollDelay, useWorkspaceRevision } from './revision'

// How a view keeps one of its workspace's GET routes in view (DL-T25): the
// page renders it first, then the view reads the route itself, once on mount
// (the page's data may be from before a change that landed since), and
// again whenever the workspace's revision moves.
// - A newer read replaces one in flight.
// - An answer to a read started before a change the view just showed
//   (edited()) is dropped: the write's own revision brings the next read.
// - Signed out or no longer allowed (401, 404): the page is rendered again,
//   so its own rules decide: sign-in, not found, or home.
// - No answer or a server error: it reads again after 5, 10, 20, 40, then
//   every 60 s, until an answer comes.
// - `hold` delays applying an answer (the board, while a drag is under way).

/** The path of one of a workspace's GET routes, such as `board` or `notes/search?q=…`. */
export function workspaceRoute(workspaceId: string, route: string): string {
  return `/api/w/${encodeURIComponent(workspaceId)}/${route}`
}

export interface WorkspaceData {
  /** Reads the route now; resolves once its answer is applied, dropped or given up on. */
  refetch: () => Promise<void>
  /** The view just showed a change of its own: answers to reads started before it are dropped. */
  edited: () => void
}

export interface WorkspaceDataOptions {
  /** Runs `apply` now or later, such as when a drag ends. Stable across renders. */
  hold?: (apply: () => void) => void
}

export function useWorkspaceData<T>(
  workspaceId: string,
  route: string,
  apply: (data: T) => void,
  { hold }: WorkspaceDataOptions = {},
): WorkspaceData {
  const router = useRouter()
  // The latest callbacks, without reading the route again when they change.
  const latest = useRef({ apply, hold, router })
  useLayoutEffect(() => {
    latest.current = { apply, hold, router }
  })
  const state = useRef({
    /** The latest read: a newer one aborts it, and only its answer lands. */
    request: null as AbortController | null,
    /** Changes the view has shown of its own. */
    edits: 0,
    failures: 0,
    retry: undefined as ReturnType<typeof setTimeout> | undefined,
    mounted: false,
  })

  const refetch = useCallback(async (): Promise<void> => {
    const s = state.current
    if (!s.mounted) return
    clearTimeout(s.retry)
    s.retry = undefined
    s.request?.abort()
    const request = new AbortController()
    s.request = request
    const editsAtStart = s.edits
    try {
      const data = await fetchJson<T>(workspaceRoute(workspaceId, route), { signal: request.signal })
      if (s.request !== request) return
      s.failures = 0
      const put = () => {
        if (s.mounted && s.edits === editsAtStart) latest.current.apply(data)
      }
      const { hold: later } = latest.current
      if (later) later(put)
      else put()
    } catch (err) {
      // replaced, or the view is gone (which clears the request)
      if (s.request !== request) return
      if (err instanceof FetchJsonError && (err.failure === 'signed-out' || err.failure === 'not-found')) {
        latest.current.router.refresh()
        return
      }
      s.failures += 1
      s.retry = setTimeout(() => void refetch(), nextPollDelay(s.failures))
    }
  }, [workspaceId, route])

  useEffect(() => {
    const s = state.current
    s.mounted = true
    void refetch()
    return () => {
      s.mounted = false
      s.request?.abort()
      s.request = null
      clearTimeout(s.retry)
      s.retry = undefined
      s.failures = 0
    }
  }, [refetch])

  useWorkspaceRevision(workspaceId, () => void refetch())

  const edited = useCallback(() => {
    state.current.edits += 1
  }, [])

  return { refetch, edited }
}
