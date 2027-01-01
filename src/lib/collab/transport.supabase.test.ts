import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CollabTokenSource } from './realtimeToken'
import { createSupabaseTransport, REJOIN_DELAYS_MS, type RealtimeClientLike } from './transport.supabase'
import type { CollabMessage, TransportStatus } from './transport'

// The adapter against a stand-in Realtime client. Each channel() call makes
// a channel that records its subscribe callback, so a test can answer with
// SUBSCRIBED, CHANNEL_ERROR and so on, as realtime-js does.
type Status = 'SUBSCRIBED' | 'CHANNEL_ERROR' | 'TIMED_OUT' | 'CLOSED'
interface FakeChannel {
  topic: string
  options: unknown
  listener?: (event: { payload: unknown }) => void
  answer?: (status: Status) => void
  sent: unknown[]
  removed: boolean
}

let events: string[]
let channels: FakeChannel[]
let tokens: CollabTokenSource
let timers: { fn: () => void; ms: number; cleared: boolean }[]
let failAuth: boolean

const client = {
  channel(topic: string, options: unknown) {
    const ch: FakeChannel = { topic, options, sent: [], removed: false }
    channels.push(ch)
    events.push(`channel ${topic}`)
    return {
      on: (_type: string, _filter: unknown, listener: FakeChannel['listener']) => {
        ch.listener = listener
      },
      subscribe: (answer: FakeChannel['answer']) => {
        events.push('subscribe')
        ch.answer = answer
      },
      send: async (message: unknown) => {
        ch.sent.push(message)
        return 'ok'
      },
      _fake: ch,
    }
  },
  removeChannel: async (channel: { _fake: FakeChannel }) => {
    channel._fake.removed = true
    events.push('remove')
    return 'ok'
  },
  realtime: {
    setAuth: async () => {
      events.push('setAuth')
      if (failAuth) throw new Error('auth')
    },
  },
} as unknown as RealtimeClientLike

function open(noteId = 'n1') {
  const statuses: TransportStatus[] = []
  const messages: CollabMessage[] = []
  const transport = createSupabaseTransport(noteId, {
    client,
    tokens,
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (timer) => {
      ;(timer as { cleared: boolean }).cleared = true
    },
  })
  transport.connect({ onStatus: (s) => statuses.push(s), onMessage: (m) => messages.push(m) })
  return { transport, statuses, messages }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const last = () => channels[channels.length - 1]
const runTimer = () => {
  const timer = timers.shift()!
  if (!timer.cleared) timer.fn()
  return timer.ms
}

beforeEach(() => {
  events = []
  channels = []
  timers = []
  failAuth = false
  tokens = new CollabTokenSource(async () => ({ token: 't', expiresAt: Date.now() + 3_600_000 }))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('createSupabaseTransport', () => {
  it('joins the note’s private channel only after the token is on the socket', async () => {
    const { statuses } = open('n1')
    await settle()
    expect(events).toEqual(['channel collab:n1', 'setAuth', 'subscribe'])
    expect(last().options).toEqual({ config: { private: true, broadcast: { self: false, ack: false } } })
    last().answer!('SUBSCRIBED')
    expect(statuses).toEqual(['connecting', 'connected'])
  })

  it('joins even when setting the token fails, so a refusal starts the retries', async () => {
    failAuth = true
    open('n1')
    await settle()
    expect(events).toEqual(['channel collab:n1', 'setAuth', 'subscribe'])
    last().answer!('CHANNEL_ERROR')
    expect(timers).toHaveLength(1)
  })

  it('passes on well-formed collab messages only', async () => {
    const { messages } = open()
    await settle()
    const good: CollabMessage = { type: 'update', from: 'p', data: 'AA==' }
    last().listener!({ payload: good })
    last().listener!({ payload: { type: 'update', from: 'p' } })
    last().listener!({ payload: 'junk' })
    expect(messages).toEqual([good])
  })

  it('after a refusal, a timeout or a close, drops the channel and the token and joins again, later each time', async () => {
    const invalidate = vi.spyOn(tokens, 'invalidate')
    const { statuses } = open()
    await settle()
    const waits: number[] = []
    for (const status of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED', 'CHANNEL_ERROR', 'CHANNEL_ERROR', 'CHANNEL_ERROR'] as const) {
      const ch = last()
      ch.answer!(status)
      expect(ch.removed).toBe(true)
      waits.push(runTimer())
      await settle()
    }
    expect(waits).toEqual([...REJOIN_DELAYS_MS, REJOIN_DELAYS_MS[REJOIN_DELAYS_MS.length - 1]])
    expect(invalidate).toHaveBeenCalledTimes(6)
    expect(channels).toHaveLength(7)
    expect(statuses.filter((s) => s === 'disconnected')).toHaveLength(6)
  })

  it('starts the waits over once it is back in', async () => {
    open()
    await settle()
    last().answer!('CHANNEL_ERROR')
    runTimer()
    await settle()
    last().answer!('CHANNEL_ERROR')
    runTimer()
    await settle()
    last().answer!('SUBSCRIBED')
    last().answer!('CLOSED')
    expect(runTimer()).toBe(REJOIN_DELAYS_MS[0])
  })

  it('ignores a channel it has already dropped', async () => {
    const { statuses, messages } = open()
    await settle()
    const first = last()
    first.answer!('CHANNEL_ERROR')
    first.answer!('SUBSCRIBED')
    first.answer!('CLOSED')
    first.listener!({ payload: { type: 'update', from: 'p', data: 'AA==' } })
    expect(messages).toEqual([])
    expect(statuses).toEqual(['connecting', 'disconnected'])
    expect(timers).toHaveLength(1)
  })

  it('sends as a broadcast on the channel', async () => {
    const { transport } = open()
    await settle()
    const message: CollabMessage = { type: 'awareness', from: 'p', data: 'AA==' }
    transport.send(message)
    expect(last().sent).toEqual([{ type: 'broadcast', event: 'collab', payload: message }])
  })

  it('on destroy, stops waiting, lets the note go from the token and leaves the channel', async () => {
    const remove = vi.spyOn(tokens, 'remove')
    const add = vi.spyOn(tokens, 'add')
    const first = open('n1')
    await settle()
    last().answer!('CHANNEL_ERROR')
    first.transport.destroy()
    expect(timers[0].cleared).toBe(true)
    expect(add).toHaveBeenCalledWith('n1')
    expect(remove).toHaveBeenCalledWith('n1')

    const second = open('n2')
    await settle()
    const ch = last()
    second.transport.destroy()
    expect(ch.removed).toBe(true)
    ch.answer!('SUBSCRIBED')
    expect(second.statuses).toEqual(['connecting'])
  })

  it('stays disconnected, sending nothing, when Realtime isn’t set up', () => {
    const statuses: TransportStatus[] = []
    const transport = createSupabaseTransport('n1', null)
    transport.connect({ onStatus: (s) => statuses.push(s), onMessage: () => {} })
    transport.send({ type: 'update', from: 'p', data: 'AA==' })
    transport.destroy()
    expect(statuses).toEqual(['connecting', 'disconnected'])
    expect(channels).toEqual([])
  })
})
