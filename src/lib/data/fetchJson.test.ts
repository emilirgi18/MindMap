import { describe, expect, it, vi } from 'vitest'
import { failureFor, fetchJson, FetchJsonError } from './fetchJson'

// fetchJson with the network stubbed: what it asks for, and how each kind of
// answer comes back to a view.
const answer = (body: unknown, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

async function failure(promise: Promise<unknown>): Promise<[string, number, string]> {
  const err = await promise.then(
    () => {
      throw new Error('expected a failure')
    },
    (e: unknown) => e,
  )
  expect(err).toBeInstanceOf(FetchJsonError)
  const { failure: kind, status, message } = err as FetchJsonError
  return [kind, status, message]
}

describe('fetchJson', () => {
  it('asks past the HTTP cache, with the session, for JSON, and returns the body', async () => {
    const fetchImpl = vi.fn(answer({ revision: 4 }))
    const signal = new AbortController().signal
    expect(await fetchJson('/api/w/abc/revision', { fetchImpl, signal })).toEqual({ revision: 4 })
    expect(fetchImpl).toHaveBeenCalledWith('/api/w/abc/revision', {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      signal,
    })
  })

  it('names each refusal, in the route’s words when it sent some', async () => {
    const GONE = { error: 'That item doesn’t exist or was removed.' }
    expect(await failure(fetchJson('/x', { fetchImpl: answer({ error: 'Please sign in again.' }, 401) }))).toEqual(['signed-out', 401, 'Please sign in again.'])
    expect(await failure(fetchJson('/x', { fetchImpl: answer(GONE, 404) }))).toEqual(['not-found', 404, GONE.error])
    expect(await failure(fetchJson('/x', { fetchImpl: answer({ error: 'That request is not valid.' }, 400) }))).toEqual(['bad-request', 400, 'That request is not valid.'])
    expect(await failure(fetchJson('/x', { fetchImpl: answer({ error: 'Changed.' }, 409) }))).toEqual(['conflict', 409, 'Changed.'])
    expect((await failure(fetchJson('/x', { fetchImpl: answer({}, 500) })))[0]).toBe('server')
  })

  it('says something plain when the answer isn’t the route’s JSON', async () => {
    expect(await failure(fetchJson('/x', { fetchImpl: answer('<html>Bad gateway</html>', 502) }))).toEqual(['server', 502, 'Something went wrong. Try again.'])
    expect(await failure(fetchJson('/x', { fetchImpl: answer('<html>', 404) }))).toEqual(['not-found', 404, 'That item doesn’t exist or was removed.'])
    expect(await failure(fetchJson('/x', { fetchImpl: answer({ error: '' }, 401) }))).toEqual(['signed-out', 401, 'Please sign in again.'])
    expect(await failure(fetchJson('/x', { fetchImpl: answer('not json', 200) }))).toEqual(['server', 200, 'Something went wrong. Try again.'])
  })

  it('is offline when there is no answer, but hands an abort back as it is', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch')
    }
    expect(await failure(fetchJson('/x', { fetchImpl: offline }))).toEqual(['offline', 0, 'MindMap couldn’t be reached. Check your connection.'])

    const controller = new AbortController()
    const aborted = async () => {
      controller.abort()
      throw new DOMException('The operation was aborted.', 'AbortError')
    }
    await expect(fetchJson('/x', { fetchImpl: aborted, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('reads only the app’s own paths', async () => {
    const fetchImpl = vi.fn(answer({}))
    for (const path of ['https://elsewhere.test/api', '//elsewhere.test/api', 'api/w']) {
      await expect(fetchJson(path, { fetchImpl })).rejects.toThrow(/own routes/)
    }
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('reads 403 as not found, as the routes answer it', () => {
    expect([401, 403, 404, 400, 409, 500, 503, 418].map(failureFor)).toEqual([
      'signed-out',
      'not-found',
      'not-found',
      'bad-request',
      'conflict',
      'server',
      'server',
      'server',
    ])
  })
})
