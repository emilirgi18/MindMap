import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A fake realtime client that behaves like realtime-js where it matters here:
// channel(name) returns the already-registered channel of that name, and
// removeChannel only unregisters it once the server confirms the leave.
type FakeChannel = {
  name: string
  refresh: (() => void)[]
  status?: (s: string) => void
  sent: unknown[]
  removed: boolean
  on: (type: string, filter: unknown, cb: () => void) => FakeChannel
  subscribe: (cb: (s: string) => void) => FakeChannel
  send: (msg: unknown) => Promise<string>
}
let registry: Map<string, FakeChannel>
let created: FakeChannel[]
let leaves: { channel: FakeChannel; confirm: () => void }[]

function fakeChannel(name: string): FakeChannel {
  const ch: FakeChannel = {
    name, refresh: [], sent: [], removed: false,
    on: (_type, _filter, cb) => { ch.refresh.push(cb); return ch },
    subscribe: (cb) => { ch.status = cb; return ch },
    send: async (msg) => { ch.sent.push(msg); return 'ok' },
  }
  return ch
}

vi.mock('./supabase/client', () => ({
  createClient: () => ({
    channel: (name: string) => {
      const existing = registry.get(name)
      if (existing) return existing
      const ch = fakeChannel(name)
      registry.set(name, ch)
      created.push(ch)
      return ch
    },
    removeChannel: (ch: FakeChannel) =>
      new Promise<string>((resolve) => {
        leaves.push({ channel: ch, confirm: () => { registry.delete(ch.name); ch.removed = true; resolve('ok') } })
      }),
  }),
}))

const { onWorkspaceRefresh, broadcastRefresh, RELEASE_DELAY_MS } = await import('./workspaceSync')

const join = (ch: FakeChannel) => ch.status?.('SUBSCRIBED')
const deliverRefresh = (ch: FakeChannel) => ch.refresh.forEach((cb) => cb())
let n = 0
const newWorkspace = () => `w${++n}`

beforeEach(() => {
  vi.useFakeTimers()
  registry = new Map()
  created = []
  leaves = []
})
afterEach(() => vi.useRealTimers())

describe('workspace refresh channel', () => {
  it('shares one channel between views and fans a refresh out to each', () => {
    const w = newWorkspace()
    const a = vi.fn(), b = vi.fn()
    const offA = onWorkspaceRefresh(w, a)
    onWorkspaceRefresh(w, b)
    expect(created).toHaveLength(1)
    expect(created[0].name).toBe(`workspace-sync-${w}`)

    deliverRefresh(created[0])
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)

    // One view leaving does not take the channel away from the other.
    offA()
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 2)
    expect(leaves).toHaveLength(0)
    deliverRefresh(created[0])
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })

  it('holds a broadcast until the channel has joined, and sends it once', () => {
    const w = newWorkspace()
    onWorkspaceRefresh(w, () => {})
    broadcastRefresh(w)
    broadcastRefresh(w)
    expect(created[0].sent).toHaveLength(0)
    join(created[0])
    expect(created[0].sent).toEqual([{ type: 'broadcast', event: 'refresh', payload: {} }])
    broadcastRefresh(w)
    expect(created[0].sent).toHaveLength(2)
  })

  it('keeps an unused channel briefly so a quick remount reuses it', () => {
    const w = newWorkspace()
    const off = onWorkspaceRefresh(w, () => {})
    off()
    vi.advanceTimersByTime(RELEASE_DELAY_MS - 1)
    onWorkspaceRefresh(w, () => {})
    vi.advanceTimersByTime(RELEASE_DELAY_MS * 2)
    expect(created).toHaveLength(1)
    expect(leaves).toHaveLength(0)
  })

  it('removes the channel once nobody uses it', () => {
    const w = newWorkspace()
    const off = onWorkspaceRefresh(w, () => {})
    off()
    vi.advanceTimersByTime(RELEASE_DELAY_MS)
    expect(leaves.map((l) => l.channel)).toEqual([created[0]])
  })

  it('opens a fresh channel only after the old one has finished leaving', async () => {
    const w = newWorkspace()
    onWorkspaceRefresh(w, () => {})()
    vi.advanceTimersByTime(RELEASE_DELAY_MS)
    const listener = vi.fn()
    onWorkspaceRefresh(w, listener)
    // The leaving channel is still registered under the name: not reused.
    expect(created).toHaveLength(1)
    expect(created[0].refresh).toHaveLength(1)

    leaves[0].confirm()
    await vi.runAllTimersAsync()
    expect(created).toHaveLength(2)
    expect(created[1].removed).toBe(false)
    deliverRefresh(created[1])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('sends from a tab with no listeners, then lets the channel go', () => {
    const w = newWorkspace()
    broadcastRefresh(w)
    join(created[0])
    expect(created[0].sent).toHaveLength(1)
    vi.advanceTimersByTime(RELEASE_DELAY_MS)
    expect(leaves.map((l) => l.channel)).toEqual([created[0]])
  })
})
