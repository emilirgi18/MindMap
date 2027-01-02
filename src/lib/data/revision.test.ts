// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import {
  channelName,
  nextPollDelay,
  notifyWorkspaceChanged,
  POLL_MS,
  RELEASE_DELAY_MS,
  subscribeWorkspaceRevision,
  useWorkspaceRevision,
} from './revision'

// The revision poller in jsdom with fake timers, the network stubbed and a
// BroadcastChannel that delivers at once, as another tab's would a moment
// later. Each test leaves nobody listening and lets the pollers close, so
// the next starts with none.
const W = 'workspace-w'
const V = 'workspace-v'

/** The revision route, as this browser would reach it. */
const server = {
  revisions: new Map<string, number>(),
  /** Answers other than 200, by workspace. */
  status: new Map<string, number>(),
  /** A 200 whose body isn't a revision. */
  garbled: false,
  offline: false,
  /** Hold answers until release(): a request in flight. */
  hold: false,
  held: [] as (() => void)[],
  /** The workspace of each request, and when it was made. */
  calls: [] as string[],
  at: [] as number[],
  release() {
    for (const send of this.held.splice(0)) send()
  },
}

function fakeFetch(path: string): Promise<Response> {
  const ws = decodeURIComponent(/^\/api\/w\/([^/]+)\/revision$/.exec(path)?.[1] ?? 'unknown')
  server.calls.push(ws)
  server.at.push(Date.now())
  if (server.offline) return Promise.reject(new TypeError('Failed to fetch'))
  const status = server.status.get(ws) ?? 200
  // Made now, sent when released: an answer in flight is from before any later write.
  const body = status !== 200 ? { error: 'refused' } : server.garbled ? {} : { revision: server.revisions.get(ws) ?? 0 }
  const response = { ok: status === 200, status, json: async () => body } as Response
  if (!server.hold) return Promise.resolve(response)
  return new Promise((resolve) => server.held.push(() => resolve(response)))
}

/** BroadcastChannel as the browser has it, but delivering at once. */
class FakeChannel {
  static open = new Set<FakeChannel>()
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor(readonly name: string) {
    FakeChannel.open.add(this)
  }
  postMessage(data: unknown) {
    for (const other of FakeChannel.open) if (other !== this && other.name === this.name) other.onmessage?.({ data } as MessageEvent)
  }
  close() {
    FakeChannel.open.delete(this)
  }
  static named(name: string) {
    return [...FakeChannel.open].filter((c) => c.name === name)
  }
}

let visibility: DocumentVisibilityState = 'visible'
let stops: (() => void)[] = []
/** The test's own channels: other tabs of this browser. */
let tabs: FakeChannel[] = []
const anotherTab = (workspaceId: string) => {
  const tab = new FakeChannel(channelName(workspaceId))
  tabs.push(tab)
  return tab
}
const listen = (workspaceId: string, onChange: () => void) => {
  const stop = subscribeWorkspaceRevision(workspaceId, onChange)
  stops.push(stop)
  return stop
}
const flush = () => vi.advanceTimersByTimeAsync(0)
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const show = (shown: boolean) => {
  visibility = shown ? 'visible' : 'hidden'
  document.dispatchEvent(new Event('visibilitychange'))
}
const focus = () => window.dispatchEvent(new Event('focus'))
const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i])

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('fetch', vi.fn(fakeFetch))
  vi.stubGlobal('BroadcastChannel', FakeChannel)
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  visibility = 'visible'
  Object.assign(server, { garbled: false, offline: false, hold: false, held: [], calls: [], at: [] })
  server.revisions.clear()
  server.status.clear()
})

