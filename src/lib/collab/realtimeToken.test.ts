import { afterEach, describe, expect, it, vi } from 'vitest'
import { CollabTokenSource, fetchCollabToken, RENEW_BEFORE_MS, type CollabToken } from './realtimeToken'

/** A token's life, as the server signs it (COLLAB_TOKEN_SECONDS). */
const LIFE = 10 * 60 * 1000

function source(start = 1_000_000) {
  let clock = start
  const calls: string[][] = []
  let n = 0
  const fetchToken = vi.fn(async (ids: readonly string[]): Promise<CollabToken> => {
    calls.push([...ids])
    return { token: `token-${++n}`, expiresAt: clock + LIFE }
  })
  const tokens = new CollabTokenSource(fetchToken, () => clock)
  return { tokens, calls, fetchToken, advance: (ms: number) => (clock += ms) }
}

describe('CollabTokenSource', () => {
  it('has nothing to give before a note is open', async () => {
    const { tokens, calls } = source()
    expect(await tokens.get()).toBeNull()
    expect(calls).toEqual([])
  })

  it('fetches once for the open notes, then answers from the cache until 3 minutes before the end', async () => {
    const { tokens, calls, advance } = source()
    tokens.add('a')
    expect(await tokens.get()).toBe('token-1')
    expect(RENEW_BEFORE_MS).toBe(3 * 60 * 1000)
    advance(LIFE - RENEW_BEFORE_MS - 1)
    expect(await tokens.get()).toBe('token-1')
    advance(1)
    expect(await tokens.get()).toBe('token-2')
    expect(calls).toEqual([['a'], ['a']])
  })

  it('asks again when a note opens that the token wasn’t asked for, and covers them all', async () => {
    const { tokens, calls } = source()
    tokens.add('a')
    await tokens.get()
    tokens.add('b')
    expect(await tokens.get()).toBe('token-2')
    tokens.remove('b')
    expect(await tokens.get()).toBe('token-2')
    expect(calls).toEqual([['a'], ['a', 'b']])
  })

  it('leaves a closed note out of the next token', async () => {
    const { tokens, calls } = source()
    tokens.add('a')
    tokens.add('b')
    await tokens.get()
    tokens.remove('b')
    tokens.invalidate()
    await tokens.get()
    expect(calls).toEqual([['a', 'b'], ['a']])
  })

  it('keeps the newest 5 notes when more are open', async () => {
    const { tokens, calls } = source()
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) tokens.add(id)
    tokens.add('b')
    await tokens.get()
    // b moved to the end when it was opened again; a, the oldest, is left out.
    expect(calls).toEqual([['c', 'd', 'e', 'f', 'b']])
  })

  it('shares one request between callers that ask at once', async () => {
    const { tokens, fetchToken } = source()
    tokens.add('a')
    expect(await Promise.all([tokens.get(), tokens.get(), tokens.get()])).toEqual(['token-1', 'token-1', 'token-1'])
    expect(fetchToken).toHaveBeenCalledOnce()
  })

  it('fetches anew after invalidate(), and never caches a token asked for before it', async () => {
    const { tokens, fetchToken } = source()
    tokens.add('a')
    await tokens.get()
    tokens.invalidate()
    expect(await tokens.get()).toBe('token-2')

    let release: (t: CollabToken) => void = () => {}
    fetchToken.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
    tokens.invalidate()
    const inFlight = tokens.get()
    tokens.invalidate()
    release({ token: 'stale', expiresAt: Date.now() + LIFE })
    expect(await inFlight).toBe('stale')
    expect(await tokens.get()).toBe('token-3')
    expect(fetchToken).toHaveBeenCalledTimes(4)
  })

  it('keeps a note the server left out as asked for, so it doesn’t fetch on every heartbeat', async () => {
    const { tokens, calls } = source()
    tokens.add('hidden')
    await tokens.get()
    await tokens.get()
    expect(calls).toEqual([['hidden']])
  })

  it('passes a failed request on, and tries again next time', async () => {
    const { tokens, fetchToken } = source()
    tokens.add('a')
    fetchToken.mockRejectedValueOnce(new Error('offline'))
    await expect(tokens.get()).rejects.toThrow('offline')
    expect(await tokens.get()).toBe('token-1')
  })
})

describe('fetchCollabToken', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('asks the token route for the notes, uncached, and checks the answer', async () => {
    const fetchMock = vi.fn(async () => Response.json({ token: 't', expiresAt: 5 }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchCollabToken(['a', 'b'])).toEqual({ token: 't', expiresAt: 5 })
    expect(fetchMock).toHaveBeenCalledWith('/api/realtime/token?notes=a,b', { cache: 'no-store' })
  })

  it('throws for a refusal or an answer without a token', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'Please sign in again.' }, { status: 401 })))
    await expect(fetchCollabToken(['a'])).rejects.toThrow('401')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ token: 't' })))
    await expect(fetchCollabToken(['a'])).rejects.toThrow('no token')
  })
})
