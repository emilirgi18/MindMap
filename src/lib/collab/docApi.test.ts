import { describe, expect, it, vi } from 'vitest'
import { getDoc } from './docApi'

// GET /api/notes/[noteId]/doc from the browser, for viewers reloading what
// they missed (ADR-008). PUT is covered in saveDoc.test.ts.
function answering(answer: Response | Error) {
  const mock = vi.fn(async (..._args: unknown[]) => {
    if (answer instanceof Error) throw answer
    return answer
  })
  return { mock, fetchImpl: mock as unknown as typeof fetch }
}

describe('getDoc', () => {
  it('reads the stored document, never from a cache', async () => {
    const { mock, fetchImpl } = answering(Response.json({ state: 'AA==', version: 3 }))
    expect(await getDoc('n/1', { fetchImpl })).toEqual({ kind: 'loaded', state: 'AA==', version: 3 })
    expect(mock).toHaveBeenCalledWith('/api/notes/n%2F1/doc', { cache: 'no-store' })
  })

  it('loads a note that has no document yet', async () => {
    const { fetchImpl } = answering(Response.json({ state: null, version: 0 }))
    expect(await getDoc('n', { fetchImpl })).toEqual({ kind: 'loaded', state: null, version: 0 })
  })

  it('fails on a refusal, an answer of the wrong shape, or no network', async () => {
    expect(await getDoc('n', answering(Response.json({ error: 'Note not found' }, { status: 404 })))).toEqual({ kind: 'failed', status: 404 })
    for (const body of [{ state: 5, version: 1 }, { state: 'AA==' }, { state: 'AA==', version: '1' }, { version: 1 }]) {
      expect(await getDoc('n', answering(Response.json(body)))).toEqual({ kind: 'failed', status: 200 })
    }
    expect(await getDoc('n', answering(new Response('not json')))).toEqual({ kind: 'failed', status: 200 })
    expect(await getDoc('n', answering(new TypeError('offline')))).toEqual({ kind: 'failed', status: 0 })
  })
})