afterEach(async () => {
  for (const stop of stops.splice(0)) stop()
  server.hold = false
  server.release()
  await tick(RELEASE_DELAY_MS)
  for (const tab of tabs.splice(0)) tab.close()
  // Every poller closed with its channel, so the next test starts with none.
  expect([...FakeChannel.open]).toEqual([])
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the revision poller', () => {
  it('learns the revision first, then tells its listeners only when it moves, every 5 s', async () => {
    server.revisions.set(W, 3)
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    expect(server.calls).toEqual([W])
    await tick(POLL_MS)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([2, 0])

    server.revisions.set(W, 4)
    await tick(POLL_MS - 1)
    expect(server.calls).toHaveLength(2)
    await tick(1)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([3, 1])
    await tick(POLL_MS)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([4, 1])
  })

  it('asks once per workspace, however many views listen', async () => {
    const [a, b, c] = [vi.fn(), vi.fn(), vi.fn()]
    listen(W, a)
    listen(W, b)
    listen(V, c)
    await flush()
    expect([...server.calls].sort()).toEqual([V, W].sort())
    server.revisions.set(W, 1)
    await tick(POLL_MS)
    expect(server.calls.filter((ws) => ws === W)).toHaveLength(2)
    expect([a, b, c].map((f) => f.mock.calls.length)).toEqual([1, 1, 0])
  })

  it('asks nothing while the tab is hidden, and at once when it is shown or focused', async () => {
    visibility = 'hidden'
    const seen = vi.fn()
    listen(W, seen)
    await tick(60_000)
    expect(server.calls).toEqual([])
    focus()
    await flush()
    expect(server.calls).toEqual([])

    show(true)
    await flush()
    expect(server.calls).toHaveLength(1)
    show(false)
    await tick(POLL_MS * 3)
    expect(server.calls).toHaveLength(1)

    server.revisions.set(W, 2)
    show(true)
    await flush()
    expect([server.calls.length, seen.mock.calls.length]).toEqual([2, 1])

    // Focus asks at once, and the next poll is 5 s after it.
    await tick(1_000)
    focus()
    await flush()
    expect(server.calls).toHaveLength(3)
    await tick(POLL_MS - 1)
    expect(server.calls).toHaveLength(3)
    await tick(1)
    expect(server.calls).toHaveLength(4)
  })

  it('backs off after failures in a row, 5, 10, 20, 40, then 60 s, and back to 5 s after a success', async () => {
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    server.status.set(W, 500)
    await tick(5_000 + 5_000 + 10_000 + 20_000 + 40_000 + 60_000 + 60_000 - 1)
    server.status.delete(W)
    await tick(1 + 5_000)
    expect(gaps(server.at)).toEqual([5_000, 5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 5_000])
    expect(seen).not.toHaveBeenCalled()
    expect([0, 1, 2, 3, 4, 5, 6, 9].map(nextPollDelay)).toEqual([5_000, 5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000])
  })

  it('counts no answer, or an answer without a revision, as a failure', async () => {
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    server.offline = true
    await tick(5_000 + 5_000 + 10_000)
    server.offline = false
    server.garbled = true
    await tick(20_000 + 40_000)
    expect(gaps(server.at)).toEqual([5_000, 5_000, 10_000, 20_000, 40_000])
    expect(seen).not.toHaveBeenCalled()
  })

  it('tells its listeners once when the user is signed out or loses access, and again when it comes back', async () => {
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    server.status.set(W, 404)
    await tick(POLL_MS)
    expect(seen).toHaveBeenCalledTimes(1)
    await tick(5_000 + 10_000)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([4, 1])

    server.status.delete(W)
    await tick(20_000)
    expect(seen).toHaveBeenCalledTimes(2)
    server.status.set(W, 401)
    await tick(POLL_MS)
    expect(seen).toHaveBeenCalledTimes(3)
    // A server error isn't a refusal.
    server.status.set(W, 500)
    await tick(60_000)
    expect(seen).toHaveBeenCalledTimes(3)
  })

  it('asks at once when another tab of this browser wrote to the workspace', async () => {
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    const otherTab = anotherTab(W)
    const elsewhere = anotherTab(V)
    elsewhere.postMessage('changed')
    await flush()
    expect(server.calls).toHaveLength(1)

    server.revisions.set(W, 5)
    otherTab.postMessage('changed')
    await flush()
    expect([server.calls.length, seen.mock.calls.length]).toEqual([2, 1])
    // A hidden tab waits until it is shown.
    visibility = 'hidden'
    server.revisions.set(W, 6)
    otherTab.postMessage('changed')
    await flush()
    expect(server.calls).toHaveLength(2)
    show(true)
    await flush()
    expect([server.calls.length, seen.mock.calls.length]).toEqual([3, 2])

    // A message while a poll is in flight: that poll may have been answered before the other tab's write.
    server.hold = true
    await tick(POLL_MS)
    expect(server.calls).toHaveLength(4)
    server.revisions.set(W, 7)
    otherTab.postMessage('changed')
    server.hold = false
    server.release()
    await flush()
    expect([server.calls.length, seen.mock.calls.length]).toEqual([5, 3])
  })

  it('after this tab’s own write, its views refetch once and its other tabs are told', async () => {
    const seen = vi.fn()
    listen(W, seen)
    await flush()
    const otherTab = anotherTab(W)
    const heard = vi.fn()
    otherTab.onmessage = heard

    server.revisions.set(W, 1)
    notifyWorkspaceChanged(W)
    await flush()
    expect([server.calls.length, seen.mock.calls.length, heard.mock.calls.length]).toEqual([2, 1, 1])
    await tick(POLL_MS)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([3, 1])

    // A poll in flight may have been answered before the write: another follows it.
    server.hold = true
    await tick(POLL_MS)
    expect(server.calls).toHaveLength(4)
    server.revisions.set(W, 2)
    notifyWorkspaceChanged(W)
    await flush()
    expect(server.calls).toHaveLength(4)
    server.hold = false
    server.release()
    await flush()
    expect([server.calls.length, seen.mock.calls.length]).toEqual([5, 2])
  })

  it('tells the other tabs even when nothing in this tab listens, and asks nothing itself', async () => {
    const otherTab = anotherTab(V)
    const heard = vi.fn()
    otherTab.onmessage = heard
    notifyWorkspaceChanged(V)
    await flush()
    expect([server.calls, heard.mock.calls.length]).toEqual([[], 1])
    expect(FakeChannel.named(channelName(V))).toEqual([otherTab])
  })

  it('stops asking when nobody listens, and tells a view that comes back within 3 s what changed meanwhile', async () => {
    const stop = listen(W, vi.fn())
    await flush()
    stop()
    // Nothing scheduled but the close.
    expect(vi.getTimerCount()).toBe(1)
    server.revisions.set(W, 1)
    // Nobody to tell, so nothing asks: not focus, another tab or a write here.
    focus()
    anotherTab(W).postMessage('changed')
    notifyWorkspaceChanged(W)
    await tick(RELEASE_DELAY_MS - 1)
    expect(server.calls).toHaveLength(1)

    const back = vi.fn()
    listen(W, back)
    await flush()
    expect([server.calls.length, back.mock.calls.length]).toEqual([2, 1])
    // It stays open for the view that came back.
    server.revisions.set(W, 2)
    await tick(POLL_MS)
    expect([server.calls.length, back.mock.calls.length]).toEqual([3, 2])
  })

  it('closes 3 s after the last view leaves, and starts afresh after that', async () => {
    const seen = vi.fn()
    const stop = listen(W, seen)
    await flush()
    stop()
    await tick(RELEASE_DELAY_MS)
    expect(FakeChannel.named(channelName(W))).toEqual([])
    focus()
    show(true)
    notifyWorkspaceChanged(W)
    await flush()
    expect(server.calls).toHaveLength(1)

    server.revisions.set(W, 9)
    const fresh = vi.fn()
    listen(W, fresh)
    await flush()
    expect([server.calls.length, fresh.mock.calls.length, seen.mock.calls.length]).toEqual([2, 0, 0])
  })

  it('drops an answer that comes after it closed', async () => {
    const seen = vi.fn()
    const stop = listen(W, seen)
    await flush()
    server.hold = true
    await tick(POLL_MS)
    stop()
    await tick(RELEASE_DELAY_MS)
    server.revisions.set(W, 7)
    server.release()
    await flush()
    // Closed for good: the late answer schedules nothing.
    expect(vi.getTimerCount()).toBe(0)
    await tick(POLL_MS * 2)
    expect([server.calls.length, seen.mock.calls.length]).toEqual([2, 0])
  })

  it('goes on telling the other views when one of them throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const good = vi.fn()
    listen(W, () => {
      throw new Error('boom')
    })
    listen(W, good)
    await flush()
    server.revisions.set(W, 1)
    await tick(POLL_MS)
    server.revisions.set(W, 2)
    await tick(POLL_MS)
    expect(good).toHaveBeenCalledTimes(2)
    expect(error).toHaveBeenCalledTimes(2)
    error.mockRestore()
  })
})

