// For the tests of views that read a workspace's GET routes (DL-T25), in
// jsdom with fake timers:
// - `routes`: the app's routes behind a stubbed fetch, answered as set, or
//   held in flight until released;
// - a fake of the revision module that the test moves by hand (`moved`), with
//   `notifyWorkspaceChanged` a spy;
// - `render` and `settle`, under React's act.
// - `withAccess`: the member's access (DL-T27) around a view, as the
//   workspace layout gives it; without it a view is read-only.
// A test file mocks the revision module with `fakeRevisionModule` and calls
// `resetViews` before each test and `cleanUpViews` after it.

import { act, createElement, useEffect, useRef, type ReactElement } from 'react'
import { createRoot } from 'react-dom/client'
import { vi } from 'vitest'
import { WorkspaceAccessProvider } from '@/components/shell/workspaceAccess'
import type { WorkspaceAccess } from '@/lib/data/access'

/** An editor's access: writes, but doesn't see restricted notes, invite or manage members. */
export const EDITOR_ACCESS: WorkspaceAccess = { canWrite: true, canSeeRestricted: false, canInvite: false, canManageMembers: false }
/** An owner's access in a shared workspace: everything. */
export const OWNER_ACCESS: WorkspaceAccess = { canWrite: true, canSeeRestricted: true, canInvite: true, canManageMembers: true }

/** The view inside the workspace layout's access, as a member with `access`. */
export function withAccess(access: WorkspaceAccess, element: ReactElement): ReactElement {
  return createElement(WorkspaceAccessProvider, { access, children: element })
}

type Answer = { status: number; body: unknown }

export const routes = {
  answers: new Map<string, Answer>(),
  offline: false,
  /** Hold answers until release(): requests in flight. */
  hold: false,
  held: [] as (() => void)[],
  /** The path of each request, and its signal. */
  calls: [] as string[],
  signals: [] as (AbortSignal | undefined)[],
  answer(path: string, body: unknown, status = 200) {
    this.answers.set(path, { status, body })
  },
  /** Sends the held answers, in the order given (by request, first is 0) or as they were asked. */
  release(order?: number[]) {
    const held = this.held.splice(0)
    for (const i of order ?? held.map((_, i) => i)) held[i]()
  },
}

function fakeFetch(path: string, init?: RequestInit): Promise<Response> {
  routes.calls.push(path)
  routes.signals.push(init?.signal ?? undefined)
  if (routes.offline) return Promise.reject(new TypeError('Failed to fetch'))
  const answer = routes.answers.get(path) ?? { status: 404, body: { error: 'No such route in this test' } }
  // As the route has it now: an answer in flight is from before any later change.
  const body = JSON.parse(JSON.stringify(answer.body)) as unknown
  const response = { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => body } as Response
  if (!routes.hold) return Promise.resolve(response)
  return new Promise((resolve) => routes.held.push(() => resolve(response)))
}

/** Who listens to each workspace's revision, as the fake hook registers them. */
const listeners = new Set<{ workspaceId: string; onChange: () => void }>()

export const revision = {
  /** The workspace's revision moved: each view listening to it is told, as the poller would. */
  moved(workspaceId: string) {
    for (const l of [...listeners]) if (l.workspaceId === workspaceId) l.onChange()
  },
  listening(workspaceId: string) {
    return [...listeners].filter((l) => l.workspaceId === workspaceId).length
  },
  notified: vi.fn<(workspaceId: string) => void>(),
}

function useFakeWorkspaceRevision(workspaceId: string, onChange: () => void) {
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })
  useEffect(() => {
    const entry = { workspaceId, onChange: () => latest.current() }
    listeners.add(entry)
    return () => {
      listeners.delete(entry)
    }
  }, [workspaceId])
}

/**
 * The revision module with the hook and the notice faked. vi.mock runs before
 * the imports, so: `vi.mock('@/lib/data/revision', async (original) =>
 * (await import('@/lib/data/testing/views')).fakeRevisionModule(original))`.
 */
export async function fakeRevisionModule(original: () => Promise<unknown>) {
  return {
    ...(await original() as object),
    useWorkspaceRevision: useFakeWorkspaceRevision,
    notifyWorkspaceChanged: (workspaceId: string) => revision.notified(workspaceId),
  }
}

const mounted: (() => Promise<void>)[] = []

export async function render(element: ReactElement) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  await act(async () => root.render(element))
  let gone = false
  const unmount = async () => {
    if (gone) return
    gone = true
    await act(async () => root.unmount())
    container.remove()
  }
  mounted.push(unmount)
  return {
    container,
    rerender: (next: ReactElement) => act(async () => root.render(next)),
    unmount,
  }
}

/** Lets answers, effects and `ms` of timers run. */
export const settle = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms))

export function resetViews() {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  Object.assign(routes, { offline: false, hold: false, held: [], calls: [], signals: [] })
  routes.answers.clear()
  revision.notified.mockClear()
}

export async function cleanUpViews() {
  for (const unmount of mounted.splice(0)) await unmount()
  routes.hold = false
  routes.release()
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
}