describe('useWorkspaceRevision', () => {
  function Probe({ workspaceId, onChange }: { workspaceId: string; onChange: () => void }) {
    useWorkspaceRevision(workspaceId, onChange)
    return null
  }

  it('listens while mounted, calls the latest callback, and follows the workspace', async () => {
    const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    actEnv.IS_REACT_ACT_ENVIRONMENT = true
    const root = createRoot(document.createElement('div'))
    const [first, second] = [vi.fn(), vi.fn()]

    await act(async () => root.render(createElement(Probe, { workspaceId: W, onChange: first })))
    await act(flush)
    expect(server.calls).toEqual([W])
    // A new callback isn't a new listener.
    await act(async () => root.render(createElement(Probe, { workspaceId: W, onChange: second })))
    await act(flush)
    expect(server.calls).toEqual([W])
    server.revisions.set(W, 1)
    await act(() => tick(POLL_MS))
    expect([first.mock.calls.length, second.mock.calls.length]).toEqual([0, 1])

    await act(async () => root.render(createElement(Probe, { workspaceId: V, onChange: second })))
    await act(flush)
    expect(server.calls.at(-1)).toBe(V)
    const asked = server.calls.length
    await act(async () => root.unmount())
    await act(() => tick(RELEASE_DELAY_MS + POLL_MS * 2))
    expect(server.calls).toHaveLength(asked)
    expect(FakeChannel.named(channelName(W)).concat(FakeChannel.named(channelName(V)))).toEqual([])
    actEnv.IS_REACT_ACT_ENVIRONMENT = false
  })
})
